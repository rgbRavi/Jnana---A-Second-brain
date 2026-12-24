// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

//! Agent tools that open apps, files and folders. An AI model picks the arguments, so nothing
//! here may run code: no shell, at most one argument, and never a program, script or shortcut
//! as the thing being opened. Every command re-checks its input — the TS side is never trusted.

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Command;
use tauri_plugin_opener::OpenerExt;

/// Extensions that run code when opened (default `PATHEXT` included, so emptying the env var
/// can't widen this), on every platform. Stricter than needed on some — that's the point.
const BANNED_EXT: &[&str] = &[
    // default PATHEXT
    "com", "exe", "bat", "cmd", "vbs", "vbe", "js", "jse", "wsf", "wsh", "msc", "cpl",
    // plan list
    "lnk", "url", "ps1", "hta", "msi", "reg", "scr", "jar",
    "sh", "command", "app", "desktop", "py", "pl", "rb", "mjs", "cjs",
    // other Windows launchers and installers
    "pif", "msp", "mst", "psm1", "psd1", "pyw", "chm", "inf", "scf", "website", "application",
    "appref-ms", "settingcontent-ms", "diagcab", "appx", "appxbundle", "msix", "msixbundle",
    "appinstaller", "xll", "gadget", "workflow", "scpt", "scptd", "applescript",
    // code another program loads (`dotnet x.dll`, `rundll32 x.dll`)
    "dll", "ocx", "sys", "drv", "class",
    // script hosts, shortcuts and remote/settings files that run or reach out when opened,
    // and disk images that mount (their contents then autoplay or sit one click away)
    "ahk", "au3", "terminal", "fileloc", "webloc", "inetloc", "msu", "ppkg", "rdp", "library-ms",
    "searchconnector-ms", "theme", "themepack", "iso", "img", "vhd", "vhdx",
];

/// Shells, interpreters and launchers: never listed as apps, and launched with no argument.
/// Matched against each word of the file stem with trailing version digits dropped
/// (`git-bash` → bash, `python3.12` → python).
const INTERPRETERS: &[&str] = &[
    "cmd", "powershell", "pwsh", "wscript", "cscript", "mshta", "bash", "sh", "zsh", "python",
    "python3", "node", "perl", "ruby", "java", "osascript",
    // more of the same kind
    "pythonw", "javaw", "py", "pyw", "fish", "ksh", "csh", "tcsh", "dash", "nu", "deno", "bun",
    "php", "lua", "tclsh", "wish", "rscript", "wsl", "rundll", "regsvr", "msiexec", "cmstp",
    "installutil", "regasm", "regsvcs", "conhost", "wt", "windowsterminal", "terminal", "iterm",
    "hh", "forfiles", "schtasks", "wmic", "certutil", "bitsadmin", "mmc", "control", "sudo",
    "env", "xargs", "open", "start", "dotnet", "electron", "msbuild", "mongosh",
    "autohotkey", "autohotkeyu", "autohotkeya", "autoit3", "autoit",
];

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct AppEntry {
    pub name: String,
    pub path: String,
}

/// `\\?\C:\x` → `C:\x`, `\\?\UNC\server\share` → `\\server\share`; other paths unchanged.
fn strip_verbatim(p: &Path) -> String {
    let s = p.to_string_lossy();
    if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{}", rest)
    } else if let Some(rest) = s.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        s.into_owned()
    }
}

const NOT_LOCAL: &str = "Jnana only opens files and folders on this computer's drives.";

/// `\\server\share`, `\\?\…`, `\\.\…` (either slash): network and device paths. Refused before
/// anything touches them — resolving a network path already connects (and can send credentials).
fn network_or_device(path: &str) -> bool {
    let mut c = path.chars();
    matches!((c.next(), c.next()), (Some('\\' | '/'), Some('\\' | '/')))
}

pub(crate) fn canonical(path: &str) -> Result<PathBuf, String> {
    let path = path.trim();
    if network_or_device(path) {
        return Err(NOT_LOCAL.into());
    }
    let p = Path::new(path);
    if path.is_empty() || !p.is_absolute() {
        return Err("Give the full path to the file or folder.".into());
    }
    let c = p.canonicalize().map_err(|_| "That file or folder doesn't exist.".to_string())?;
    Ok(PathBuf::from(strip_verbatim(&c)))
}

fn banned_ext(p: &Path) -> bool {
    p.extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        // `.{CLSID}` folders open as shell objects
        .map_or(false, |e| e.starts_with('{') || BANNED_EXT.contains(&e.as_str()))
}

#[cfg(unix)]
fn executable(p: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    p.metadata().map_or(false, |m| m.is_file() && m.permissions().mode() & 0o111 != 0)
}
#[cfg(not(unix))]
fn executable(_: &Path) -> bool {
    false
}

/// Canonicalise (resolves `..` and symlinks), must exist, must not be something that runs.
pub fn check_openable(path: &str) -> Result<PathBuf, String> {
    let p = canonical(path)?;
    if banned_ext(&p) || executable(&p) {
        return Err("Jnana doesn't open programs or scripts.".into());
    }
    Ok(p)
}

