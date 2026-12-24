// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

//! Form-made agent tools that run a program.

use crate::commands::launch;
use crate::commands::user_tools::{ProgramAction, ResolvedProgram, RunResult};
use std::ffi::OsStr;
use std::io::{Read, Write};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::async_runtime::Receiver;

/// Bytes kept of each output stream.
const LIMIT: usize = 64 * 1024;
/// How long the output may stay open after the program ended.
const DRAIN: Duration = Duration::from_secs(1);
const NOT_STARTED: &str = "The program couldn't be started.";

/// Blocking: call from `spawn_blocking`.
pub(crate) fn run_program(a: &ProgramAction, input: &str, stop: Receiver<()>) -> Result<RunResult, String> {
    run_in(a, input, stop, &crate::db::data_dir().join("tool-runs"))
}

/// `own` is the folder used when the tool names none. No shell, and nothing but the confirmed
/// options on the command line: `input` goes to standard input only.
fn run_in(
    a: &ProgramAction,
    input: &str,
    mut stop: Receiver<()>,
    own: &Path,
) -> Result<RunResult, String> {
    // A relative path would be looked for somewhere the user never saw.
    if !Path::new(&a.program).is_absolute() {
        return Err(NOT_STARTED.into());
    }
    // Windows starts `x.cmd.exe` when asked for `x.cmd`.
    if cfg!(windows) && !a.program.to_ascii_lowercase().ends_with(".exe") {
        let other = format!("{}.exe", a.program);
        if Path::new(&other).exists() {
            return Err(format!("Not run: {other} would be started instead of the program you allowed."));
        }
    }
    let folder = if a.folder.is_empty() {
        std::fs::create_dir_all(own).map_err(|_| "Jnana couldn't make the folder to run in.".to_string())?;
        own
    } else {
        Path::new(&a.folder)
    };
    let mut command = Command::new(&a.program);
    command
        .args(&a.args)
        // Python on a Windows pipe would otherwise read and write the ANSI code page, not UTF-8.
        .env("PYTHONUTF8", "1")
        .current_dir(folder)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, NO_WINDOW);
    #[cfg(unix)]
    std::os::unix::process::CommandExt::process_group(&mut command, 0);
    let mut child = command.spawn().map_err(|_| NOT_STARTED.to_string())?;

    // None of these threads is joined: a process the program started can keep a pipe open
    // for as long as it likes.
    if let Some(mut pipe) = child.stdin.take() {
        let input = input.to_owned();
        std::thread::spawn(move || {
            // An error means the program didn't want it all.
            let _ = pipe.write_all(input.as_bytes());
        });
    }
    let (done, finished) = mpsc::channel();
    let out = keep(child.stdout.take(), done.clone());
    let err = keep(child.stderr.take(), done);

    let limit = Duration::from_secs(a.timeout_sec.into());
    let start = Instant::now();
    let ended = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Ok(status),
            Ok(None) => {}
            Err(_) => {
                end(&mut child);
                return Err("The program couldn't be watched, so it was ended.".into());
            }
        }
        // A closed channel isn't a stop.
        if stop.try_recv().is_ok() {
            end(&mut child);
            break Err("Stopped.".to_string());
        }
        if start.elapsed() >= limit {
            end(&mut child);
            let unit = if a.timeout_sec == 1 { "second" } else { "seconds" };
            break Err(format!("Stopped after {} {unit}.", a.timeout_sec));
        }
        std::thread::sleep(Duration::from_millis(50));
    };

    let deadline = Instant::now() + DRAIN;
    for _ in 0..2 {
        if finished.recv_timeout(deadline.saturating_duration_since(Instant::now())).is_err() {
            break;
        }
    }
    let (ok, status) = match ended {
        Ok(s) => (
            s.success(),
            s.code().map_or_else(|| "The program was ended before it finished.".into(), |c| format!("Exit code {c}")),
        ),
        Err(why) => (false, why),
    };
    let (mut text, mut cut) = kept(&out);
    if !ok {
        let (errors, errors_cut) = kept(&err);
        if !errors.is_empty() {
            if !text.is_empty() && !text.ends_with('\n') {
                text.push('\n');
            }
            text.push_str("Error output:\n");
            text.push_str(&errors);
            cut |= errors_cut;
        }
    }
    Ok(RunResult { ok, status, text, cut })
}

