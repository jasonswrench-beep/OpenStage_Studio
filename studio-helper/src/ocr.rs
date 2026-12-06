// SPDX-License-Identifier: Apache-2.0
//! Reading the text in still pictures, for the frame scan, with Windows' own text recognition (part of Windows; nothing to
//! download or licence).
//!
//! `ocr --jobs <file>`: the jobs file lists pictures (`{"pictures":[{"id":"...","file":"..."}],"out":"..."}`). Every
//! picture is read, and the lines and words found, with where they are in pixels of the picture, are written to `out`.
//! The pictures are enlarged before reading, because the text in a program's window is small for text recognition.

use crate::{arg, pngio::read_png, say};
use serde::Deserialize;
use std::path::PathBuf;

#[derive(Deserialize)]
struct Jobs {
    pictures: Vec<Picture>,
    out: PathBuf,
    /// The language to read, such as en-US. The first of this computer's languages that Windows can read if left out.
    language: Option<String>,
}

#[derive(Deserialize)]
struct Picture {
    id: String,
    file: PathBuf,
}

/// Enlarge a picture by a whole number, smoothly (each new pixel is a blend of the four nearest).
fn enlarge(w: u32, h: u32, bgra: &[u8], by: u32) -> (u32, u32, Vec<u8>) {
    if by <= 1 {
        return (w, h, bgra.to_vec());
    }
    let (nw, nh) = (w * by, h * by);
    let mut out = vec![0u8; (nw * nh * 4) as usize];
    let at = |x: u32, y: u32, c: usize| bgra[((y * w + x) * 4) as usize + c] as f32;
    for y in 0..nh {
        let fy = ((y as f32 + 0.5) / by as f32 - 0.5).max(0.0);
        let (y0, ty) = (fy.floor() as u32, fy - fy.floor());
        let y1 = (y0 + 1).min(h - 1);
        for x in 0..nw {
            let fx = ((x as f32 + 0.5) / by as f32 - 0.5).max(0.0);
            let (x0, tx) = (fx.floor() as u32, fx - fx.floor());
            let x1 = (x0 + 1).min(w - 1);
            let i = ((y * nw + x) * 4) as usize;
            for c in 0..4 {
                let top = at(x0, y0, c) * (1.0 - tx) + at(x1, y0, c) * tx;
                let bottom = at(x0, y1, c) * (1.0 - tx) + at(x1, y1, c) * tx;
                out[i + c] = (top * (1.0 - ty) + bottom * ty).round() as u8;
            }
        }
    }
    (nw, nh, out)
}