fn is_interpreter(exe: &Path) -> bool {
    let stem = exe.file_stem().map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default();
    let hit = stem
        .split(|c: char| !c.is_ascii_alphanumeric())
        .flat_map(|w| [w, w.trim_end_matches(|c: char| c.is_ascii_digit())])
        .any(|w| !w.is_empty() && INTERPRETERS.contains(&w));
    hit
}

/// The app to launch: an existing program (Windows `.exe`, macOS `.app` bundle, Linux a file that can be run).
fn check_app(path: &str) -> Result<PathBuf, String> {
    let exe = canonical(path).map_err(|e| if e == NOT_LOCAL { e } else { "That app isn't on this computer.".to_string() })?;
    let ext = exe.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    let ok = if cfg!(windows) {
        exe.is_file() && ext == "exe"
    } else if cfg!(target_os = "macos") {
        exe.is_dir() && ext == "app"
    } else {
        executable(&exe)
    };
    if !ok {
        return Err("That isn't an app Jnana can open.".into());
    }
    Ok(exe)
}

/// Everything `open_app` checks, without launching (so tests can run it).
fn check_launch(path: &str, arg: Option<&str>) -> Result<(PathBuf, Option<PathBuf>), String> {
    let exe = check_app(path)?;
    let arg = match arg {
        None => None,
        Some(_) if is_interpreter(&exe) => {
            return Err("That app can only be opened on its own, without a file or folder.".into())
        }
        Some(a) => Some(check_openable(a)?),
    };
    Ok((exe, arg))
}

/// `Obsidian\Obsidian.exe`, `Microsoft VS Code\Code.exe` — not `Uninstall Obsidian.exe` or helpers.
#[cfg_attr(not(windows), allow(dead_code))]
fn matches_folder(stem: &str, folder: &str) -> bool {
    let norm = |s: &str| s.chars().filter(|c| c.is_alphanumeric()).collect::<String>().to_lowercase();
    let s = norm(stem);
    s.len() >= 3 && (s == norm(folder) || folder.split(|c: char| !c.is_alphanumeric()).any(|w| w.to_lowercase() == s))
}

#[cfg_attr(not(any(windows, target_os = "macos")), allow(dead_code))]
fn read_dirs(dir: &Path) -> Vec<PathBuf> {
    std::fs::read_dir(dir)
        .map(|rd| rd.flatten().map(|e| e.path()).collect())
        .unwrap_or_default()
}

/// `.exe` files directly in `dir` whose stem matches `dir`'s name, named after the folder.
#[cfg_attr(not(windows), allow(dead_code))]
fn apps_in(dir: &Path, out: &mut Vec<AppEntry>) {
    let Some(folder) = dir.file_name().map(|f| f.to_string_lossy().into_owned()) else { return };
    for f in read_dirs(dir) {
        let is_exe = f.extension().map_or(false, |e| e.eq_ignore_ascii_case("exe"));
        let stem = f.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
        if is_exe && f.is_file() && matches_folder(&stem, &folder) && !is_interpreter(&f) {
            if let Ok(c) = f.canonicalize() {
                out.push(AppEntry { name: folder.clone(), path: strip_verbatim(&c) });
            }
        }
    }
}

fn finish(mut out: Vec<AppEntry>) -> Vec<AppEntry> {
    out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()).then(a.path.cmp(&b.path)));
    let mut seen = std::collections::HashSet::new();
    out.retain(|a| seen.insert(a.path.to_lowercase()));
    out
}

/// Apps an agent may be pointed at by name. Windows: two folder levels under the usual install
/// roots; macOS: `/Applications/*.app`; Linux: none (the user names apps in the editor).
#[tauri::command]
pub fn list_apps() -> Vec<AppEntry> {
    #[allow(unused_mut)] // Linux adds nothing
    let mut out = Vec::new();
    #[cfg(windows)]
    for var in ["LOCALAPPDATA", "ProgramFiles", "ProgramFiles(x86)"] {
        let Some(root) = std::env::var_os(var) else { continue };
        let root = if var == "LOCALAPPDATA" { Path::new(&root).join("Programs") } else { PathBuf::from(root) };
        for a in read_dirs(&root).into_iter().filter(|d| d.is_dir()) {
            apps_in(&a, &mut out);
            for b in read_dirs(&a).into_iter().filter(|d| d.is_dir()) {
                apps_in(&b, &mut out);
            }
        }
    }
    #[cfg(target_os = "macos")]
    for a in read_dirs(Path::new("/Applications")) {
        let is_app = a.extension().map_or(false, |e| e == "app");
        if is_app && a.is_dir() && !is_interpreter(&a) {
            let name = a.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
            out.push(AppEntry { name, path: strip_verbatim(&a) });
        }
    }
    finish(out)
}

/// The canonical form of a path an agent wants to open, so permission checks compare like with like.
#[tauri::command]
pub fn resolve_open_path(path: String) -> Result<String, String> {
    check_openable(&path).map(|p| p.to_string_lossy().into_owned())
}

/// The form of an app's path that `list_apps` returns, so a picked app compares equal to a listed one.
#[tauri::command]
pub fn resolve_app_path(path: String) -> Result<String, String> {
    check_app(&path).map(|p| strip_verbatim(&p))
}