#[cfg(windows)]
const NO_WINDOW: u32 = 0x0800_0000; // CREATE_NO_WINDOW

/// Ends the program and what it started. Only called before the child is reaped, so its id
/// can't have been given to another process.
fn end(child: &mut Child) {
    // ponytail: taskkill and the process group miss a process whose parent already exited
    // (Windows) or that left the group (Unix); a job object or cgroup would catch those.
    #[cfg(windows)]
    {
        let root = std::env::var_os("SystemRoot").unwrap_or_else(|| r"C:\Windows".into());
        let mut kill = Command::new(Path::new(&root).join(r"System32\taskkill.exe"));
        kill.args(["/T", "/F", "/PID", &child.id().to_string()]);
        std::os::windows::process::CommandExt::creation_flags(&mut kill, NO_WINDOW);
        let _ = kill.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status();
    }
    #[cfg(unix)]
    {
        let _ = Command::new("/bin/kill").args(["-KILL", "--", &format!("-{}", child.id())]).status();
    }
    let _ = child.kill();
    let _ = child.wait();
}

/// The first bytes of a stream, and whether there were more.
type Kept = Arc<Mutex<(Vec<u8>, bool)>>;

/// Reads to the end on its own thread, so the program never waits for us. `done` hears when
/// the stream closes.
fn keep(pipe: Option<impl Read + Send + 'static>, done: mpsc::Sender<()>) -> Kept {
    let kept = Kept::default();
    let into = kept.clone();
    std::thread::spawn(move || {
        let Some(mut pipe) = pipe else { return };
        let mut buf = [0; 8192];
        loop {
            let n = match pipe.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => n,
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(_) => break,
            };
            let Ok(mut held) = into.lock() else { break };
            // A few spare bytes, so the cut below falls after a whole character.
            let take = n.min((LIMIT + 4).saturating_sub(held.0.len()));
            held.0.extend_from_slice(&buf[..take]);
            held.1 |= take < n;
        }
        let _ = done.send(());
    });
    kept
}

/// What was kept, as text of at most `LIMIT` bytes.
fn kept(stream: &Kept) -> (String, bool) {
    let Ok(held) = stream.lock() else { return (String::new(), true) };
    let mut text = String::from_utf8_lossy(&held.0).into_owned();
    let mut cut = held.1;
    if text.len() > LIMIT {
        let mut at = LIMIT;
        while !text.is_char_boundary(at) {
            at -= 1;
        }
        text.truncate(at);
        cut = true;
    }
    (text, cut)
}

/// What follows `Options:` wherever the user reads them. One numbered line each: an option
/// can't pass itself off as the lines around it.
pub(crate) fn option_lines(args: &[String]) -> String {
    if args.is_empty() {
        return "\n  none".into();
    }
    args.iter()
        .enumerate()
        .map(|(i, arg)| format!("\n  {}. {}", i + 1, if arg.is_empty() { "(empty)" } else { arg }))
        .collect()
}

pub(crate) fn preview_program(a: &ProgramAction, input: &str) -> String {
    let options = option_lines(&a.args);
    let folder = if a.folder.is_empty() { "Jnana's own folder" } else { &a.folder };
    format!("Program: {}\nOptions:{options}\nFolder: {folder}\n\nInput:\n{input}", a.program)
}

/// The program and options to fill in for a file the user picked.
pub(crate) fn resolve(path: &str) -> Result<ResolvedProgram, String> {
    resolve_with(path, &std::env::var_os("PATH").unwrap_or_default())
}

