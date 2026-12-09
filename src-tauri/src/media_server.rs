// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

//! Loopback HTTP server for video and audio — **Linux only**.
//!
//! WebKitGTK hands `<video>`/`<audio>` to GStreamer, which can't play from a
//! custom scheme: every `jnana-asset://` video fails with
//! MEDIA_ERR_SRC_NOT_SUPPORTED, while the same file over HTTP with byte ranges
//! plays. (A `blob:` URL was unreliable when measured, and holds the whole file
//! in memory.)
//!
//! Any local process, and any website in the user's browser, can reach a loopback
//! port, so a request must carry the per-launch random token that starts its path.
//! There are no CORS headers: media elements don't need them, and scripts on other
//! origins can't read a response. Never log the base URL.

use std::fs::File;
use std::io::{self, BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::net::{Ipv4Addr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::thread;
use std::time::Duration;

/// Turns a requested filename into a path, rejecting anything outside the assets dir.
type Resolve = fn(&str) -> Result<PathBuf, String>;

/// Cap on request line + headers.
const MAX_HEAD: u64 = 16 * 1024;

/// Start the server; returns its base URL, `http://127.0.0.1:<port>/<token>/`.
pub fn start(resolve: Resolve) -> io::Result<String> {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
    let port = listener.local_addr()?.port();
    let prefix = format!("/{}/", uuid::Uuid::new_v4().simple());
    let base = format!("http://127.0.0.1:{port}{prefix}");
    thread::Builder::new().name("media-server".into()).spawn(move || {
        for stream in listener.incoming() {
            let Ok(stream) = stream else {
                // Out of file descriptors, most likely: don't spin.
                thread::sleep(Duration::from_millis(50));
                continue;
            };
            let prefix = prefix.clone();
            // ponytail: a thread per connection; a pool if notes ever hold hundreds
            // of players at once. An error here is the player hanging up (a seek).
            let _ = thread::Builder::new()
                .name("media-conn".into())
                .spawn(move || serve(stream, &prefix, resolve));
        }
    })?;
    Ok(base)
}

/// Tells the page where the server is (read by `mediaUrl` in core/notes.ts).
/// `js_init_script` runs in the main frame only, so an embedded site never sees it.
pub fn plugin(base: &str) -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri::plugin::Builder::new("media-server")
        .js_init_script(format!("window.__JNANA_MEDIA_BASE__ = {base:?};"))
        .build()
}

fn serve(stream: TcpStream, prefix: &str, resolve: Resolve) -> io::Result<()> {
    // Reads only. A write blocks for as long as a paused player's buffer is full,
    // so a write timeout would cut off a paused video.
    stream.set_read_timeout(Some(Duration::from_secs(10)))?;
    let mut out = &stream;
    let mut head = BufReader::new((&stream).take(MAX_HEAD));

    let mut line = String::new();
    head.read_line(&mut line)?;
    let mut parts = line.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let target = parts.next().unwrap_or("").to_string();

    let mut range = None;
    loop {
        line.clear();
        if head.read_line(&mut line)? == 0 {
            return Ok(()); // hung up, or headers over MAX_HEAD
        }
        if line.trim().is_empty() {
            break;
        }
        if let Some((name, value)) = line.split_once(':') {
            if name.eq_ignore_ascii_case("range") {
                range = Some(value.trim().to_string());
            }
        }
    }

    // Token first: without it, every request looks the same.
    let Some(name) = target.strip_prefix(prefix) else {
        return status(out, "404 Not Found", "");
    };
    if method != "GET" && method != "HEAD" {
        return status(out, "405 Method Not Allowed", "Allow: GET, HEAD\r\n");
    }
    let Some(path) = resolve(name).ok().filter(|p| p.is_file()) else {
        return status(out, "404 Not Found", "");
    };
    let mut file = File::open(&path)?;
    let size = file.metadata()?.len();
    let mime = crate::mime_from_ext(path.extension().and_then(|e| e.to_str()).unwrap_or(""));

    let (code, start, len, content_range) = match parse_range(range.as_deref(), size) {
        Ok(None) => ("200 OK", 0, size, String::new()),
        Ok(Some((start, end))) => (
            "206 Partial Content",
            start,
            end - start + 1,
            format!("Content-Range: bytes {start}-{end}/{size}\r\n"),
        ),
        Err(()) => {
            let extra = format!("Content-Range: bytes */{size}\r\n");
            return status(out, "416 Range Not Satisfiable", &extra);
        }
    };
    write!(
        out,
        "HTTP/1.1 {code}\r\nContent-Type: {mime}\r\nContent-Length: {len}\r\n{content_range}\
         Accept-Ranges: bytes\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"
    )?;
    if method == "GET" {
        file.seek(SeekFrom::Start(start))?;
        io::copy(&mut file.take(len), &mut out)?;
    }
    Ok(())
}

fn status(mut out: &TcpStream, code: &str, extra: &str) -> io::Result<()> {
    write!(out, "HTTP/1.1 {code}\r\nContent-Length: 0\r\n{extra}Connection: close\r\n\r\n")
}

/// Inclusive byte range to send. `Ok(None)` = the whole file (no header, or one we
/// don't understand, which HTTP says to ignore); `Err` = nothing in range (416).
fn parse_range(header: Option<&str>, size: u64) -> Result<Option<(u64, u64)>, ()> {
    let Some((first, last)) = header
        .and_then(|h| h.strip_prefix("bytes="))
        .and_then(|r| r.split_once('-'))
    else {
        return Ok(None);
    };
    let (first, last) = (first.trim(), last.trim());
    let (start, end) = match (first.parse::<u64>(), last.parse::<u64>()) {
        (Ok(s), Ok(e)) if s <= e => (s, e),
        (Ok(s), Err(_)) if last.is_empty() => (s, u64::MAX),
        // `-N`: the last N bytes.
        (Err(_), Ok(0)) if first.is_empty() => return Err(()),
        (Err(_), Ok(n)) if first.is_empty() => (size.saturating_sub(n), u64::MAX),
        _ => return Ok(None),
    };
    if start >= size {
        return Err(());
    }
    Ok(Some((start, end.min(size - 1))))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ranges() {
        assert_eq!(parse_range(None, 10), Ok(None));
        assert_eq!(parse_range(Some("bytes=2-5"), 10), Ok(Some((2, 5))));
        assert_eq!(parse_range(Some("bytes=2-"), 10), Ok(Some((2, 9))));
        assert_eq!(parse_range(Some("bytes=2-99"), 10), Ok(Some((2, 9))));
        assert_eq!(parse_range(Some("bytes=-3"), 10), Ok(Some((7, 9))));
        assert_eq!(parse_range(Some("bytes=-99"), 10), Ok(Some((0, 9))));
        assert_eq!(parse_range(Some("bytes=10-"), 10), Err(()));
        assert_eq!(parse_range(Some("bytes=-0"), 10), Err(()));
        assert_eq!(parse_range(Some("bytes=0-"), 0), Err(()));
        for ignored in ["bytes=5-2", "bytes=a-b", "bytes=0-1,4-5", "items=0-1", "bytes=-"] {
            assert_eq!(parse_range(Some(ignored), 10), Ok(None), "{ignored}");
        }
    }

    fn fixture() -> PathBuf {
        std::env::temp_dir().join(format!("jnana-media-test-{}.mp4", std::process::id()))
    }

    fn resolve(name: &str) -> Result<PathBuf, String> {
        if name == "clip.mp4" {
            Ok(fixture())
        } else {
            Err("no".into())
        }
    }

    /// (head, body) of one request.
    fn request(base: &str, method: &str, path: &str, headers: &str) -> (String, String) {
        let host = base.trim_start_matches("http://").split('/').next().unwrap();
        let mut s = TcpStream::connect(host).unwrap();
        write!(s, "{method} {path} HTTP/1.1\r\nHost: {host}\r\n{headers}\r\n").unwrap();
        let mut text = String::new();
        s.read_to_string(&mut text).unwrap();
        let (head, body) = text.split_once("\r\n\r\n").unwrap();
        (head.to_string(), body.to_string())
    }

    #[test]
    fn serves_assets_only_with_the_token() {
        std::fs::write(fixture(), "0123456789").unwrap();
        let base = start(resolve).unwrap();
        assert!(base.starts_with("http://127.0.0.1:"));
        let token = format!("/{}", base.splitn(4, '/').nth(3).unwrap());
        let clip = format!("{token}clip.mp4");

        let (head, body) = request(&base, "GET", &clip, "");
        assert!(head.starts_with("HTTP/1.1 200"), "{head}");
        assert!(head.contains("Content-Type: video/mp4"), "{head}");
        assert!(!head.to_lowercase().contains("access-control"), "{head}");
        assert_eq!(body, "0123456789");

        let (head, body) = request(&base, "GET", &clip, "range: bytes=2-5\r\n");
        assert!(head.starts_with("HTTP/1.1 206"), "{head}");
        assert!(head.contains("Content-Range: bytes 2-5/10"), "{head}");
        assert_eq!(body, "2345");

        let (head, body) = request(&base, "HEAD", &clip, "");
        assert!(head.contains("Content-Length: 10"), "{head}");
        assert_eq!(body, "");

        let (head, _) = request(&base, "GET", &clip, "Range: bytes=50-\r\n");
        assert!(head.starts_with("HTTP/1.1 416"), "{head}");
        let (head, _) = request(&base, "POST", &clip, "");
        assert!(head.starts_with("HTTP/1.1 405"), "{head}");

        let traversal = format!("{token}../jnana.db");
        for denied in ["/clip.mp4", "/wrong/clip.mp4", "/", traversal.as_str()] {
            let (head, _) = request(&base, "GET", denied, "");
            assert!(head.starts_with("HTTP/1.1 404"), "{denied}: {head}");
        }
        let _ = std::fs::remove_file(fixture());
    }
}