/// Launch an app directly (never through a shell), optionally with one file or folder.
#[tauri::command]
pub fn open_app(path: String, arg: Option<String>) -> Result<(), String> {
    let (exe, arg) = check_launch(&path, arg.as_deref())?;
    let mut cmd = if cfg!(target_os = "macos") {
        let mut c = Command::new("/usr/bin/open");
        c.arg("-a").arg(&exe);
        c
    } else {
        Command::new(&exe)
    };
    if let Some(a) = arg {
        cmd.arg(a);
    }
    let mut child = cmd.spawn().map_err(|_| "Couldn't open that app.".to_string())?;
    // Not waited on by the caller; reaped here so Unix doesn't keep a zombie.
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

/// Open a file or folder with its usual app.
#[tauri::command]
pub fn open_path(app: tauri::AppHandle, path: String) -> Result<(), String> {
    let p = check_openable(&path)?;
    app.opener()
        .open_path(p.to_string_lossy().into_owned(), None::<&str>)
        .map_err(|_| "Couldn't open that file or folder.".to_string())
}

#[derive(Serialize, Debug, PartialEq)]
pub struct SavePath {
    pub path: String,
    pub exists: bool,
}

const NO_SAVE: &str = "Jnana doesn't save programs or scripts.";
const MB: usize = 1024 * 1024;

/// A name Windows would quietly rewrite or treat as a device/stream: `x.exe.` and `x.exe ` are
/// saved as `x.exe`, `a.txt:s` writes a hidden stream, `CON`/`nul.txt` are devices.
fn unsafe_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or("").trim_end().to_ascii_lowercase();
    let device = matches!(stem.as_str(), "con" | "prn" | "aux" | "nul" | "conin$" | "conout$")
        || (stem.len() == 4
            && (stem.starts_with("com") || stem.starts_with("lpt"))
            && stem.as_bytes()[3].is_ascii_digit());
    name.is_empty() || name == "." || name == ".." || name.ends_with('.') || name.ends_with(' ')
        || name.chars().any(|c| c == ':' || c.is_control() || r#"<>"|?*"#.contains(c))
        || device
}

/// Where an agent may save a file: an existing local folder (canonicalised, so `..` and links in
/// the folder are resolved) plus a plain file name that isn't a program, script or link.
fn check_save(path: &str) -> Result<SavePath, String> {
    check_save_in(&crate::db::data_dir(), path)
}

fn check_save_in(data: &Path, path: &str) -> Result<SavePath, String> {
    let path = path.trim();
    if network_or_device(path) {
        return Err(NOT_LOCAL.into());
    }
    if path.is_empty() || !Path::new(path).is_absolute() {
        return Err("Give the full path to the file.".into());
    }
    let name = path.rsplit(['/', '\\']).next().unwrap_or("");
    if unsafe_name(name) {
        return Err("That isn't a file name Jnana can save.".into());
    }
    let dir = Path::new(&path[..path.len() - name.len()]);
    let dir = dir
        .canonicalize()
        .ok()
        .filter(|d| d.is_dir())
        .ok_or_else(|| "That folder doesn't exist.".to_string())?;
    // Git runs hook files (no extension needed) on the next commit.
    if dir.components().any(|c| c.as_os_str().eq_ignore_ascii_case(".git")) {
        return Err(NO_SAVE.into());
    }
    let file = PathBuf::from(strip_verbatim(&dir)).join(name);
    crate::db::check_outside(data, &file)?;
    if banned_ext(&file) {
        return Err(NO_SAVE.into());
    }
    let Ok(meta) = std::fs::symlink_metadata(&file) else {
        return Ok(SavePath { path: file.to_string_lossy().into_owned(), exists: false });
    };
    // A link (or anything resolving elsewhere) would write outside the folder that was allowed.
    let real = file.canonicalize().map(|c| strip_verbatim(&c)).unwrap_or_default();
    if meta.file_type().is_symlink() || !real.eq_ignore_ascii_case(&file.to_string_lossy()) {
        return Err("That file is a link; Jnana won't save through it.".into());
    }
    if !meta.is_file() {
        return Err("That's a folder, not a file.".into());
    }
    if executable(&file) {
        return Err(NO_SAVE.into());
    }
    Ok(SavePath { path: file.to_string_lossy().into_owned(), exists: true })
}

/// The canonical path an agent would save to, and whether a file is already there.
#[tauri::command]
pub fn resolve_save_path(path: String) -> Result<SavePath, String> {
    check_save(&path)
}

#[derive(Serialize, Debug, PartialEq)]
pub struct SaveResult {
    /// SHA-256 (hex) of the bytes written: Undo acts only while the file still has them.
    pub hash: String,
    /// File name (never a path) of the copy of the file this save replaced.
    pub backup: Option<String>,
}

fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(bytes).iter().map(|b| format!("{:02x}", b)).collect()
}

