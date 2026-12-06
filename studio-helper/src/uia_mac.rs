// SPDX-License-Identifier: Apache-2.0
//! The accessibility driver's hands on a Mac: the Mac's Accessibility API (the interface VoiceOver uses), in place of
//! Windows UI Automation. The commands and answers are the same as on Windows (uia.rs); only the way of reaching the controls
//! differs. The real mouse and keyboard are never used: a control is pressed with its own accessibility action (AXPress),
//! words are set as its value, and a choice is made through the list's own menu.
//!
//! A control's automation id is its accessibility identifier (AXIdentifier), or, in a web page (a Tauri program's window),
//! the element's HTML id (AXDOMIdentifier). Places are in pixels, a position in points times the main display's scale, as
//! the shared core gives displays on a Mac.
//!
//! The Mac lets a program read and work other programs' controls only once the person has allowed it (System Settings,
//! Privacy and Security, Accessibility). This file only builds on a Mac; it was type-checked from Windows and has not been
//! run against a real program yet.

use super::{actionable, pick_window, role_of_ax, same_name, Key};
use objc2_application_services::{AXError, AXIsProcessTrusted, AXUIElement, AXValue, AXValueType};
use objc2_core_foundation::{CFArray, CFBoolean, CFRetained, CFString, CFType, CGPoint, CGSize};
use objc2_core_graphics::{kCGNullWindowID, CGDisplayBounds, CGGetActiveDisplayList, CGWindowListCopyWindowInfo, CGWindowListOption};
use serde_json::{json, Value};
use std::ptr::NonNull;

/// How deep and how many controls are looked through in one window, so a huge page cannot stall a take.
const MOST_DEPTH: usize = 60;
const MOST_CONTROLS: usize = 20_000;

/// What to tell the person when the Mac has not allowed the helper to use accessibility.
const ACCESS: &str = "The Mac has not allowed OpenStage Studio to work other programs' controls. Open System Settings, choose Privacy and Security, then Accessibility, turn on OpenStage Studio, then quit and open OpenStage Studio again.";

type Element = CFRetained<AXUIElement>;

fn copy(el: &AXUIElement, name: &str) -> Option<CFRetained<CFType>> {
    let name = CFString::from_str(name);
    let mut value: *const CFType = std::ptr::null();
    // SAFETY: the Mac fills in `value` with a retained object (or nothing), which is taken over here.
    let error = unsafe { el.copy_attribute_value(&name, NonNull::from(&mut value)) };
    if error != AXError::Success {
        return None;
    }
    NonNull::new(value as *mut CFType).map(|v| unsafe { CFRetained::from_raw(v) })
}

fn text(el: &AXUIElement, name: &str) -> Option<String> {
    copy(el, name)?.downcast_ref::<CFString>().map(|s| s.to_string())
}

fn flag(el: &AXUIElement, name: &str) -> Option<bool> {
    copy(el, name)?.downcast_ref::<CFBoolean>().map(|b| b.value())
}

fn elements(el: &AXUIElement, name: &str) -> Vec<Element> {
    let Some(value) = copy(el, name) else { return Vec::new() };
    let Some(list) = value.downcast_ref::<CFArray>() else { return Vec::new() };
    (0..list.count())
        .filter_map(|i| {
            // SAFETY: an accessibility list of elements holds AXUIElements; each is retained for keeping.
            let p = unsafe { list.value_at_index(i) } as *mut AXUIElement;
            NonNull::new(p).map(|p| unsafe { CFRetained::retain(p) })
        })
        .collect()
}

fn set(el: &AXUIElement, name: &str, value: &CFType) -> Result<(), AXError> {
    let error = unsafe { el.set_attribute_value(&CFString::from_str(name), value) };
    if error == AXError::Success {
        Ok(())
    } else {
        Err(error)
    }
}

fn act(el: &AXUIElement, action: &str) -> Result<(), AXError> {
    let error = unsafe { el.perform_action(&CFString::from_str(action)) };
    if error == AXError::Success {
        Ok(())
    } else {
        Err(error)
    }
}

/// The element's place on the whole desktop, in points: left, top, width, height.
fn frame(el: &AXUIElement) -> Option<(f64, f64, f64, f64)> {
    let mut point = CGPoint { x: 0.0, y: 0.0 };
    let mut size = CGSize { width: 0.0, height: 0.0 };
    let p = copy(el, "AXPosition")?;
    let s = copy(el, "AXSize")?;
    // SAFETY: AXPosition and AXSize hold an AXValue of a point and a size, read into values of our own.
    unsafe {
        let p = CFRetained::cast_unchecked::<AXValue>(p);
        let s = CFRetained::cast_unchecked::<AXValue>(s);
        if !p.value(AXValueType::CGPoint, NonNull::from(&mut point).cast()) || !s.value(AXValueType::CGSize, NonNull::from(&mut size).cast()) {
            return None;
        }
    }
    Some((point.x, point.y, size.width, size.height))
}