#[cfg(windows)]
pub fn run(args: &[String]) -> Result<(), String> {
    use windows::core::HSTRING;
    use windows::Globalization::Language;
    use windows::Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap};
    use windows::Media::Ocr::OcrEngine;
    use windows::Storage::Streams::DataWriter;

    let file = arg(args, "--jobs").ok_or("Say which jobs file to read, with --jobs.")?;
    let jobs: Jobs = serde_json::from_slice(&std::fs::read(&file).map_err(|e| format!("Could not read {file}: {e}"))?)
        .map_err(|e| format!("The jobs file {file} is not right: {e}"))?;

    let make_engine = || {
        match &jobs.language {
            Some(tag) => {
                let language = Language::CreateLanguage(&HSTRING::from(tag)).map_err(|e| format!("\"{tag}\" is not a language: {e}"))?;
                OcrEngine::TryCreateFromLanguage(&language)
            }
            None => OcrEngine::TryCreateFromUserProfileLanguages(),
        }
        .map_err(|_| "Windows' text recognition is not installed for this language. Add the language's optical character recognition in Windows Settings (Time and language, Language and region).".to_string())
    };
    let engine = make_engine()?;
    let language = engine.RecognizerLanguage().and_then(|l| l.LanguageTag()).map(|t| t.to_string()).unwrap_or_default();
    let largest = OcrEngine::MaxImageDimension().unwrap_or(2600);
    say(serde_json::json!({ "event": "reader", "language": language, "largest": largest }));

    // Several pictures are read at once, each reader on its own thread. What is found does not depend on the order.
    let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(2).clamp(1, 6);
    let next = std::sync::atomic::AtomicUsize::new(0);
    let done = std::sync::atomic::AtomicUsize::new(0);
    let results: std::sync::Mutex<Vec<Option<serde_json::Value>>> = std::sync::Mutex::new(vec![None; jobs.pictures.len()]);
    let read_one = |engine: &OcrEngine, picture: &Picture| -> Result<serde_json::Value, String> {
        let (w, h, bgra) = read_png(&picture.file)?;
        // Enlarge as far as the reader allows, up to three times: small text is read far more reliably when larger.
        let by = (1..=3).rev().find(|k| w * k <= largest && h * k <= largest).unwrap_or(1);
        let (bw, bh, big) = enlarge(w, h, &bgra, by);
        let writer = DataWriter::new().map_err(|e| e.to_string())?;
        writer.WriteBytes(&big).map_err(|e| e.to_string())?;
        let buffer = writer.DetachBuffer().map_err(|e| e.to_string())?;
        let bitmap = SoftwareBitmap::CreateCopyFromBuffer(&buffer, BitmapPixelFormat::Bgra8, bw as i32, bh as i32)
            .map_err(|e| format!("Could not hand {} to the reader: {e}", picture.file.display()))?;
        let result = engine
            .RecognizeAsync(&bitmap)
            .and_then(|op| op.join())
            .map_err(|e| format!("Could not read the text in {}: {e}", picture.file.display()))?;
        let scale = by as f32;
        let mut lines = Vec::new();
        for line in result.Lines().map_err(|e| e.to_string())? {
            let mut words = Vec::new();
            let (mut l, mut t, mut r, mut b) = (f32::MAX, f32::MAX, 0f32, 0f32);
            for word in line.Words().map_err(|e| e.to_string())? {
                let rect = word.BoundingRect().map_err(|e| e.to_string())?;
                let (x, y, ww, wh) = (rect.X / scale, rect.Y / scale, rect.Width / scale, rect.Height / scale);
                l = l.min(x);
                t = t.min(y);
                r = r.max(x + ww);
                b = b.max(y + wh);
                words.push(serde_json::json!({ "text": word.Text().map_err(|e| e.to_string())?.to_string(), "rect": [x.round(), y.round(), ww.round(), wh.round()] }));
            }
            if words.is_empty() {
                continue;
            }
            lines.push(serde_json::json!({
                "text": line.Text().map_err(|e| e.to_string())?.to_string(),
                "rect": [l.round(), t.round(), (r - l).round(), (b - t).round()],
                "words": words,
            }));
        }
        Ok(serde_json::Value::Array(lines))
    };
    std::thread::scope(|scope| -> Result<(), String> {
        let workers: Vec<_> = (0..threads)
            .map(|_| {
                scope.spawn(|| -> Result<(), String> {
                    let engine = make_engine()?;
                    loop {
                        let i = next.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                        let Some(picture) = jobs.pictures.get(i) else { return Ok(()) };
                        let lines = read_one(&engine, picture)?;
                        results.lock().map_err(|_| "A reader failed.".to_string())?[i] = Some(lines);
                        let n = done.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
                        say(serde_json::json!({ "event": "progress", "done": n, "of": jobs.pictures.len() }));
                    }
                })
            })
            .collect();
        for w in workers {
            w.join().map_err(|_| "A reader stopped unexpectedly.".to_string())??;
        }
        Ok(())
    })?;
    let mut found = serde_json::Map::new();
    for (picture, lines) in jobs.pictures.iter().zip(results.into_inner().map_err(|_| "A reader failed.".to_string())?) {
        found.insert(picture.id.clone(), lines.unwrap_or(serde_json::Value::Array(vec![])));
    }
    std::fs::write(&jobs.out, serde_json::to_vec(&serde_json::json!({ "language": language, "pictures": found })).map_err(|e| e.to_string())?)
        .map_err(|e| format!("Could not save {}: {e}", jobs.out.display()))?;
    say(serde_json::json!({ "event": "read", "pictures": jobs.pictures.len(), "language": language }));
    Ok(())
}