/// A file on this computer's own drives; `path` as given, not where its links lead.
fn local_file(path: &str) -> Result<(), String> {
    let real = launch::canonical(path)?;
    // A mapped drive or a link can resolve to a share or a device.
    if real.to_string_lossy().starts_with(r"\\") {
        return Err("Jnana only runs programs on this computer's drives.".into());
    }
    if !real.is_file() {
        return Err("The program must be a file.".into());
    }
    Ok(())
}

fn runs_itself(path: &str, ext: &str) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = ext;
        std::fs::metadata(path).is_ok_and(|m| m.permissions().mode() & 0o111 != 0)
    }
    #[cfg(not(unix))]
    {
        let _ = path;
        matches!(ext, "exe" | "bat" | "cmd")
    }
}

/// The interpreter on `search` (a `PATH`). Folders that aren't full paths are skipped, so
/// nothing is picked up from whatever folder Jnana happens to be in.
fn find(what: &str, names: &[&str], search: &OsStr) -> Result<String, String> {
    std::env::split_paths(search)
        .flat_map(|dir| names.iter().map(move |n| dir.join(n)))
        .filter(|p| p.is_absolute())
        .filter_map(|p| p.to_str().map(String::from))
        .find(|p| local_file(p).is_ok() && runs_itself(p, "exe"))
        .ok_or_else(|| {
            format!("Jnana couldn't find {what}. Choose {what} itself as the program and add your script as an option.")
        })
}