fn role(el: &AXUIElement) -> &'static str {
    role_of_ax(&text(el, "AXRole").unwrap_or_default(), &text(el, "AXSubrole").unwrap_or_default())
}

fn is_password(el: &AXUIElement) -> bool {
    text(el, "AXRole").as_deref() == Some("AXSecureTextField") || text(el, "AXSubrole").as_deref() == Some("AXSecureTextField")
}

/// Its automation id: the identifier the program gave it, or its HTML id in a web page.
fn id_of(el: &AXUIElement) -> String {
    text(el, "AXIdentifier").filter(|s| !s.is_empty()).or_else(|| text(el, "AXDOMIdentifier")).unwrap_or_default()
}

/// Its name, as a screen reader says it: its title, else its description (a web control's label).
fn name_of(el: &AXUIElement) -> String {
    ["AXTitle", "AXDescription"].iter().filter_map(|a| text(el, a)).find(|s| !s.trim().is_empty()).unwrap_or_default()
}

/// Every element under `root`, in the order a screen reader meets them, up to the limits above.
fn descendants(root: &AXUIElement) -> Vec<Element> {
    let mut out = Vec::new();
    let mut stack: Vec<(Element, usize)> = elements(root, "AXChildren").into_iter().rev().map(|e| (e, 1)).collect();
    while let Some((el, depth)) = stack.pop() {
        if out.len() >= MOST_CONTROLS {
            break;
        }
        if depth < MOST_DEPTH {
            stack.extend(elements(&el, "AXChildren").into_iter().rev().map(|e| (e, depth + 1)));
        }
        out.push(el);
    }
    out
}

/// The processes with a window on the screen, front one first (the Mac's own window list, which needs no permission for this).
fn processes_front_to_back() -> Vec<i32> {
    let mut pids = Vec::new();
    let options = CGWindowListOption::OptionOnScreenOnly | CGWindowListOption::ExcludeDesktopElements;
    let Some(list) = CGWindowListCopyWindowInfo(options, kCGNullWindowID) else { return pids };
    for i in 0..list.count() {
        // SAFETY: the window list holds dictionaries; each is read only here, while the list is kept.
        let info = unsafe { list.value_at_index(i) } as *const objc2_foundation::NSDictionary<objc2_foundation::NSString, objc2::runtime::AnyObject>;
        let Some(info) = (unsafe { info.as_ref() }) else { continue };
        let number = |k: &str| info.objectForKey(&objc2_foundation::NSString::from_str(k)).and_then(|v| v.downcast::<objc2_foundation::NSNumber>().ok());
        if number("kCGWindowLayer").map(|n| n.intValue()).unwrap_or(1) != 0 {
            continue;
        }
        if let Some(pid) = number("kCGWindowOwnerPID").map(|n| n.intValue()) {
            if !pids.contains(&pid) {
                pids.push(pid);
            }
        }
    }
    pids
}

/// The displays, in pixels on the whole desktop: left, top, width, height.
fn displays() -> Vec<[i32; 4]> {
    let mut ids = [0u32; 16];
    let mut count = 0u32;
    // SAFETY: room for 16 display numbers, and a count of our own, for the Mac to fill in.
    unsafe { CGGetActiveDisplayList(ids.len() as u32, ids.as_mut_ptr(), &mut count) };
    let s = crate::mac::main_scale();
    ids[..count.min(16) as usize]
        .iter()
        .map(|&d| {
            let b = CGDisplayBounds(d);
            [(b.origin.x * s).round() as i32, (b.origin.y * s).round() as i32, (b.size.width * s).round() as i32, (b.size.height * s).round() as i32]
        })
        .collect()
}

pub struct Session {
    root: Option<Element>,
    scale: f64,
}

impl Session {
    pub fn new() -> Result<Self, String> {
        if !unsafe { AXIsProcessTrusted() } {
            return Err(ACCESS.into());
        }
        Ok(Self { root: None, scale: crate::mac::main_scale() })
    }

