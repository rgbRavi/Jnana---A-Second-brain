// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

//! Form-made agent tools that call a web service. The saved tool says where a request goes;
//! the model's values only fill its blanks, percent-encoded or set inside parsed JSON. The key,
//! the address and reqwest's own error text (which embeds the address) never leave in an error
//! or a log.

use crate::commands::user_tools::{
    blanks, origin_of, AuthIn, Key, Method, RunResult, ToolField, Values, WebAction,
};
use crate::commands::web::ip_is_blocked;
use futures_util::future::{select, Either};
use reqwest::header::{HeaderMap, HeaderName, HeaderValue, CONTENT_TYPE, LOCATION};
use reqwest::{redirect, Url};
use serde_json::Value;
use std::time::{Duration, Instant};
use tauri::async_runtime::Receiver;

/// The whole call: lookup, redirects and reply.
const TIMEOUT: Duration = Duration::from_secs(30);
const MAX_REPLY: usize = 1024 * 1024;
const MAX_REDIRECTS: usize = 5;

const BAD_VALUE: &str = "That value can't be used in the address.";
const NO_KEY: &str = "Enter this tool's secret key again: none is saved for this address.";
const PRIVATE: &str = "This address is on this computer or a private network. Turn on \"This address is on my computer or network\" to allow it.";
const PLAIN_KEY: &str = "Jnana only sends a key over http:// to this computer. Use an https:// address.";
const ELSEWHERE: &str = "The service sent Jnana to another address. Update the tool's address if that's right.";
const NOT_TEXT: &str = "The service didn't reply with text.";

// ── Filling the blanks ──────────────────────────────────────────────────────