/// A plain name (`[A-Za-z0-9-]`) that can only ever be a file directly in the backups folder.
fn plain_name(s: &str, max: usize) -> bool {
    !s.is_empty() && s.len() <= max && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

fn backups_dir() -> PathBuf {
    crate::db::data_dir().join("agent-file-backups")
}

fn save_to(backups: &Path, path: &str, content: &str, overwrite: bool, max_bytes: u64, run_id: &str) -> Result<SaveResult, String> {
    if !plain_name(run_id, 64) {
        return Err("Couldn't save that file.".into());
    }
    let target = check_save(path)?;
    if target.exists && !overwrite {
        return Err("That file already exists.".into());
    }
    let limit = max_bytes.clamp(MB as u64, 50 * MB as u64);
    if content.len() as u64 > limit {
        return Err(format!("That file is too large to save ({} MB limit).", limit.div_ceil(MB as u64)));
    }
    let backup = if target.exists { Some(back_up(backups, &target.path, run_id)?) } else { None };
    if std::fs::write(&target.path, content).is_err() {
        if let Some(b) = &backup {
            let _ = std::fs::remove_file(backups.join(b));
        }
        return Err("Couldn't save that file.".into());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&target.path, std::fs::Permissions::from_mode(0o644));
    }
    Ok(SaveResult { hash: sha256_hex(content.as_bytes()), backup })
}

/// Copies `file` to `<backups>/<run_id>-<n>` (first free n) and returns that name.
fn back_up(backups: &Path, file: &str, run_id: &str) -> Result<String, String> {
    const FAIL: &str = "Couldn't back up the file being replaced, so it wasn't saved.";
    std::fs::create_dir_all(backups).map_err(|_| FAIL.to_string())?;
    for n in 1..10_000 {
        let name = format!("{run_id}-{n}");
        match std::fs::OpenOptions::new().write(true).create_new(true).open(backups.join(&name)) {
            Ok(mut out) => {
                let copied = std::fs::File::open(file).and_then(|mut src| std::io::copy(&mut src, &mut out));
                if copied.is_err() {
                    let _ = std::fs::remove_file(backups.join(&name));
                    return Err(FAIL.into());
                }
                return Ok(name);
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(_) => return Err(FAIL.into()),
        }
    }
    Err(FAIL.into())
}

const CHANGED: &str = "That file changed since the agent saved it \u{2014} Jnana won't undo it.";

fn undo_in(backups: &Path, path: &str, hash: &str, backup: Option<String>) -> Result<(), String> {
    let target = check_save(path)?;
    let bytes = std::fs::read(&target.path).map_err(|_| CHANGED.to_string())?;
    if !sha256_hex(&bytes).eq_ignore_ascii_case(hash) {
        return Err(CHANGED.into());
    }
    match backup {
        Some(name) => {
            // Only a bare name the save returned: never a path from the webview.
            if !plain_name(&name, 80) {
                return Err("Couldn't find the earlier version of that file.".into());
            }
            let src = backups.join(&name);
            if !std::fs::symlink_metadata(&src).map_or(false, |m| m.is_file()) {
                return Err("Couldn't find the earlier version of that file.".into());
            }
            std::fs::copy(&src, &target.path).map_err(|_| "Couldn't restore that file.".to_string())?;
            let _ = std::fs::remove_file(&src);
        }
        None => std::fs::remove_file(&target.path).map_err(|_| "Couldn't delete that file.".to_string())?,
    }
    Ok(())
}

/// `<run_id>-<n>` backups only; a missing folder is fine.
fn delete_backups_in(backups: &Path, run_id: &str) -> Result<(), String> {
    if !plain_name(run_id, 64) {
        return Err("Couldn't remove that run's file backups.".into());
    }
    let prefix = format!("{run_id}-");
    for e in std::fs::read_dir(backups).into_iter().flatten().flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        let ours = name.strip_prefix(&prefix).map_or(false, |n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()));
        if ours {
            let _ = std::fs::remove_file(e.path());
        }
    }
    Ok(())
}

fn prune_backups_in(backups: &Path, max_age: std::time::Duration) {
    let now = std::time::SystemTime::now();
    for e in std::fs::read_dir(backups).into_iter().flatten().flatten() {
        let Ok(modified) = e.metadata().and_then(|m| m.modified()) else { continue };
        if now.duration_since(modified).unwrap_or_default() >= max_age {
            let _ = std::fs::remove_file(e.path());
        }
    }
}

/// Save UTF-8 text. Re-checks the path; replaces an existing file only when `overwrite`, after
/// copying it to the backups folder so Undo can put it back.
#[tauri::command]
pub fn save_file(path: String, content: String, overwrite: bool, max_bytes: u64, run_id: String) -> Result<SaveResult, String> {
    save_to(&backups_dir(), &path, &content, overwrite, max_bytes, &run_id)
}

/// Undo an agent's save: restore the backup, or delete the file it created — only while the file
/// is still exactly what the agent wrote.
#[tauri::command]
pub fn undo_saved_file(path: String, hash: String, backup: Option<String>) -> Result<(), String> {
    undo_in(&backups_dir(), &path, &hash, backup)
}

#[tauri::command]
pub fn delete_file_backups(run_id: String) -> Result<(), String> {
    delete_backups_in(&backups_dir(), &run_id)
}