fn resolve_with(path: &str, search: &OsStr) -> Result<ResolvedProgram, String> {
    let path = path.trim();
    local_file(path)?;
    let ext = Path::new(path).extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    let python: &[&str] = if cfg!(windows) { &["python.exe"] } else { &["python3", "python"] };
    let node: &[&str] = if cfg!(windows) { &["node.exe"] } else { &["node"] };
    let script = |program: String| (program, vec![path.to_string()]);
    let (program, args) = match ext.as_str() {
        "py" => script(find("Python", python, search)?),
        "js" | "mjs" => script(find("Node", node, search)?),
        #[cfg(unix)]
        "sh" => script("/bin/sh".into()),
        // No execution-policy option: Jnana never loosens the user's.
        #[cfg(windows)]
        "ps1" => {
            let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
            let shell = format!(r"{root}\System32\WindowsPowerShell\v1.0\powershell.exe");
            (shell, vec!["-NoProfile".into(), "-File".into(), path.into()])
        }
        _ if runs_itself(path, &ext) => (path.to_string(), Vec::new()),
        _ => {
            return Err(if cfg!(windows) {
                "Choose a program (.exe, .bat or .cmd) or a script (.ps1, .py, .js or .mjs)."
            } else {
                "Choose a program (a file that can be run) or a script (.sh, .py, .js or .mjs)."
            }
            .into())
        }
    };
    Ok(ResolvedProgram { program, args })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::user_tools::InputMode;
    use std::path::PathBuf;
    use tauri::async_runtime::{channel, Sender};

    const CHILD: &str = "commands::user_tool_program::tests::child";

    struct Temp(PathBuf);
    impl Temp {
        fn new() -> Temp {
            let d = std::env::temp_dir().join(format!("jnana-program-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&d).unwrap();
            // The same spelling `canonical` gives, so paths compare equal.
            Temp(crate::commands::launch::canonical(&d.to_string_lossy()).unwrap())
        }
        fn file(&self, name: &str) -> String {
            let p = self.0.join(name);
            std::fs::write(&p, "").unwrap();
            p.to_string_lossy().into_owned()
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn child_args(mode: &str) -> Vec<String> {
        // `mode:…` is a second filter that matches no test; the child reads it from its arguments.
        [CHILD, &format!("mode:{mode}"), "--exact", "--ignored", "--nocapture", "--test-threads=1"]
            .map(String::from)
            .to_vec()
    }

    fn me() -> String {
        std::env::current_exe().unwrap().to_string_lossy().into_owned()
    }

    fn action(mode: &str, t: &Temp, timeout_sec: u32) -> ProgramAction {
        ProgramAction {
            program: me(),
            args: child_args(mode),
            folder: t.0.to_string_lossy().into_owned(),
            input: InputMode::Json,
            timeout_sec,
        }
    }

    fn say(s: &str) {
        let mut out = std::io::stdout();
        let _ = out.write_all(s.as_bytes());
        let _ = out.flush();
    }

    fn nap(secs: u64) {
        std::thread::sleep(Duration::from_secs(secs));
    }

    /// The same test binary as a child of the child, sharing its pipes. It ends by itself.
    fn grandchild() {
        std::process::Command::new(me()).args(child_args("grandchild")).spawn().unwrap();
        let start = Instant::now();
        while !Path::new("started").exists() && start.elapsed() < Duration::from_secs(5) {
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    /// Not a test: what the tests below run.
    #[test]
    #[ignore]
    fn child() {
        let Some(mode) = std::env::args().find_map(|a| a.strip_prefix("mode:").map(String::from)) else {
            return;
        };
        match mode.as_str() {
            "echo" => {
                let mut input = String::new();
                std::io::stdin().read_to_string(&mut input).unwrap();
                say(&format!("<<{input}>>\n"));
                say(&format!("ARGS {:?}\n", std::env::args_os().collect::<Vec<_>>()));
                say(&format!("ENV {:?}\n", std::env::vars_os().collect::<Vec<_>>()));
                say(&format!("CWD {}\n", std::env::current_dir().unwrap().display()));
            }
            "fail" => {
                say("made this");
                eprint!("went wrong");
                std::process::exit(3);
            }
            "flood" => {
                let block = "é".repeat(512 * 1024);
                for _ in 0..5 {
                    say(&block);
                    eprint!("{block}");
                }
            }
            "deaf" => say("done"),
            "sleep" => nap(8),
            "tree" => {
                grandchild();
                nap(8);
            }
            "leave" => {
                say("left");
                grandchild();
            }
            "grandchild" => {
                std::fs::write("started", "").unwrap();
                nap(4);
                std::fs::write("survived", "").unwrap();
            }
            _ => {}
        }
        std::process::exit(0);
    }

    fn run(a: &ProgramAction, input: &str) -> (RunResult, Duration) {
        let (_tx, rx) = channel(1);
        let start = Instant::now();
        let r = run_in(a, input, rx, Path::new("unused")).unwrap();
        (r, start.elapsed())
    }

    #[test]
    fn input_goes_on_standard_input_only() {
        let t = Temp::new();
        let input = format!("{{\"q\":\"SECRET-é \\\" & | %PATH% {}\"}}", "x".repeat(20_000));
        let (r, _) = run(&action("echo", &t, 30), &input);
        assert!(r.ok, "{}: {}", r.status, r.text);
        assert_eq!(r.status, "Exit code 0");
        assert!(!r.cut);
        let (before, after) = r.text.split_once(&format!("<<{input}>>")).expect("input arrived whole");
        assert!(!before.contains("SECRET") && !after.contains("SECRET"), "in an argument or variable");
        assert!(after.contains(&format!("CWD {}", t.0.display())), "{after}");
        assert!(after.contains(r#"("PYTHONUTF8", "1")"#), "{after}");
    }

    #[test]
    fn the_own_folder_is_made_when_missing() {
        let t = Temp::new();
        let own = t.0.join("tool-runs");
        let a = ProgramAction { folder: String::new(), ..action("echo", &t, 30) };
        let (_tx, rx) = channel(1);
        let r = run_in(&a, "", rx, &own).unwrap();
        assert!(r.text.contains(&format!("CWD {}", own.display())), "{}", r.text);
    }

    #[test]
    fn a_failure_shows_both_outputs() {
        let t = Temp::new();
        let (r, _) = run(&action("fail", &t, 30), "{}");
        assert!(!r.ok);
        assert_eq!(r.status, "Exit code 3");
        let (out, err) = r.text.split_once("Error output:\n").expect("error output");
        assert!(out.contains("made this") && err.contains("went wrong"), "{}", r.text);
    }

    #[test]
    fn a_flood_is_cut_and_finishes() {
        let t = Temp::new();
        let (r, _) = run(&action("flood", &t, 60), "");
        assert!(r.ok, "{}", r.status);
        assert!(r.cut);
        assert!(r.text.len() <= LIMIT);
        assert!(!r.text.contains('\u{FFFD}'), "cut in the middle of a character");
    }

    #[test]
    fn unread_input_never_blocks() {
        let t = Temp::new();
        let input = "x".repeat(1024 * 1024);
        let (r, _) = run(&action("deaf", &t, 30), &input);
        assert!(r.ok, "{}", r.status);
        let (r, took) = run(&action("sleep", &t, 1), &input);
        assert_eq!(r.status, "Stopped after 1 second.");
        assert!(took < Duration::from_secs(3), "{took:?}");
    }

    /// The grandchild writes `survived` 4 seconds after it started.
    fn grandchild_is_gone(t: &Temp) {
        assert!(t.0.join("started").exists(), "no grandchild");
        std::thread::sleep(Duration::from_millis(4500));
        assert!(!t.0.join("survived").exists(), "the grandchild lived on");
    }

    #[test]
    fn the_time_limit_ends_the_whole_tree() {
        let t = Temp::new();
        let (r, took) = run(&action("tree", &t, 1), "");
        assert!(!r.ok);
        assert_eq!(r.status, "Stopped after 1 second.");
        assert!(took < Duration::from_secs(3), "{took:?}");
        grandchild_is_gone(&t);
    }

    #[test]
    fn stop_ends_the_whole_tree() {
        let t = Temp::new();
        let (tx, rx): (Sender<()>, _) = channel(1);
        std::thread::spawn(move || {
            nap(1);
            let _ = tx.try_send(());
        });
        let start = Instant::now();
        let r = run_in(&action("tree", &t, 60), "", rx, Path::new("unused")).unwrap();
        assert!(start.elapsed() < Duration::from_secs(3), "{:?}", start.elapsed());
        assert!(!r.ok);
        assert_eq!(r.status, "Stopped.");
        grandchild_is_gone(&t);
    }

    #[test]
    fn a_closed_channel_is_not_a_stop() {
        let t = Temp::new();
        let (tx, rx) = channel(1);
        drop(tx);
        assert!(run_in(&action("echo", &t, 30), "", rx, Path::new("unused")).unwrap().ok);
    }

    #[test]
    fn a_grandchild_holding_the_output_does_not_hold_the_run() {
        let t = Temp::new();
        let start = Instant::now();
        let (r, took) = run(&action("leave", &t, 60), "");
        assert!(r.ok, "{}", r.status);
        assert!(r.text.contains("left"));
        assert!(!t.0.join("survived").exists(), "waited for the grandchild");
        assert!(took < Duration::from_secs(3), "{took:?}");
        // Left alone, it does write `survived` (so the tree tests can fail); then it ends and
        // its folder can be removed.
        while !t.0.join("survived").exists() {
            assert!(start.elapsed() < Duration::from_secs(10), "the grandchild never finished");
            std::thread::sleep(Duration::from_millis(50));
        }
        std::thread::sleep(Duration::from_millis(200));
    }

    #[test]
    fn a_program_that_cannot_start_says_so() {
        let t = Temp::new();
        let mut a = action("echo", &t, 30);
        a.program = t.file("empty.exe");
        let (_tx, rx) = channel(1);
        assert_eq!(run_in(&a, "", rx, &t.0).err().unwrap(), "The program couldn't be started.");
        a.program = " relative.exe".into();
        let (_tx, rx) = channel(1);
        assert!(run_in(&a, "", rx, &t.0).is_err());
    }

    /// Windows would start `x.cmd.exe` when asked for `x.cmd`.
    #[cfg(windows)]
    #[test]
    fn a_neighbour_with_exe_added_is_refused() {
        let t = Temp::new();
        let mut a = action("echo", &t, 30);
        a.program = t.file("a.cmd");
        t.file("a.cmd.exe");
        let (_tx, rx) = channel(1);
        assert!(run_in(&a, "", rx, &t.0).err().unwrap().contains("a.cmd.exe"));
    }

    #[test]
    fn preview_names_what_runs() {
        let mut a = ProgramAction {
            program: "C:\\p.exe".into(),
            args: vec!["-a".into(), "b c".into()],
            folder: "C:\\f".into(),
            input: InputMode::Json,
            timeout_sec: 1,
        };
        assert_eq!(preview_program(&a, "{\"q\":1}"), "Program: C:\\p.exe\nOptions:\n  1. -a\n  2. b c\nFolder: C:\\f\n\nInput:\n{\"q\":1}");
        a.args.clear();
        a.folder.clear();
        assert_eq!(preview_program(&a, "x"), "Program: C:\\p.exe\nOptions:\n  none\nFolder: Jnana's own folder\n\nInput:\nx");
    }

    fn resolved(path: &str, search: &Path) -> (String, Vec<String>) {
        let r = resolve_with(path, search.as_os_str()).unwrap_or_else(|e| panic!("{path}: {e}"));
        (r.program, r.args)
    }

    fn refused(path: &str, search: &Path) -> String {
        resolve_with(path, search.as_os_str()).err().unwrap_or_else(|| panic!("should refuse {path}"))
    }

    fn python_and_node(t: &Temp, bin: &Temp) {
        let python = bin.file(if cfg!(windows) { "python.exe" } else { "python3" });
        let node = bin.file(if cfg!(windows) { "node.exe" } else { "node" });
        #[cfg(unix)]
        for p in [&python, &node] {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(p, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        for (name, program) in [("a.py", &python), ("a.PY", &python), ("a.js", &node), ("a.mjs", &node)] {
            let script = t.file(name);
            assert_eq!(resolved(&script, &bin.0), (program.clone(), vec![script.clone()]));
        }
        let script = t.file("b.py");
        assert_eq!(
            refused(&script, &t.0),
            "Jnana couldn't find Python. Choose Python itself as the program and add your script as an option."
        );
        assert!(refused(&t.file("b.js"), &t.0).starts_with("Jnana couldn't find Node."));
    }

    #[cfg(windows)]
    #[test]
    fn resolve_picks_what_runs_the_file() {
        let (t, bin) = (Temp::new(), Temp::new());
        for name in ["a.exe", "a.bat", "a.CMD"] {
            let p = t.file(name);
            assert_eq!(resolved(&p, &bin.0), (p.clone(), vec![]));
        }
        let script = t.file("a.ps1");
        let (program, args) = resolved(&script, &bin.0);
        assert!(program.to_lowercase().ends_with(r"\system32\windowspowershell\v1.0\powershell.exe"), "{program}");
        assert_eq!(args, ["-NoProfile", "-File", &script]);
        python_and_node(&t, &bin);
        for name in ["a.txt", "a.sh", "a.lnk", "noext"] {
            refused(&t.file(name), &bin.0);
        }
    }

    #[cfg(unix)]
    #[test]
    fn resolve_picks_what_runs_the_file() {
        use std::os::unix::fs::PermissionsExt;
        let (t, bin) = (Temp::new(), Temp::new());
        let run = t.file("tool");
        refused(&run, &bin.0);
        std::fs::set_permissions(&run, std::fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(resolved(&run, &bin.0), (run.clone(), vec![]));
        let sh = t.file("a.sh");
        assert_eq!(resolved(&sh, &bin.0), ("/bin/sh".to_string(), vec![sh.clone()]));
        python_and_node(&t, &bin);
        refused(&t.file("a.txt"), &bin.0);
    }

    #[test]
    fn resolve_refuses_places_that_are_not_local_files() {
        let t = Temp::new();
        let dir = t.0.to_string_lossy().into_owned();
        let missing = t.0.join("no.exe").to_string_lossy().into_owned();
        for p in [r"\\server\share\a.exe", "//server/share/a.exe", r"\\.\COM1", r"\\?\C:\a.exe", "a.exe", "", &dir, &missing] {
            refused(p, &t.0);
        }
    }
}