/// On a Mac: Apple's Vision text recognition (part of macOS; nothing to download or licence), at its accurate level and
/// without its language correction, so a name is read as it is written and never "corrected" into a word. The answer has
/// the same shape as on Windows: every line and word, with where it is in pixels of the picture.
#[cfg(target_os = "macos")]
pub fn run(args: &[String]) -> Result<(), String> {
    let file = arg(args, "--jobs").ok_or("Say which jobs file to read, with --jobs.")?;
    let jobs: Jobs = serde_json::from_slice(&std::fs::read(&file).map_err(|e| format!("Could not read {file}: {e}"))?)
        .map_err(|e| format!("The jobs file {file} is not right: {e}"))?;
    let language = jobs.language.clone().unwrap_or_else(|| "en-US".into());
    // Vision reads small text better larger, as Windows' reader does; it takes pictures far larger than 1080p.
    let largest = 4096u32;
    say(serde_json::json!({ "event": "reader", "language": language, "largest": largest }));

    let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(2).clamp(1, 6);
    let next = std::sync::atomic::AtomicUsize::new(0);
    let done = std::sync::atomic::AtomicUsize::new(0);
    let results: std::sync::Mutex<Vec<Option<serde_json::Value>>> = std::sync::Mutex::new(vec![None; jobs.pictures.len()]);
    std::thread::scope(|scope| -> Result<(), String> {
        let workers: Vec<_> = (0..threads)
            .map(|_| {
                scope.spawn(|| -> Result<(), String> {
                    loop {
                        let i = next.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                        let Some(picture) = jobs.pictures.get(i) else { return Ok(()) };
                        let (w, h, bgra) = read_png(&picture.file)?;
                        let by = (1..=3).rev().find(|k| w * k <= largest && h * k <= largest).unwrap_or(1);
                        let (bw, bh, big) = enlarge(w, h, &bgra, by);
                        let lines = objc2::rc::autoreleasepool(|_| mac::read(bw, bh, &big, w, h, &language))
                            .map_err(|e| format!("Could not read the text in {}: {e}", picture.file.display()))?;
                        results.lock().map_err(|_| "A reader failed.".to_string())?[i] = Some(lines);
                        let n = done.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
                        say(serde_json::json!({ "event": "progress", "done": n, "of": jobs.pictures.len() }));
                    }
                })
            })
            .collect();
        for w in workers {
            w.join().map_err(|_| "A reader stopped unexpectedly.".to_string())??;
        }
        Ok(())
    })?;
    let mut found = serde_json::Map::new();
    for (picture, lines) in jobs.pictures.iter().zip(results.into_inner().map_err(|_| "A reader failed.".to_string())?) {
        found.insert(picture.id.clone(), lines.unwrap_or(serde_json::Value::Array(vec![])));
    }
    std::fs::write(&jobs.out, serde_json::to_vec(&serde_json::json!({ "language": language, "pictures": found })).map_err(|e| e.to_string())?)
        .map_err(|e| format!("Could not save {}: {e}", jobs.out.display()))?;
    say(serde_json::json!({ "event": "read", "pictures": jobs.pictures.len(), "language": language }));
    Ok(())
}

/// Where the words of a line start and end, in the UTF-16 units the Mac counts a string in: one range a word, a word being
/// what lies between spaces.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn word_ranges(line: &str) -> Vec<(String, usize, usize)> {
    let mut out = Vec::new();
    let mut at = 0usize;
    let mut word = String::new();
    let mut start = 0usize;
    for ch in line.chars() {
        if ch.is_whitespace() {
            if !word.is_empty() {
                out.push((std::mem::take(&mut word), start, at - start));
            }
        } else {
            if word.is_empty() {
                start = at;
            }
            word.push(ch);
        }
        at += ch.len_utf16();
    }
    if !word.is_empty() {
        out.push((word, start, at - start));
    }
    out
}

/// A box Vision gives (a share of the picture, measured from its bottom left) in pixels of a `w` by `h` picture, from its top
/// left: left, top, width, height.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn to_pixels(x: f64, y: f64, bw: f64, bh: f64, w: u32, h: u32) -> [f64; 4] {
    let (w, h) = (w as f64, h as f64);
    [(x * w).round(), ((1.0 - y - bh) * h).round(), (bw * w).round(), (bh * h).round()]
}

#[cfg(target_os = "macos")]
mod mac {
    use super::{to_pixels, word_ranges};
    use objc2::rc::Retained;
    use objc2::AnyThread;
    use objc2_core_graphics::{CGBitmapContextCreate, CGBitmapContextCreateImage, CGColorSpace, CGImageAlphaInfo, CGImageByteOrderInfo};
    use objc2_foundation::{NSArray, NSDictionary, NSRange, NSString};
    use objc2_vision::{VNImageRequestHandler, VNRecognizeTextRequest, VNRequest, VNRequestTextRecognitionLevel};

