# Makes the key that signs OpenStage Studio's updates (docs/updates.md). Run it once, yourself: Make Update Key.bat does,
# and it asks for a password (twice) that you choose. Ported from Prism Transcribe's tools/make-update-key.ps1.
#
# What it makes: a private key file and its public half, in a folder outside the repository (by default
# OpenStageStudio-update-key in your profile folder). The public half is put into src-tauri\src\updates.rs (PUBKEY), so the
# Studio built from then on trusts only files signed with this key. Check the change with `git diff`, and commit it.
#
# THE PRIVATE KEY AND ITS PASSWORD ARE THE ONLY WAY TO SIGN AN UPDATE. Keep the folder out of the repository, out of any
# sync folder that others can read, and back it up (a second copy on another drive, and the password in a password
# manager). If the key or its password is lost, the Studios already installed can never be updated by the button again (a
# new setup would have to be installed by hand once, carrying a new key). If someone else gets both, they could sign an
# update that people's Studios would accept: then make a new key at once and publish a setup built with it. This script
# never prints the private key.
#
# Parameters, for testing only: -Folder (where the key goes), -NoSource (leave updates.rs alone), -Password (skip the
# question; a password on a command line can be read by other programs, so do not use it for the real key).

param([string]$Folder = (Join-Path $env:USERPROFILE 'OpenStageStudio-update-key'), [switch]$NoSource, [string]$Password = $null)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$tauriCli = Join-Path $root 'node_modules\.bin\tauri.cmd'
if (-not (Test-Path $tauriCli)) { throw 'Tauri''s command line is not installed: run Build Studio.bat (or npm install) first' }
$key = Join-Path $Folder 'openstage-studio-update.key'
if (Test-Path $key) { throw "There is already a key at $key. It is not replaced (replacing it would stop every installed Studio from updating). Move it away yourself if you mean to." }
$fullRoot = [IO.Path]::GetFullPath($root).TrimEnd('\') + '\'
$fullFolder = [IO.Path]::GetFullPath($Folder).TrimEnd('\') + '\'
if ($fullFolder.StartsWith($fullRoot, 'OrdinalIgnoreCase') -or $fullRoot.StartsWith($fullFolder, 'OrdinalIgnoreCase')) { throw 'The key folder must not be inside the repository' }
New-Item -ItemType Directory -Force $Folder | Out-Null

if ($Password) {
    & $tauriCli signer generate --ci -w $key -p $Password
} else {
    & $tauriCli signer generate -w $key
}
if ($LASTEXITCODE -or -not (Test-Path "$key.pub")) { throw 'the key was not made' }

$public = (Get-Content "$key.pub" -Raw).Trim()
"The public key (safe to publish):"
$public
""
if ($NoSource) {
    "Not put into updates.rs (-NoSource)."
} else {
    $path = Join-Path $root 'src-tauri\src\updates.rs'
    $text = [System.IO.File]::ReadAllText($path)
    $pattern = 'pub const PUBKEY: &str = "[^"]*";'
    if ($text -notmatch $pattern) { throw 'PUBKEY was not found in updates.rs' }
    $replaced = [regex]::Replace($text, $pattern, ('pub const PUBKEY: &str = "' + $public + '";'))
    [System.IO.File]::WriteAllText($path, $replaced, (New-Object System.Text.UTF8Encoding $false))
    "Put into src-tauri\src\updates.rs. Review it with git diff, then commit it."
}
""
"Now: BACK UP $Folder (the private key) and keep its password safe."