/// Replaces each blank, once: a value that looks like a blank stays as it is.
fn fill(template: &str, value: impl Fn(&str) -> String) -> String {
    let mut out = String::new();
    let mut rest = template;
    while let Some(open) = rest.find('{') {
        out.push_str(&rest[..open]);
        rest = &rest[open..];
        match rest.find('}') {
            // `blanks` decides what counts; other braces are literal text.
            Some(end) if blanks(&rest[..=end]) == [&rest[1..end]] => {
                out.push_str(&value(&rest[1..end]));
                rest = &rest[end + 1..];
            }
            _ => {
                out.push('{');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

fn value_text(values: &Values, name: &str) -> String {
    match values.get(name) {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Null) | None => String::new(),
        Some(v) => v.to_string(),
    }
}

/// Percent-encodes everything but `A-Z a-z 0-9 - . _ ~`, so nothing can act as `/ ? # & =`.
fn encode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

fn build_url(template: &str, values: &Values) -> Result<Url, String> {
    // The URL parser drops these at the ends, which would change what the last step is.
    let template = template.trim_matches(|c: char| c <= ' ');
    let filled = |s: &str| fill(s, |name| encode(&value_text(values, name)));
    // A dot is not encoded, and `.`, `..` and `%2e` all move about in a path.
    let path = template.split(['?', '#']).next().unwrap_or("");
    for step in path.split(['/', '\\']).filter(|step| !blanks(step).is_empty()) {
        if matches!(filled(step).to_ascii_lowercase().replace("%2e", ".").as_str(), "." | "..") {
            return Err(BAD_VALUE.into());
        }
    }
    let url = Url::parse(&filled(template)).map_err(|_| BAD_VALUE.to_string())?;
    if url.origin().ascii_serialization() != origin_of(template)? {
        return Err(BAD_VALUE.into());
    }
    Ok(url)
}

/// The template is JSON first; only then are its strings filled, never its keys.
fn build_body(template: &str, values: &Values) -> Result<String, String> {
    fn walk(v: &mut Value, values: &Values) {
        match v {
            Value::String(s) => {
                // A string that is only a blank takes the value's own type, so numbers stay numbers.
                let alone = match blanks(s).as_slice() {
                    [name] if s.len() == name.len() + 2 => Some(name.to_string()),
                    _ => None,
                };
                match alone {
                    Some(name) => *v = values.get(&name).cloned().unwrap_or_else(|| Value::String(String::new())),
                    None => *s = fill(s, |name| value_text(values, name)),
                }
            }
            Value::Array(a) => a.iter_mut().for_each(|v| walk(v, values)),
            Value::Object(o) => o.values_mut().for_each(|v| walk(v, values)),
            _ => {}
        }
    }
    let mut json: Value = serde_json::from_str(template).map_err(|_| "The body must be JSON.".to_string())?;
    walk(&mut json, values);
    Ok(json.to_string())
}

/// What both the preview and the run send, so they can't differ.
fn request(a: &WebAction, values: &Values) -> Result<(Url, Option<String>), String> {
    let url = build_url(&a.url, values)?;
    let body = if a.body.is_empty() { None } else { Some(build_body(&a.body, values)?) };
    Ok((url, body))
}

fn method_name(m: Method) -> &'static str {
    match m {
        Method::Get => "GET",
        Method::Post => "POST",
        Method::Put => "PUT",
        Method::Patch => "PATCH",
        Method::Delete => "DELETE",
    }
}

pub(crate) fn preview_web(a: &WebAction, _fields: &[ToolField], values: &Values) -> Result<String, String> {
    let (url, body) = request(a, values)?;
    let mut out = format!("{} {url}", method_name(a.method));
    // A typed header with the key's name is replaced by the key when sent.
    let replaced = |name: &str| {
        a.auth.as_ref().is_some_and(|k| k.place == AuthIn::Header && k.name.eq_ignore_ascii_case(name))
    };
    for h in a.headers.iter().filter(|h| !replaced(&h.name)) {
        out.push_str(&format!("\n{}: {}", h.name, h.value));
    }
    if let Some(auth) = &a.auth {
        out.push_str(&format!("\nSecret key: sent as {}", auth.name));
    }
    if let Some(body) = body {
        out.push_str(&format!("\n\n{body}"));
    }
    Ok(out)
}

// ── The reply ───────────────────────────────────────────────────────────────

/// How many bytes at the start of `s` spell the key byte `k`: as it is, percent- or form-encoded,
/// or escaped as JSON would.
fn spelled(s: &[u8], k: u8) -> Option<usize> {
    let hex = |digits: Option<&[u8]>| u32::from_str_radix(std::str::from_utf8(digits?).ok()?, 16).ok();
    match *s.first()? {
        b'%' if hex(s.get(1..3)) == Some(k.into()) => Some(3),
        b'\\' if s.get(1) == Some(&b'u') && hex(s.get(2..6)) == Some(k.into()) => Some(6),
        b'\\' if s.get(1) == Some(&k) => Some(2),
        b'+' if k == b' ' => Some(1),
        b => (b == k).then_some(1),
    }
}

/// The first `limit` bytes of `reply`, with the key replaced. A key that starts before the limit
/// is replaced whole, so cutting can't leave half of it.
fn redact(reply: &[u8], key: &[u8], limit: usize) -> Vec<u8> {
    let found = |at: usize| {
        if key.is_empty() {
            return None;
        }
        if reply[at..].starts_with(key) {
            return Some(at + key.len());
        }
        key.iter().try_fold(at, |p, &k| Some(p + spelled(&reply[p..], k)?))
    };
    let mut out = Vec::new();
    let mut at = 0;
    while at < reply.len().min(limit) {
        match found(at) {
            Some(end) => {
                out.extend_from_slice(b"[key]");
                at = end;
            }
            None => {
                out.push(reply[at]);
                at += 1;
            }
        }
    }
    out
}

fn text_type(essence: &str) -> bool {
    essence.starts_with("text/")
        || ["application/json", "application/xml"].contains(&essence)
        || essence.ends_with("+json")
        || essence.ends_with("+xml")
}

// ── Sending ─────────────────────────────────────────────────────────────────

/// A fixed message. reqwest's own text embeds the address, key parameter included.
fn send_err(e: reqwest::Error) -> String {
    if e.is_timeout() {
        "The service took too long to reply."
    } else if e.is_redirect() {
        "The service redirected too many times."
    } else {
        "Couldn't reach the service."
    }
    .to_string()
}

async fn send(a: &WebAction, values: &Values, key: Option<&Key>) -> Result<RunResult, String> {
    let started = Instant::now();
    let (mut url, body) = request(a, values)?;
    let key = match &a.auth {
        None => None,
        Some(auth) => {
            let origin = origin_of(&a.url)?;
            let key = key.filter(|k| k.origin == origin && !k.key.is_empty()).ok_or(NO_KEY)?;
            Some((auth, key.key.as_str()))
        }
    };

    // Looked up once; the checked addresses are the only ones connected to.
    let target = url.clone();
    let addrs = tauri::async_runtime::spawn_blocking(move || target.socket_addrs(|| None))
        .await
        .ok()
        .and_then(Result::ok)
        .filter(|addrs| !addrs.is_empty())
        .ok_or("Couldn't find that site.")?;
    let private = addrs.iter().any(|s| ip_is_blocked(&s.ip()));
    if private && !a.local {
        return Err(PRIVATE.into());
    }
    let this_computer = addrs.iter().all(|s| s.ip().to_canonical().is_loopback());
    if key.is_some() && url.scheme() == "http" && !this_computer {
        return Err(PLAIN_KEY.into());
    }

    let mut headers = HeaderMap::new();
    for h in &a.headers {
        let bad = || "A header has a character that can't be sent.".to_string();
        headers.append(
            HeaderName::from_bytes(h.name.as_bytes()).map_err(|_| bad())?,
            HeaderValue::from_str(&h.value).map_err(|_| bad())?,
        );
    }
    if body.is_some() && !headers.contains_key(CONTENT_TYPE) {
        headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
    }
    if let Some((auth, secret)) = key {
        if auth.place == AuthIn::Header {
            let bad = || "The key or its name has a character that can't be sent.".to_string();
            let mut value = HeaderValue::from_str(&format!("{}{secret}", auth.prefix)).map_err(|_| bad())?;
            value.set_sensitive(true);
            headers.insert(HeaderName::from_bytes(auth.name.as_bytes()).map_err(|_| bad())?, value);
        } else {
            let pair = format!("{}={}", encode(&auth.name), encode(&format!("{}{secret}", auth.prefix)));
            let query = match url.query() {
                Some(q) if !q.is_empty() => format!("{q}&{pair}"),
                _ => pair,
            };
            url.set_query(Some(&query));
        }
    }

    let mut client = reqwest::Client::builder()
        .user_agent("Jnana")
        .timeout(TIMEOUT.saturating_sub(started.elapsed()))
        // A Referer would repeat a key that is in the address.
        .referer(false)
        .redirect(redirect::Policy::custom(|attempt| {
            if attempt.previous().first().is_some_and(|first| first.origin() != attempt.url().origin()) {
                attempt.stop()
            } else if attempt.previous().len() > MAX_REDIRECTS {
                attempt.error("too many redirects")
            } else {
                attempt.follow()
            }
        }))
        .resolve_to_addrs(url.host_str().unwrap_or_default(), &addrs);
    // A proxy can't reach this computer or its network.
    if private {
        client = client.no_proxy();
    }
    let method = reqwest::Method::from_bytes(method_name(a.method).as_bytes()).map_err(|_| "Unknown method.")?;
    let mut req = client.build().map_err(send_err)?.request(method, url).headers(headers);
    if let Some(body) = body {
        req = req.body(body);
    }
    let mut resp = req.send().await.map_err(send_err)?;

    let code = resp.status().as_u16();
    let status = format!("HTTP {code}");
    let refused = |status: String, text: &str| RunResult { ok: false, status, text: text.into(), cut: false };
    // Same-origin redirects were followed, so one still here points somewhere else.
    if matches!(code, 301 | 302 | 303 | 307 | 308) && resp.headers().contains_key(LOCATION) {
        return Ok(refused(status, ELSEWHERE));
    }
    let essence = resp
        .headers()
        .get(CONTENT_TYPE)
        .map(|v| String::from_utf8_lossy(v.as_bytes()).split(';').next().unwrap_or("").trim().to_ascii_lowercase())
        .unwrap_or_default();
    if !essence.is_empty() && !text_type(&essence) {
        return Ok(refused(status, NOT_TEXT));
    }

    let secret = key.map_or(&b""[..], |(_, s)| s.as_bytes());
    // Read past the limit far enough to see the whole of a key that straddles it.
    let enough = MAX_REPLY + 6 * secret.len();
    let mut bytes = Vec::new();
    while bytes.len() <= enough {
        match resp.chunk().await.map_err(send_err)? {
            Some(chunk) => bytes.extend_from_slice(&chunk),
            None => break,
        }
    }
    let cut = bytes.len() > MAX_REPLY;
    let mut reply = redact(&bytes, secret, MAX_REPLY);
    if cut {
        // `error_len() == None` means the end is a character that was cut in two.
        if let Err(e) = std::str::from_utf8(&reply) {
            if e.error_len().is_none() {
                reply.truncate(e.valid_up_to());
            }
        }
    }
    if essence.is_empty() && std::str::from_utf8(&reply).is_err() {
        return Ok(refused(status, NOT_TEXT));
    }
    Ok(RunResult {
        ok: resp.status().is_success(),
        status,
        text: String::from_utf8_lossy(&reply).into_owned(),
        cut,
    })
}

/// `key` comes with the origin it was entered for, and goes nowhere else.
pub(crate) async fn run_web(
    action: &WebAction,
    _fields: &[ToolField],
    values: &Values,
    key: Option<&Key>,
    mut stop: Receiver<()>,
) -> Result<RunResult, String> {
    match select(Box::pin(send(action, values, key)), Box::pin(stop.recv())).await {
        Either::Left((result, _)) => result,
        Either::Right(_) => Err("Stopped.".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::commands::user_tools::{origin_of, read_values, Auth, AuthIn, FieldType, Header, Method};
    use serde_json::json;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::mpsc;
    use std::time::{Duration, Instant};

    fn vals(v: serde_json::Value) -> Values {
        v.as_object().unwrap().clone()
    }

    #[test]
    fn values_stay_inside_one_step_and_one_parameter() {
        let u = build_url(
            "https://a.com/s/{q}?t={t}",
            &vals(json!({"q": "a b/c&d", "t": "x&admin=1#y"})),
        )
        .unwrap();
        assert_eq!(u.as_str(), "https://a.com/s/a%20b%2Fc%26d?t=x%26admin%3D1%23y");
        assert_eq!(u.path_segments().unwrap().count(), 2);
        assert_eq!(u.query_pairs().count(), 1);
        assert_eq!(u.fragment(), None);
    }

    #[test]
    fn hostile_values_never_change_the_shape_of_the_address() {
        let template = "https://a.com/v1/{q}/x?t={q}";
        for q in ["\\..\\..", "../..", "%2e%2e", "a\r\nHost: b.com", "\t", "@b.com", "//b.com", "?#", " ", "{t}", "\u{202E}"] {
            let u = build_url(template, &vals(json!({ "q": q, "t": "no" }))).unwrap();
            assert_eq!(u.origin().ascii_serialization(), "https://a.com", "{q:?}");
            assert_eq!(u.path_segments().unwrap().count(), 3, "{q:?}");
            assert_eq!(u.query_pairs().count(), 1, "{q:?}");
            assert_eq!(u.query_pairs().next().unwrap().1, q, "{q:?}");
            assert_eq!(u.fragment(), None, "{q:?}");
        }
    }

    #[test]
    fn values_cannot_make_dot_steps() {
        let refused = "That value can't be used in the address.";
        for (template, v) in [
            ("https://a.com/s/{q}", json!({"q": ".."})),
            ("https://a.com/s/{q}", json!({"q": "."})),
            ("https://a.com/s/{q}/x", json!({"q": ".."})),
            ("https://a.com/s/{a}{b}", json!({"a": ".", "b": "."})),
            ("https://a.com/s/.{a}", json!({"a": "."})),
            ("https://a.com/s/{a}.", json!({})),
            ("https://a.com/s/%2E{a}", json!({"a": "."})),
            ("https://a.com/s/%2{a}", json!({"a": "e"})),
            ("https://a.com/s\\{q}", json!({"q": ".."})),
            // The parser drops trailing spaces, so they can't hide a dot step.
            ("https://a.com/s/{q} ", json!({"q": ".."})),
        ] {
            let got = build_url(template, &vals(v.clone()));
            assert_eq!(got.err().as_deref(), Some(refused), "{template} {v}");
        }
        // Dots that aren't a whole step are ordinary text, and the query has no steps.
        build_url("https://a.com/s/{q}?t={t}", &vals(json!({"q": "...", "t": ".."}))).unwrap();
    }

    #[test]
    fn encoding_missing_values_and_literal_braces() {
        let u = build_url("https://a.com/{q}/b?t={t}&l={Not}", &vals(json!({"q": "é€"}))).unwrap();
        assert_eq!(u.path(), "/%C3%A9%E2%82%AC/b");
        assert_eq!(u.query(), Some("t=&l={Not}"));
        assert_eq!(build_url("https://a.com/a/{q}/b", &vals(json!({}))).unwrap().path(), "/a//b");
        assert_eq!(build_url("http://a.com:81/{n}", &vals(json!({"n": 3}))).unwrap().as_str(), "http://a.com:81/3");
        assert_eq!(origin_of("http://a.com:81/{n}").unwrap(), "http://a.com:81");
        let field = ToolField { name: "q".into(), description: String::new(), kind: FieldType::Text, required: true };
        assert_eq!(read_values(&[field], &Values::new()).unwrap_err(), "q is required.");
    }

    #[test]
    fn body_is_filled_after_parsing() {
        let body = build_body(
            r#"{"q":"{q}","n":"{n}","m":"n is {n}"}"#,
            &vals(json!({"q": "\",\"x\":1", "n": 3})),
        )
        .unwrap();
        let got: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(got, json!({"q": "\",\"x\":1", "n": 3, "m": "n is 3"}));
        // Keys are left alone, a value holding a blank isn't filled again, missing is empty.
        let body = build_body(r#"{"{q}":["{q}{gone}","{gone}","{{q}"]}"#, &vals(json!({"q": "{n}", "n": 1}))).unwrap();
        let got: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(got, json!({"{q}": ["{n}", "", "{{n}"]}));
    }

    // ── Against a local listener ────────────────────────────────────────────

    /// Answers one connection per reply and hands back what arrived.
    fn serve(replies: Vec<Vec<u8>>) -> (u16, mpsc::Receiver<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            for reply in replies {
                let Ok((mut s, _)) = listener.accept() else { return };
                let mut got = Vec::new();
                let mut buf = [0u8; 4096];
                loop {
                    let n = s.read(&mut buf).unwrap_or(0);
                    got.extend_from_slice(&buf[..n]);
                    let text = String::from_utf8_lossy(&got).into_owned();
                    let done = text.split_once("\r\n\r\n").is_some_and(|(head, body)| {
                        let len = head
                            .lines()
                            .find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(str::to_string))
                            .map_or(0, |v| v.trim().parse().unwrap_or(0));
                        body.len() >= len
                    });
                    if n == 0 || done {
                        break;
                    }
                }
                let _ = tx.send(String::from_utf8_lossy(&got).into_owned());
                let _ = s.write_all(&reply);
            }
        });
        (port, rx)
    }

    /// A listener that must hear nothing.
    fn silent() -> (TcpListener, u16) {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        l.set_nonblocking(true).unwrap();
        let port = l.local_addr().unwrap().port();
        (l, port)
    }

    fn reply(status: &str, headers: &str, body: &[u8]) -> Vec<u8> {
        let mut out = format!(
            "HTTP/1.1 {status}\r\n{headers}Content-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        )
        .into_bytes();
        out.extend_from_slice(body);
        out
    }

    fn ok_text(body: &[u8]) -> Vec<u8> {
        reply("200 OK", "Content-Type: text/plain\r\n", body)
    }

    fn action(url: String) -> WebAction {
        WebAction { method: Method::Get, url, headers: vec![], body: String::new(), auth: None, local: true }
    }

    fn with_key(mut a: WebAction, place: AuthIn, name: &str, prefix: &str) -> WebAction {
        a.auth = Some(Auth { place, name: name.into(), prefix: prefix.into() });
        a
    }

    fn key_for(a: &WebAction, key: &str) -> Key {
        Key { origin: origin_of(&a.url).unwrap(), key: key.into() }
    }

    fn run(a: &WebAction, v: serde_json::Value, key: Option<&Key>) -> Result<RunResult, String> {
        let (_tx, rx) = tauri::async_runtime::channel(1);
        tauri::async_runtime::block_on(run_web(a, &[], &vals(v), key, rx))
    }

    #[test]
    fn a_local_address_needs_the_switch() {
        let (l, port) = silent();
        for host in ["127.0.0.1", "localhost", "[::1]", "[::ffff:127.0.0.1]", "2130706433"] {
            let mut a = action(format!("http://{host}:{port}/private"));
            a.local = false;
            let err = run(&a, json!({}), None).err().unwrap();
            assert!(err.contains("this computer or a private network"), "{host}: {err}");
        }
        assert!(l.accept().is_err(), "nothing may connect");

        let (port, seen) = serve(vec![ok_text(b"hello")]);
        let r = run(&action(format!("http://127.0.0.1:{port}/a/{{q}}")), json!({"q": "x y"}), None).unwrap();
        assert!(r.ok && !r.cut);
        assert_eq!((r.status.as_str(), r.text.as_str()), ("HTTP 200", "hello"));
        assert!(seen.recv().unwrap().starts_with("GET /a/x%20y HTTP/1.1\r\n"));
    }

    #[test]
    fn method_headers_and_body_arrive() {
        let (port, seen) = serve(vec![ok_text(b"")]);
        let mut a = action(format!("http://127.0.0.1:{port}/"));
        a.method = Method::Post;
        a.headers = vec![Header { name: "X-One".into(), value: "{q}".into() }];
        a.body = r#"{"q":"{q}"}"#.into();
        assert!(run(&a, json!({"q": "v"}), None).unwrap().ok);
        let req = seen.recv().unwrap();
        assert!(req.starts_with("POST / HTTP/1.1\r\n"), "{req}");
        let low = req.to_ascii_lowercase();
        assert!(low.contains("\r\nx-one: {q}\r\n"), "headers are never filled: {req}");
        assert!(low.contains("\r\ncontent-type: application/json\r\n"), "{req}");
        assert!(req.ends_with("\r\n\r\n{\"q\":\"v\"}"), "{req}");
    }

    #[test]
    fn a_header_that_cannot_be_sent_is_a_message() {
        let (l, port) = silent();
        let mut a = action(format!("http://127.0.0.1:{port}/"));
        a.headers = vec![Header { name: "X-One".into(), value: "a\nb".into() }];
        assert!(run(&a, json!({}), None).err().unwrap().contains("header"));
        let a = with_key(action(format!("http://127.0.0.1:{port}/")), AuthIn::Header, "X-K", "");
        let err = run(&a, json!({}), Some(&key_for(&a, "k\u{1}s3cret"))).err().unwrap();
        assert!(!err.contains("s3cret"), "{err}");
        assert!(l.accept().is_err());
    }

    #[test]
    fn redirects_stay_on_the_same_origin() {
        let (port, seen) = serve(vec![
            reply("302 Found", "Location: /next\r\n", b""),
            ok_text(b"there"),
        ]);
        let a = with_key(action(format!("http://127.0.0.1:{port}/first")), AuthIn::Header, "Authorization", "Bearer ");
        let r = run(&a, json!({}), Some(&key_for(&a, "k3y"))).unwrap();
        assert_eq!(r.text, "there");
        seen.recv().unwrap();
        assert!(seen.recv().unwrap().starts_with("GET /next "));

        // Five are followed, a sixth isn't.
        let hop = |n: usize| reply("302 Found", &format!("Location: /{n}\r\n"), b"");
        let mut five: Vec<_> = (1..=5).map(hop).collect();
        five.push(ok_text(b"end"));
        let (port, _seen) = serve(five);
        assert_eq!(run(&action(format!("http://127.0.0.1:{port}/0")), json!({}), None).unwrap().text, "end");
        let (port, seen) = serve((1..=7).map(hop).collect());
        let err = run(&action(format!("http://127.0.0.1:{port}/0")), json!({}), None).err().unwrap();
        assert!(err.contains("too many times"), "{err}");
        assert_eq!(seen.try_iter().count(), 6);

        let (other, other_port) = silent();
        for location in [
            format!("http://127.0.0.1:{other_port}/steal"),
            format!("//127.0.0.1:{other_port}/steal"),
            format!("http://localhost:{other_port}/steal"),
        ] {
            let (port, _seen) = serve(vec![reply("307 Temporary Redirect", &format!("Location: {location}\r\n"), b"")]);
            let a = with_key(action(format!("http://127.0.0.1:{port}/")), AuthIn::Header, "X-K", "");
            let r = run(&a, json!({}), Some(&key_for(&a, "k3y"))).unwrap();
            assert!(!r.ok);
            assert_eq!(r.status, "HTTP 307");
            assert_eq!(r.text, "The service sent Jnana to another address. Update the tool's address if that's right.");
        }
        assert!(other.accept().is_err(), "the other port must hear nothing");
    }

    #[test]
    fn the_key_is_sent_and_never_given_back() {
        let key = "ab+/ cd&=é";
        let ascii = "ab+/ cd&=9";
        // Header.
        let echo = format!("you sent {ascii}; {{\"k\":\"ab+\\/ cd\\u0026=9\"}} ab%2B%2F%20cd%26%3D9 ab%2b%2f+cd%26%3d9");
        let (port, seen) = serve(vec![ok_text(echo.as_bytes())]);
        let a = with_key(action(format!("http://127.0.0.1:{port}/")), AuthIn::Header, "Authorization", "Bearer ");
        let r = run(&a, json!({}), Some(&key_for(&a, ascii))).unwrap();
        assert_eq!(r.text, "you sent [key]; {\"k\":\"[key]\"} [key] [key]");
        assert!(seen.recv().unwrap().contains(&format!("\r\nauthorization: Bearer {ascii}\r\n")));

        // Query, after the tool's own parameters.
        let echo = format!("url was ?a=1&api%20key=ab%2B%2F%20cd%26%3D%C3%A9 = {key}");
        let (port, seen) = serve(vec![ok_text(echo.as_bytes())]);
        let a = with_key(action(format!("http://127.0.0.1:{port}/s?a=1")), AuthIn::Query, "api key", "");
        let r = run(&a, json!({}), Some(&key_for(&a, key))).unwrap();
        assert_eq!(r.text, "url was ?a=1&api%20key=[key] = [key]");
        assert!(seen.recv().unwrap().starts_with("GET /s?a=1&api%20key=ab%2B%2F%20cd%26%3D%C3%A9 "));
    }

    #[test]
    fn a_key_cut_off_at_the_limit_does_not_leak() {
        let mut body = vec![b'a'; MAX_REPLY - 3];
        body.extend_from_slice(b"s3cretkey tail");
        let (port, _seen) = serve(vec![ok_text(&body)]);
        let a = with_key(action(format!("http://127.0.0.1:{port}/")), AuthIn::Header, "X-K", "");
        let r = run(&a, json!({}), Some(&key_for(&a, "s3cretkey"))).unwrap();
        assert!(r.cut);
        assert!(r.text.ends_with("aaa[key]"), "{}", &r.text[r.text.len() - 20..]);
    }

    #[test]
    fn the_key_goes_only_where_it_was_entered_for() {
        let a = with_key(action("http://192.0.2.1/x".into()), AuthIn::Header, "X-K", "");
        let err = run(&a, json!({}), Some(&key_for(&a, "s3cret"))).err().unwrap();
        assert!(err.contains("https://") && !err.contains("s3cret"), "{err}");

        let (l, port) = silent();
        let a = with_key(action(format!("http://127.0.0.1:{port}/")), AuthIn::Query, "k", "");
        let elsewhere = Key { origin: "http://127.0.0.1:1".into(), key: "s3cret".into() };
        for key in [None, Some(&elsewhere)] {
            let err = run(&a, json!({}), key).err().unwrap();
            assert!(err.contains("Enter this tool's secret key again") && !err.contains("s3cret"), "{err}");
        }
        assert!(l.accept().is_err());
    }

    #[test]
    fn errors_from_the_service_keep_their_body_and_only_text_is_read() {
        let (port, _seen) = serve(vec![
            reply("404 Not Found", "Content-Type: application/problem+json\r\n", b"{\"no\":1}"),
            reply("200 OK", "Content-Type: image/png\r\n", b"\x89PNG"),
            reply("200 OK", "", b"plain"),
            reply("200 OK", "", b"\xff\xfe\x00"),
            reply("200 OK", "Content-Type: text/plain; charset=latin-1\r\n", b"caf\xe9"),
        ]);
        let a = action(format!("http://127.0.0.1:{port}/"));
        let r = run(&a, json!({}), None).unwrap();
        assert_eq!((r.ok, r.status.as_str(), r.text.as_str()), (false, "HTTP 404", "{\"no\":1}"));
        let not_text = "The service didn't reply with text.";
        let r = run(&a, json!({}), None).unwrap();
        assert_eq!((r.ok, r.text.as_str()), (false, not_text));
        assert_eq!(run(&a, json!({}), None).unwrap().text, "plain");
        assert_eq!(run(&a, json!({}), None).unwrap().text, not_text);
        assert_eq!(run(&a, json!({}), None).unwrap().text, "caf\u{FFFD}");
    }

    #[test]
    fn a_long_reply_stops_at_the_limit_without_a_broken_character() {
        let big = vec![b'a'; 3 * MAX_REPLY];
        let mut split = vec![b'a'; MAX_REPLY - 1];
        split.extend_from_slice("€€".as_bytes());
        let (port, _seen) = serve(vec![ok_text(&big), reply("200 OK", "", &split), ok_text(&big[..MAX_REPLY])]);
        let a = action(format!("http://127.0.0.1:{port}/"));
        let r = run(&a, json!({}), None).unwrap();
        assert!(r.ok && r.cut);
        assert_eq!(r.text.len(), MAX_REPLY);
        let r = run(&a, json!({}), None).unwrap();
        assert!(r.cut);
        assert_eq!(r.text, "a".repeat(MAX_REPLY - 1));
        assert!(!run(&a, json!({}), None).unwrap().cut);
    }

    #[test]
    fn connection_errors_carry_neither_address_nor_key() {
        let port = silent().1; // closed again at once
        let a = with_key(action(format!("http://127.0.0.1:{port}/private")), AuthIn::Query, "k", "");
        let err = run(&a, json!({}), Some(&key_for(&a, "s3cret"))).err().unwrap();
        assert!(!err.contains("s3cret") && !err.contains("private") && !err.contains("127.0.0.1"), "{err}");
        let err = run(&action("https://no-such-host.invalid/private".into()), json!({}), None).err().unwrap();
        assert!(!err.contains("private") && !err.contains("invalid"), "{err}");
    }

    #[test]
    fn stop_ends_a_hanging_request() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let (tx, rx) = tauri::async_runtime::channel(1);
        std::thread::spawn(move || {
            let held = listener.accept();
            let _ = tx.try_send(());
            std::thread::sleep(Duration::from_secs(5));
            drop(held);
        });
        let a = action(format!("http://127.0.0.1:{port}/"));
        let started = Instant::now();
        let out = tauri::async_runtime::block_on(run_web(&a, &[], &Values::new(), None, rx));
        assert_eq!(out.err().as_deref(), Some("Stopped."));
        assert!(started.elapsed() < Duration::from_secs(1));
    }

    #[test]
    fn preview_shows_what_is_sent_and_never_the_key() {
        let mut a = action("https://a.com/s/{q}".into());
        assert_eq!(preview_web(&a, &[], &vals(json!({"q": "a b"}))).unwrap(), "GET https://a.com/s/a%20b");
        a.method = Method::Post;
        a.headers = vec![Header { name: "Accept".into(), value: "text/plain".into() }];
        a.body = r#"{"q":"{q}"}"#.into();
        let a = with_key(a, AuthIn::Query, "api_key", "pre");
        assert_eq!(
            preview_web(&a, &[], &vals(json!({"q": "l1\nl2"}))).unwrap(),
            "POST https://a.com/s/l1%0Al2\nAccept: text/plain\nSecret key: sent as api_key\n\n{\"q\":\"l1\\nl2\"}"
        );
        assert!(preview_web(&a, &[], &vals(json!({"q": ".."}))).is_err());
        let mut a = with_key(a, AuthIn::Header, "Accept", "");
        a.body = String::new();
        assert_eq!(
            preview_web(&a, &[], &Values::new()).unwrap(),
            "POST https://a.com/s/\nSecret key: sent as Accept"
        );
    }
}