    /// The lines and words in a `bw` by `bh` picture (blue, green, red, alpha), placed in pixels of the `w` by `h` original.
    pub fn read(bw: u32, bh: u32, bgra: &[u8], w: u32, h: u32, language: &str) -> Result<serde_json::Value, String> {
        let mut pixels = bgra.to_vec();
        let space = CGColorSpace::new_device_rgb().ok_or("the Mac would not make a picture")?;
        let info = CGImageAlphaInfo::NoneSkipFirst.0 | CGImageByteOrderInfo::Order32Little.0;
        // SAFETY: `pixels` is bw * bh * 4 bytes, kept until the image has been made (which copies them).
        let context = unsafe { CGBitmapContextCreate(pixels.as_mut_ptr().cast(), bw as usize, bh as usize, 8, bw as usize * 4, Some(&space), info) }
            .ok_or("the Mac would not take the picture")?;
        let image = CGBitmapContextCreateImage(Some(&context)).ok_or("the Mac would not make a picture")?;
        drop(context);

        let request = VNRecognizeTextRequest::new();
        request.setRecognitionLevel(VNRequestTextRecognitionLevel::Accurate);
        request.setUsesLanguageCorrection(false);
        request.setRecognitionLanguages(&NSArray::from_retained_slice(&[NSString::from_str(language)]));
        let options = NSDictionary::new();
        let handler = unsafe { VNImageRequestHandler::initWithCGImage_options(VNImageRequestHandler::alloc(), &image, &options) };
        let as_request: Retained<VNRequest> = Retained::into_super(Retained::into_super(request.clone()));
        handler.performRequests_error(&NSArray::from_retained_slice(&[as_request])).map_err(|e| e.localizedDescription().to_string())?;

        let mut lines = Vec::new();
        for observation in request.results().map(|r| r.to_vec()).unwrap_or_default() {
            let Some(text) = observation.topCandidates(1).firstObject() else { continue };
            let line = text.string().to_string();
            let b = unsafe { observation.boundingBox() };
            let rect = to_pixels(b.origin.x, b.origin.y, b.size.width, b.size.height, w, h);
            let mut words = Vec::new();
            for (word, start, len) in word_ranges(&line) {
                let at = unsafe { text.boundingBoxForRange_error(NSRange::new(start, len)) };
                let r = match at {
                    Ok(o) => {
                        let b = unsafe { o.boundingBox() };
                        to_pixels(b.origin.x, b.origin.y, b.size.width, b.size.height, w, h)
                    }
                    Err(_) => rect,
                };
                words.push(serde_json::json!({ "text": word, "rect": r }));
            }
            if words.is_empty() {
                continue;
            }
            lines.push(serde_json::json!({ "text": line, "rect": rect, "words": words }));
        }
        Ok(serde_json::Value::Array(lines))
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
pub fn run(_args: &[String]) -> Result<(), String> {
    Err("Reading text in pictures needs Windows or a Mac.".into())
}

#[cfg(test)]
mod tests {
    use super::{enlarge, to_pixels, word_ranges};

    #[test]
    fn words_are_found_where_the_mac_counts_them() {
        assert_eq!(word_ranges("  Save  lesson"), vec![("Save".into(), 2, 4), ("lesson".into(), 8, 6)]);
        // One letter outside the first plane of Unicode counts as two units on the Mac.
        assert_eq!(word_ranges("\u{1F600} ok"), vec![("\u{1F600}".into(), 0, 2), ("ok".into(), 3, 2)]);
        assert!(word_ranges("   ").is_empty());
    }

    #[test]
    fn a_box_from_the_bottom_left_is_placed_from_the_top_left() {
        assert_eq!(to_pixels(0.5, 0.0, 0.25, 0.5, 100, 200), [50.0, 100.0, 25.0, 100.0]);
        assert_eq!(to_pixels(0.0, 0.9, 1.0, 0.1, 1920, 1080), [0.0, 0.0, 1920.0, 108.0]);
    }

    #[test]
    fn enlarging_keeps_flat_colour_and_doubles_the_size() {
        let px = [10u8, 20, 30, 255].repeat(4);
        let (w, h, out) = enlarge(2, 2, &px, 2);
        assert_eq!((w, h), (4, 4));
        assert!(out.chunks_exact(4).all(|p| p == [10, 20, 30, 255]));
    }
}