/// Startup sweep: backups older than 15 days go.
pub fn prune_file_backups() {
    prune_backups_in(&backups_dir(), std::time::Duration::from_secs(15 * 86_400));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn save_refuses_git_folders() {
        let d = tmp("git");
        std::fs::create_dir_all(d.join(".git").join("hooks")).unwrap();
        let p = d.join(".git").join("hooks").join("pre-commit");
        assert_eq!(check_save(&p.to_string_lossy()), Err(NO_SAVE.to_string()));
        let ok = d.join("main.cpp");
        assert!(check_save(&ok.to_string_lossy()).is_ok());
    }

    fn tmp(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("jnana-launch-{}-{}", name, std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }
    fn touch(p: &Path) -> String {
        std::fs::write(p, b"x").unwrap();
        p.to_string_lossy().into_owned()
    }
    const NO: &str = "Jnana doesn't open programs or scripts.";

    #[test]
    fn launch_refuses_programs_scripts_and_shortcuts() {
        let d = tmp("ext");
        for n in ["x.exe", "x.BAT", "x.lnk", "x.ps1", "x.cmd", "x.sh", "x.py", "x.mjs", "x.CJS", "x.url", "x.dll", "x.{645FF040-5081-101B-9F08-00AA002F954E}"] {
            assert_eq!(check_openable(&touch(&d.join(n))), Err(NO.into()), "{n}");
        }
        assert!(check_openable(&touch(&d.join("notes.md"))).is_ok());
        assert!(check_openable(&d.to_string_lossy()).is_ok(), "a folder opens");
    }

    #[test]
    fn launch_refuses_newer_code_running_types() {
        let d = tmp("ext2");
        for n in ["x.ahk", "x.au3", "x.terminal", "x.fileloc", "x.webloc", "x.inetloc", "x.msu", "x.ppkg", "x.rdp",
            "x.library-ms", "x.searchConnector-ms", "x.theme", "x.themepack", "x.iso", "x.img", "x.vhd", "x.VHDX"] {
            assert_eq!(check_openable(&touch(&d.join(n))), Err(NO.into()), "{n}");
        }
    }

    #[test]
    fn launch_refuses_network_and_device_paths_before_touching_them() {
        for p in [r"\\server\share\a.md", r"\\?\C:\x\a.md", r"\\?\UNC\server\share\a.md", r"\\.\PhysicalDrive0",
            "//server/share/a.md", r"\/server\share", r"  \\server\share"] {
            assert_eq!(check_openable(p), Err(NOT_LOCAL.into()), "{p}");
            assert_eq!(resolve_open_path(p.into()), Err(NOT_LOCAL.into()), "{p}");
            assert_eq!(check_app(p), Err(NOT_LOCAL.into()), "{p}");
            assert_eq!(resolve_app_path(p.into()), Err(NOT_LOCAL.into()), "{p}");
        }
        #[cfg(not(target_os = "macos"))] // a macOS app is a .app folder
        {
            let d = tmp("unc-arg");
            let app = touch(&d.join("Code.exe"));
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(&app, std::fs::Permissions::from_mode(0o755)).unwrap();
            }
            assert_eq!(check_launch(&app, Some(r"\\server\share\a.md")).unwrap_err(), NOT_LOCAL);
        }
    }

    #[test]
    fn launch_refuses_missing_and_relative_paths() {
        let d = tmp("missing");
        assert_eq!(check_openable(&d.join("nope.md").to_string_lossy()), Err("That file or folder doesn't exist.".into()));
        assert!(check_openable("notes.md").is_err());
        assert!(check_openable("").is_err());
    }

    #[test]
    fn launch_canonicalises_before_checks() {
        let d = tmp("dots");
        std::fs::create_dir_all(d.join("a")).unwrap();
        touch(&d.join("b.txt"));
        touch(&d.join("x.exe"));
        let sep = std::path::MAIN_SEPARATOR;
        let via = format!("{}{sep}a{sep}..{sep}b.txt", d.to_string_lossy());
        let got = check_openable(&via).unwrap();
        assert_eq!(got, PathBuf::from(strip_verbatim(&d.join("b.txt").canonicalize().unwrap())));
        assert!(!got.to_string_lossy().contains(".."));
        assert!(!got.to_string_lossy().starts_with(r"\\?\"));
        assert_eq!(check_openable(&format!("{}{sep}a{sep}..{sep}x.exe", d.to_string_lossy())), Err(NO.into()));
        // escaping a named folder: notes\..\other\x.txt is not inside notes
        std::fs::create_dir_all(d.join("notes")).unwrap();
        std::fs::create_dir_all(d.join("other")).unwrap();
        touch(&d.join("other").join("x.txt"));
        let esc = check_openable(&format!("{}{sep}notes{sep}..{sep}other{sep}x.txt", d.to_string_lossy())).unwrap();
        let notes = strip_verbatim(&d.join("notes").canonicalize().unwrap());
        assert!(!esc.starts_with(&notes));
        assert_eq!(resolve_open_path(via).unwrap(), got.to_string_lossy());
    }

    #[test]
    fn launch_resolves_symlinks_out_of_a_folder() {
        let d = tmp("link");
        std::fs::create_dir_all(d.join("notes")).unwrap();
        let real = d.join("secret.txt");
        touch(&real);
        let link = d.join("notes").join("s.txt");
        #[cfg(unix)]
        let made = std::os::unix::fs::symlink(&real, &link).is_ok();
        #[cfg(windows)]
        let made = std::os::windows::fs::symlink_file(&real, &link).is_ok(); // needs Developer Mode
        if !made {
            return;
        }
        let got = check_openable(&link.to_string_lossy()).unwrap();
        assert_eq!(got, PathBuf::from(strip_verbatim(&real.canonicalize().unwrap())));
        // a symlink can't disguise a program either
        let exe = d.join("run.exe");
        touch(&exe);
        let l2 = d.join("notes").join("fine.md");
        #[cfg(unix)]
        std::os::unix::fs::symlink(&exe, &l2).unwrap();
        #[cfg(windows)]
        std::os::windows::fs::symlink_file(&exe, &l2).unwrap();
        assert_eq!(check_openable(&l2.to_string_lossy()), Err(NO.into()));
    }

    #[test]
    fn resolve_app_path_checks_and_strips() {
        let d = tmp("resolve-app");
        let notes = touch(&d.join("notes.md"));
        assert!(resolve_app_path(notes).is_err());
        assert!(resolve_app_path(d.join("gone.exe").to_string_lossy().into_owned()).is_err());
        #[cfg(windows)]
        {
            let exe = touch(&d.join("Code.exe"));
            let got = resolve_app_path(exe).unwrap();
            assert!(got.ends_with("Code.exe") && !got.starts_with(r"\\?\"));
        }
    }

    #[test]
    fn launch_strips_verbatim_prefixes() {
        assert_eq!(strip_verbatim(Path::new(r"\\?\C:\x\a.md")), r"C:\x\a.md");
        assert_eq!(strip_verbatim(Path::new(r"\\?\UNC\server\share\a.md")), r"\\server\share\a.md");
        assert_eq!(strip_verbatim(Path::new("/home/a.md")), "/home/a.md");
    }

    #[test]
    fn launch_spots_interpreters() {
        for n in ["powershell.exe", "PowerShell.EXE", "cmd.exe", "git-bash.exe", "python3.12.exe", "pythonw.exe", "pwsh", "Terminal.app", "node", "dotnet.exe", "rundll32.exe",
            "AutoHotkey.exe", "AutoHotkey64.exe", "AutoHotkeyU64.exe", "AutoIt3.exe", "AutoIt3_x64.exe"] {
            assert!(is_interpreter(Path::new(n)), "{n}");
        }
        for n in ["Code.exe", "Obsidian.exe", "flash.exe", "Spotify.app", "shotcut.exe"] {
            assert!(!is_interpreter(Path::new(n)), "{n}");
        }
    }

    #[test]
    fn launch_lists_exes_named_like_their_folder() {
        assert!(matches_folder("Code", "Microsoft VS Code"));
        assert!(matches_folder("Obsidian", "Obsidian"));
        assert!(!matches_folder("unins000", "Microsoft VS Code"));
        assert!(!matches_folder("Uninstall Obsidian", "Obsidian"));
        assert!(!matches_folder("steamerrorreporter", "Steam"));
        assert!(matches_folder("Requestly API Client", "requestly-api-client"));
        assert!(!matches_folder("7z", "7-Zip"));
        let d = tmp("apps");
        let app = d.join("Microsoft VS Code");
        std::fs::create_dir_all(&app).unwrap();
        touch(&app.join("Code.exe"));
        touch(&app.join("unins000.exe"));
        touch(&app.join("Uninstall Code.exe"));
        let py = d.join("Python");
        std::fs::create_dir_all(&py).unwrap();
        touch(&py.join("python.exe"));
        let mut out = Vec::new();
        apps_in(&app, &mut out);
        apps_in(&app, &mut out);
        apps_in(&py, &mut out);
        let out = finish(out);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].name, "Microsoft VS Code");
        assert!(out[0].path.ends_with("Code.exe") && !out[0].path.starts_with(r"\\?\"));
    }

    const NO_SAVE: &str = "Jnana doesn't save programs or scripts.";
    fn at(d: &Path, rest: &str) -> String {
        format!("{}{}{}", d.to_string_lossy(), std::path::MAIN_SEPARATOR, rest)
    }

    #[test]
    fn save_refuses_programs_and_names_windows_would_rewrite() {
        let d = tmp("save-ext");
        for n in ["x.exe", "x.BAT", "x.ps1", "x.lnk", "x.{645FF040-5081-101B-9F08-00AA002F954E}"] {
            assert_eq!(resolve_save_path(at(&d, n)), Err(NO_SAVE.into()), "{n}");
        }
        // Windows drops trailing dots and spaces (x.exe. → x.exe); `:` names a hidden stream
        for n in ["x.exe.", "x.exe ", "a.txt:s.exe", "x.txt:s", "CON", "nul.txt", "Com1.cpp", ".", ".."] {
            assert!(resolve_save_path(at(&d, n)).is_err(), "{n}");
        }
        assert!(resolve_save_path(at(&d, "")).is_err(), "no file name");
        assert!(resolve_save_path("hello.cpp".into()).is_err());
        assert!(resolve_save_path("".into()).is_err());
        assert_eq!(resolve_save_path(at(&d, "hello.cpp")).unwrap().exists, false);
    }

    #[test]
    fn save_refuses_network_paths_missing_folders_and_folders() {
        for p in [r"\\server\share\a.cpp", "//server/share/a.cpp", r"\\?\C:\x\a.cpp"] {
            assert_eq!(resolve_save_path(p.into()), Err(NOT_LOCAL.into()), "{p}");
            assert_eq!(save(p, "x", true), Err(NOT_LOCAL.into()), "{p}");
        }
        let d = tmp("save-missing");
        assert_eq!(resolve_save_path(at(&d, &format!("nope{}a.cpp", std::path::MAIN_SEPARATOR))), Err("That folder doesn't exist.".into()));
        assert!(!d.join("nope").exists(), "no folder is created");
        std::fs::create_dir_all(d.join("sub")).unwrap();
        assert!(resolve_save_path(at(&d, "sub")).is_err(), "a folder isn't a file");
        assert!(save(&at(&d, "sub"), "x", true).is_err());
    }

    #[test]
    fn save_canonicalises_the_folder() {
        let d = tmp("save-dots");
        std::fs::create_dir_all(d.join("a")).unwrap();
        let sep = std::path::MAIN_SEPARATOR;
        let got = resolve_save_path(at(&d, &format!("a{sep}..{sep}b.cpp"))).unwrap();
        let want = PathBuf::from(strip_verbatim(&d.canonicalize().unwrap())).join("b.cpp");
        assert_eq!(got, SavePath { path: want.to_string_lossy().into_owned(), exists: false });
    }

    /// Saves with a 5 MB limit as run `run-1`, backups in a per-process temp folder.
    fn save(p: &str, c: &str, overwrite: bool) -> Result<SaveResult, String> {
        save_to(&tmp_backups(), p, c, overwrite, 5 * MB as u64, "run-1")
    }
    fn tmp_backups() -> PathBuf {
        std::env::temp_dir().join(format!("jnana-launch-backups-{}", std::process::id()))
    }

    #[test]
    fn save_writes_and_only_overwrites_when_told() {
        let d = tmp("save-write");
        let p = at(&d, "hello.cpp");
        save(&p, "int main() {}", false).unwrap();
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "int main() {}");
        assert_eq!(resolve_save_path(p.clone()).unwrap().exists, true);
        assert_eq!(save(&p, "again", false), Err("That file already exists.".into()));
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "int main() {}");
        save(&p, "again", true).unwrap();
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "again");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&p).unwrap().permissions().mode() & 0o111, 0);
        }
    }

    #[test]
    fn save_enforces_and_clamps_max_bytes() {
        let d = tmp("save-size");
        let b = tmp("save-size-backups");
        let p = at(&d, "big.txt");
        let two = 2 * MB as u64;
        assert_eq!(save_to(&b, &p, &"x".repeat(2 * MB + 1), false, two, "r"), Err("That file is too large to save (2 MB limit).".into()));
        assert!(!Path::new(&p).exists());
        save_to(&b, &p, &"x".repeat(2 * MB), false, two, "r").unwrap();
        // below 1 MB clamps up to 1 MB; above 50 MB clamps down to 50 MB
        let q = at(&d, "small.txt");
        save_to(&b, &q, &"x".repeat(MB), false, 0, "r").unwrap();
        assert_eq!(save_to(&b, &q, &"x".repeat(MB + 1), true, 0, "r"), Err("That file is too large to save (1 MB limit).".into()));
        assert_eq!(save_to(&b, &q, &"x".repeat(50 * MB + 1), true, u64::MAX, "r"), Err("That file is too large to save (50 MB limit).".into()));
    }

    #[test]
    fn save_returns_the_hash_and_backs_up_a_replaced_file() {
        let d = tmp("save-backup");
        let b = tmp("save-backup-b");
        let p = at(&d, "a.cpp");
        let first = save_to(&b, &p, "v1", false, MB as u64, "run-9").unwrap();
        assert_eq!(first, SaveResult { hash: sha256_hex(b"v1"), backup: None });
        assert_eq!(first.hash, "3bfc269594ef649228e9a74bab00f042efc91d5acc6fbee31a382e80d42388fe");
        let second = save_to(&b, &p, "v2", true, MB as u64, "run-9").unwrap();
        assert_eq!(second.backup.as_deref(), Some("run-9-1"));
        assert_eq!(std::fs::read_to_string(b.join("run-9-1")).unwrap(), "v1");
        let third = save_to(&b, &p, "v3", true, MB as u64, "run-9").unwrap();
        assert_eq!(third.backup.as_deref(), Some("run-9-2"));
        assert_eq!(std::fs::read_to_string(b.join("run-9-2")).unwrap(), "v2");
        // a run id that could escape the backups folder is refused
        let long = "x".repeat(65);
        for id in ["", "../x", "a/b", r"a\b", "a.b", long.as_str()] {
            assert!(save_to(&b, &p, "v4", true, MB as u64, id).is_err(), "{id}");
        }
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "v3");
    }

    #[test]
    fn undo_deletes_a_created_file() {
        let d = tmp("undo-new");
        let b = tmp("undo-new-b");
        let p = at(&d, "a.cpp");
        let r = save_to(&b, &p, "made", false, MB as u64, "r1").unwrap();
        undo_in(&b, &p, &r.hash, None).unwrap();
        assert!(!Path::new(&p).exists());
    }

    #[test]
    fn undo_restores_a_replaced_file_and_removes_the_backup() {
        let d = tmp("undo-old");
        let b = tmp("undo-old-b");
        let p = at(&d, "a.cpp");
        std::fs::write(&p, "mine").unwrap();
        let r = save_to(&b, &p, "agent's", true, MB as u64, "r1").unwrap();
        let name = r.backup.clone().unwrap();
        undo_in(&b, &p, &r.hash, Some(name.clone())).unwrap();
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "mine");
        assert!(!b.join(name).exists());
    }

    #[test]
    fn undo_refuses_when_the_file_changed() {
        let d = tmp("undo-changed");
        let b = tmp("undo-changed-b");
        let p = at(&d, "a.cpp");
        let r = save_to(&b, &p, "made", false, MB as u64, "r1").unwrap();
        std::fs::write(&p, "edited by me").unwrap();
        assert_eq!(undo_in(&b, &p, &r.hash, None), Err("That file changed since the agent saved it \u{2014} Jnana won't undo it.".into()));
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "edited by me");
    }

    #[test]
    fn undo_refuses_a_backup_name_that_is_a_path() {
        let d = tmp("undo-bad");
        let b = tmp("undo-bad-b");
        let p = at(&d, "a.cpp");
        std::fs::write(&p, "mine").unwrap();
        let r = save_to(&b, &p, "agent's", true, MB as u64, "r1").unwrap();
        for bad in ["../r1-1", "x/r1-1", r"x\r1-1", "..", "r1-1.", ""] {
            assert!(undo_in(&b, &p, &r.hash, Some(bad.into())).is_err(), "{bad}");
        }
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "agent's");
        assert!(undo_in(&b, &p, &r.hash, Some("r1-404".into())).is_err(), "a missing backup");
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "agent's");
    }

    #[test]
    fn delete_backups_removes_only_that_runs() {
        let b = tmp("del-backups");
        for n in ["abc-1", "abc-2", "abc-def-1", "abcd-1", "other-1"] {
            std::fs::write(b.join(n), "x").unwrap();
        }
        delete_backups_in(&b, "abc").unwrap();
        let mut left: Vec<String> = std::fs::read_dir(&b).unwrap().flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        left.sort();
        assert_eq!(left, ["abc-def-1", "abcd-1", "other-1"]);
        assert!(delete_backups_in(&b, "../x").is_err());
        assert!(delete_backups_in(&tmp("del-none").join("missing"), "abc").is_ok(), "no folder yet is fine");
    }

    #[test]
    fn prune_removes_old_backups_only() {
        let b = tmp("prune");
        std::fs::write(b.join("r-1"), "x").unwrap();
        prune_backups_in(&b, std::time::Duration::from_secs(3600));
        assert!(b.join("r-1").exists());
        prune_backups_in(&b, std::time::Duration::ZERO);
        assert!(!b.join("r-1").exists());
    }

    #[test]
    fn save_refuses_writing_through_a_link() {
        let d = tmp("save-link");
        std::fs::create_dir_all(d.join("notes")).unwrap();
        let real = d.join("secret.txt");
        touch(&real);
        let link = d.join("notes").join("s.txt");
        #[cfg(unix)]
        let made = std::os::unix::fs::symlink(&real, &link).is_ok();
        #[cfg(windows)]
        let made = std::os::windows::fs::symlink_file(&real, &link).is_ok(); // needs Developer Mode
        if !made {
            return;
        }
        let msg = "That file is a link; Jnana won't save through it.";
        assert_eq!(resolve_save_path(link.to_string_lossy().into_owned()), Err(msg.into()));
        assert_eq!(save(&link.to_string_lossy(), "y", true), Err(msg.into()));
        assert_eq!(std::fs::read_to_string(&real).unwrap(), "x");
    }

    #[cfg(unix)]
    #[test]
    fn save_refuses_an_executable_file() {
        use std::os::unix::fs::PermissionsExt;
        let d = tmp("save-exec");
        let p = d.join("run");
        touch(&p);
        std::fs::set_permissions(&p, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(resolve_save_path(p.to_string_lossy().into_owned()), Err(NO_SAVE.into()));
    }

    #[cfg(windows)]
    #[test]
    fn launch_interpreter_only_without_an_argument() {
        let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
        let ps = format!(r"{root}\System32\WindowsPowerShell\v1.0\powershell.exe");
        let d = tmp("interp");
        let note = touch(&d.join("notes.md"));
        assert!(check_launch(&ps, Some(&note)).is_err());
        assert!(check_launch(&ps, None).is_ok());
        let np = format!(r"{root}\System32\notepad.exe");
        if Path::new(&np).exists() {
            let (_, arg) = check_launch(&np, Some(&note)).unwrap();
            assert!(arg.is_some());
            assert_eq!(check_launch(&np, Some(&touch(&d.join("x.ps1")))).unwrap_err(), NO);
        }
        // not an .exe, or missing
        assert!(check_launch(&note, None).is_err());
        assert!(check_launch(&d.join("gone.exe").to_string_lossy(), None).is_err());
    }

    #[test]
    fn save_and_undo_refuse_the_data_folder() {
        let f = crate::db::DataDirFixture::new();
        let mut paths = f.inside();
        paths.push(f.link().join("agent_tools.json").to_string_lossy().into_owned());
        for path in paths {
            assert_eq!(check_save_in(&f.1, &path), Err(crate::db::DATA_FOLDER.into()), "{path}");
        }
        assert!(check_save_in(&f.1, &at(&f.2, "a.txt")).is_ok());
    }
}