    /// The open window whose title is `title` (case aside), or else the first, front to back, whose title has it in it; with
    /// `pids`, only among the windows of those processes (`pick_window`).
    fn window(&self, title: &str, pids: Option<&[u32]>) -> Result<(String, Element), String> {
        let mut order = processes_front_to_back();
        if let Some(ps) = pids {
            // The programs Studio started come in front-to-back order where they show, then any others of theirs.
            order.retain(|p| ps.contains(&(*p as u32)));
            for p in ps {
                if !order.contains(&(*p as i32)) {
                    order.push(*p as i32);
                }
            }
        }
        let mut found: Vec<(String, u32, Element)> = Vec::new();
        for pid in order {
            let app = unsafe { AXUIElement::new_application(pid) };
            for w in elements(&app, "AXWindows") {
                let t = text(&w, "AXTitle").unwrap_or_default();
                if !t.trim().is_empty() {
                    found.push((t, pid as u32, w));
                }
            }
        }
        let titles: Vec<(String, u32)> = found.iter().map(|(t, p, _)| (t.clone(), *p)).collect();
        let at = pick_window(&titles, title, pids).ok_or_else(|| match pids {
            Some(_) => format!("No window of the programs Studio started has \"{title}\" in its title."),
            None => format!("No open window's title has \"{title}\" in it."),
        })?;
        let (name, _, el) = found.swap_remove(at);
        Ok((name, el))
    }

    fn px(&self, v: f64) -> i32 {
        (v * self.scale).round() as i32
    }

    pub fn attach(&mut self, title: &str, pids: Option<&[u32]>) -> Result<Value, String> {
        let (name, root) = self.window(title, pids)?;
        let (_, _, w, h) = frame(&root).ok_or_else(|| format!("The window \"{name}\" could not be read."))?;
        self.root = Some(root);
        Ok(json!({ "window": name, "width": self.px(w), "height": self.px(h) }))
    }

    fn root(&self) -> Result<&Element, String> {
        self.root.as_ref().ok_or_else(|| "No window is attached yet.".to_string())
    }

    /// A control's id, name, role, place (from `origin`, in points) and state, whatever its role.
    fn describe_any(&self, el: &AXUIElement, origin: (f64, f64), clip: Option<(f64, f64, f64, f64)>) -> Option<Value> {
        let role = role(el);
        let id = id_of(el);
        let name = name_of(el);
        if id.is_empty() && name.trim().is_empty() {
            return None;
        }
        let (x, y, w, h) = frame(el)?;
        let rect = [self.px(x - origin.0), self.px(y - origin.1), self.px(w).max(0), self.px(h).max(0)];
        // Shown: it has a size and (in a window) some of it is inside the window; the Mac has no "off screen" flag.
        let inside = clip.is_none_or(|(cx, cy, cw, ch)| x < cx + cw && x + w > cx && y < cy + ch && y + h > cy);
        let value = if is_password(el) { None } else { text(el, "AXValue") };
        Some(json!({
            "id": id, "name": name.trim(), "role": role, "rect": rect,
            "visible": inside && rect[2] > 0 && rect[3] > 0,
            "enabled": flag(el, "AXEnabled").unwrap_or(true),
            "focused": flag(el, "AXFocused").unwrap_or(false),
            "value": value,
        }))
    }

    pub fn list(&self) -> Result<Value, String> {
        let root = self.root()?;
        let f = frame(root).ok_or("The window could not be read.")?;
        let controls: Vec<Value> = descendants(root)
            .iter()
            .filter(|e| actionable(role(e)))
            .filter_map(|e| self.describe_any(e, (f.0, f.1), Some(f)))
            .collect();
        Ok(json!({ "viewport": [self.px(f.2), self.px(f.3)], "controls": controls }))
    }

    pub fn focused(&self) -> Result<Value, String> {
        let root = self.root()?;
        let f = frame(root).ok_or("The window could not be read.")?;
        let found = descendants(root).into_iter().find(|e| flag(e, "AXFocused").unwrap_or(false));
        Ok(json!({ "control": found.filter(|e| actionable(role(e))).and_then(|e| self.describe_any(&e, (f.0, f.1), Some(f))) }))
    }

    /// Where a control of another window is on the whole desktop, and the display that window is on.
    pub fn locate(&self, title: &str, key: &Key, pids: &[u32]) -> Result<Value, String> {
        let (name, root) = self.window(title, Some(pids))?;
        let el = find_in(&root, key)?;
        let mut info = self.describe_any(&el, (0.0, 0.0), None).ok_or("The control could not be read.")?;
        let display = frame(&root).and_then(|(x, y, w, h)| {
            let (cx, cy) = (self.px(x + w / 2.0), self.px(y + h / 2.0));
            displays().into_iter().find(|d| cx >= d[0] && cx < d[0] + d[2] && cy >= d[1] && cy < d[1] + d[3])
        });
        info["window"] = json!(name);
        info["display"] = display.map(|d| json!(d)).unwrap_or(Value::Null);
        Ok(info)
    }

    /// Work a control of another window, leaving the attached window as it was.
    pub fn act_in(&self, title: &str, key: &Key, action: &str, value: Option<&str>, pids: &[u32]) -> Result<Value, String> {
        let (_, root) = self.window(title, Some(pids))?;
        let el = find_in(&root, key)?;
        act_on(&el, action, value)
    }

    pub fn act(&self, key: &Key, action: &str, value: Option<&str>) -> Result<Value, String> {
        let el = find_in(self.root()?, key)?;
        act_on(&el, action, value)
    }
}

fn find_in(root: &AXUIElement, key: &Key) -> Result<Element, String> {
    let window = frame(root);
    let mut matches: Vec<(Element, bool)> = Vec::new();
    for el in descendants(root) {
        let ok = if let Some(id) = &key.id {
            id_of(&el) == *id
        } else {
            key.role.as_deref().map(|r| r == role(&el)).unwrap_or(true) && key.name.as_deref().map(|n| same_name(n, &name_of(&el))).unwrap_or(false)
        };
        if ok {
            let shown = match (frame(&el), window) {
                (Some((x, y, w, h)), Some((cx, cy, cw, ch))) => w > 0.0 && h > 0.0 && x < cx + cw && x + w > cx && y < cy + ch && y + h > cy,
                _ => false,
            };
            matches.push((el, shown));
        }
    }
    let words = key.id.clone().map(|i| format!("\"{i}\"")).unwrap_or_else(|| format!("the {} called \"{}\"", key.role.as_deref().unwrap_or("control"), key.name.as_deref().unwrap_or("")));
    // A control on screen first; any match otherwise.
    matches.sort_by_key(|(_, shown)| !*shown);
    matches.into_iter().next().map(|(e, _)| e).ok_or_else(|| format!("There is no control {words} in the window."))
}

fn act_on(el: &AXUIElement, action: &str, value: Option<&str>) -> Result<Value, String> {
    if !flag(el, "AXEnabled").unwrap_or(true) {
        return Err("The control is switched off.".into());
    }
    match action {
        "focus" => set(el, "AXFocused", CFBoolean::new(true).as_ref()).map_err(|e| format!("The control could not take the focus ({e:?})."))?,
        "setValue" => set(el, "AXValue", CFString::from_str(value.unwrap_or("")).as_ref()).map_err(|_| "The control does not take typed words.".to_string())?,
        "append" => {
            // Add to the end of the box's words.
            let now = text(el, "AXValue").unwrap_or_default();
            set(el, "AXValue", CFString::from_str(&format!("{now}{}", value.unwrap_or(""))).as_ref()).map_err(|_| "The control does not take typed words.".to_string())?
        }
        "choose" => choose(el, value.unwrap_or(""))?,
        "invoke" => press(el)?,
        other => return Err(format!("\"{other}\" is not something the accessibility driver does.")),
    }
    Ok(json!({ "done": true }))
}

/// Press a control as a VoiceOver user would: its own press action, or, for an item of a list or tree, choosing it.
fn press(el: &AXUIElement) -> Result<(), String> {
    if act(el, "AXPress").is_ok() {
        return Ok(());
    }
    if set(el, "AXSelected", CFBoolean::new(true).as_ref()).is_ok() {
        return Ok(());
    }
    if act(el, "AXConfirm").is_ok() || act(el, "AXPick").is_ok() {
        return Ok(());
    }
    Err("The control offers no way to be pressed without the mouse.".into())
}

/// Choose an item of a drop-down list by its words: through the list's own menu, else by setting its value.
fn choose(el: &AXUIElement, wanted: &str) -> Result<(), String> {
    let chosen = || {
        text(el, "AXValue").map(|v| same_name(&v, wanted)).unwrap_or(false) || text(el, "AXTitle").map(|v| same_name(&v, wanted)).unwrap_or(false)
    };
    let settle = || std::thread::sleep(std::time::Duration::from_millis(150));
    if chosen() {
        return Ok(());
    }
    let item_in = |root: &AXUIElement| descendants(root).into_iter().find(|it| matches!(role(it), "menuitem" | "listitem") && same_name(&name_of(it), wanted));
    let mut item = item_in(el);
    let mut opened = false;
    if item.is_none() && act(el, "AXShowMenu").or_else(|_| act(el, "AXPress")).is_ok() {
        opened = true;
        settle();
        item = item_in(el);
    }
    if let Some(it) = &item {
        if act(it, "AXPress").is_ok() || set(it, "AXSelected", CFBoolean::new(true).as_ref()).is_ok() {
            settle();
            if chosen() {
                return Ok(());
            }
        }
    }
    if opened && !chosen() {
        // Close the menu again without choosing (Escape's accessibility action).
        let _ = act(el, "AXCancel");
    }
    if set(el, "AXValue", CFString::from_str(wanted).as_ref()).is_ok() {
        settle();
        if chosen() {
            return Ok(());
        }
    }
    Err(if item.is_some() {
        format!("The choice \"{wanted}\" is in the list, but the list would not take it without the mouse.")
    } else {
        format!("The list has no choice called \"{wanted}\".")
    })
}
