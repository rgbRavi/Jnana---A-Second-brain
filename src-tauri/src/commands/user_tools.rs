// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

//! Agent tools made with a form. Definitions are rows in SQLite; keys and program confirmations
//! are in `agent_tools.json`, which only Rust reads or writes, so they are never in a backup or
//! an export. The window sends a tool id and values, never an address or a command. Keys are
//! never returned, logged or put in an error.

use crate::commands::agent_runs::AgentDefRow;
use crate::commands::{launch, user_tool_program, user_tool_web};
use crate::db::{data_dir, queries, DbState};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::{Mutex, MutexGuard};
use tauri::async_runtime::{Receiver, Sender};
use tauri::{command, AppHandle, Manager, State};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

const FILE_NAME: &str = "agent_tools.json";
const MAX_VALUE: usize = 100_000;
const NOT_ALLOWED: &str = "Not saved: the program wasn't allowed.";
const UNCONFIRMED: &str = "Save this tool again to allow its program on this computer.";

pub type Values = serde_json::Map<String, serde_json::Value>;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunResult {
    pub ok: bool,
    pub status: String,
    pub text: String,
    pub cut: bool,
}

#[derive(Serialize)]
pub struct ResolvedProgram {
    pub program: String,
    pub args: Vec<String>,
}

// ── Definition ──────────────────────────────────────────────────────────────

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ToolDef {
    pub id: String,
    pub version: u32,
    pub name: String,
    pub description: String,
    pub fields: Vec<ToolField>,
    pub action: Action,
}

#[derive(Deserialize, Clone)]
pub struct ToolField {
    pub name: String,
    pub description: String,
    #[serde(rename = "type")]
    pub kind: FieldType,
    pub required: bool,
}

#[derive(Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum FieldType {
    Text,
    Number,
}

#[derive(Deserialize, Clone)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Action {
    Web(WebAction),
    Program(ProgramAction),
}

#[derive(Deserialize, Clone)]
pub struct WebAction {
    pub method: Method,
    pub url: String,
    pub headers: Vec<Header>,
    /// "" = none; otherwise JSON.
    pub body: String,
    /// Present = a key is expected.
    pub auth: Option<Auth>,
    /// The address may be this computer or a private network.
    pub local: bool,
}

#[derive(Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "UPPERCASE")]
pub enum Method {
    Get,
    Post,
    Put,
    Patch,
    Delete,
}

#[derive(Deserialize, Clone)]
pub struct Header {
    pub name: String,
    pub value: String,
}

#[derive(Deserialize, Clone)]
pub struct Auth {
    #[serde(rename = "in")]
    pub place: AuthIn,
    pub name: String,
    pub prefix: String,
}

#[derive(Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum AuthIn {
    Header,
    Query,
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProgramAction {
    pub program: String,
    pub args: Vec<String>,
    /// "" = Jnana's own.
    pub folder: String,
    pub input: InputMode,
    pub timeout_sec: u32,
}

#[derive(Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum InputMode {
    Json,
    Text,
}

// ── Keys and confirmations ──────────────────────────────────────────────────

/// A secret and the origin it was entered for. No `Debug` on purpose.
#[derive(Serialize, Deserialize, Clone, PartialEq)]
pub struct Key {
    pub origin: String,
    pub key: String,
}

#[derive(Serialize, Deserialize, Clone, Default, PartialEq)]
#[serde(default)]
pub struct ToolFile {
    pub keys: HashMap<String, Key>,
    /// Tool id → `program_hash` the user allowed.
    pub programs: HashMap<String, String>,
}

pub struct ToolFileState(pub Mutex<ToolFile>);

/// Running calls, by call id.
#[derive(Default)]
pub struct ToolCalls(Mutex<HashMap<String, Sender<()>>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserToolRow {
    pub id: String,
    pub definition: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub has_key: bool,
    pub confirmed: bool,
}

// ── Checks ──────────────────────────────────────────────────────────────────

fn is_field_name(s: &str) -> bool {
    s.len() <= 30
        && s.starts_with(|c: char| c.is_ascii_lowercase())
        && s.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
}

/// The `{name}` places in `s` that are spelled like a field name. Other braces are literal text.
pub(crate) fn blanks(s: &str) -> Vec<&str> {
    s.split('{')
        .skip(1)
        .filter_map(|p| p.split_once('}'))
        .map(|(name, _)| name)
        .filter(|name| is_field_name(name))
        .collect()
}

/// `scheme://host[:port]` of an http(s) address template. Blanks and user names are refused
/// before the site's end, so a value can never choose where a request goes.
pub(crate) fn origin_of(url: &str) -> Result<String, String> {
    const BAD: &str = "Give the address starting with https:// or http://.";
    let (scheme, rest) = url.split_once("://").ok_or(BAD)?;
    if !scheme.eq_ignore_ascii_case("http") && !scheme.eq_ignore_ascii_case("https") {
        return Err(BAD.into());
    }
    let site = rest.split(['/', '\\', '?', '#']).next().unwrap_or("");
    if site.is_empty() || site.contains(['{', '}', '@']) {
        return Err("The site in the address can't have blanks or a user name.".into());
    }
    let parsed = reqwest::Url::parse(url).map_err(|_| BAD.to_string())?;
    Ok(parsed.origin().ascii_serialization())
}

/// Control characters, and the invisible ones that would let text lie about itself in the
/// confirmation dialog (line and paragraph separators, direction overrides).
fn hidden(c: char) -> bool {
    c.is_control() || matches!(c, '\u{200E}' | '\u{200F}' | '\u{2028}'..='\u{202E}' | '\u{2066}'..='\u{2069}')
}

fn text(what: &str, s: &str, min: usize, max: usize, line_breaks: bool) -> Result<(), String> {
    let len = s.chars().count();
    if len < min || (min > 0 && s.trim().is_empty()) {
        return Err(format!("{what} is required."));
    }
    if len > max {
        return Err(format!("{what} is too long (at most {max} characters)."));
    }
    if s.chars().any(|c| hidden(c) && !(line_breaks && matches!(c, '\n' | '\r'))) {
        return Err(format!("{what} has a character that isn't allowed."));
    }
    Ok(())
}

fn header_name(name: &str) -> Result<(), String> {
    reqwest::header::HeaderName::from_bytes(name.as_bytes())
        .map(|_| ())
        .map_err(|_| "A header name can't be empty or have spaces or special characters.".into())
}

/// Strings that get filled in: values only, never object keys.
fn strings<'a>(v: &'a serde_json::Value, out: &mut Vec<&'a str>) {
    match v {
        serde_json::Value::String(s) => out.push(s),
        serde_json::Value::Array(a) => a.iter().for_each(|v| strings(v, out)),
        serde_json::Value::Object(o) => o.values().for_each(|v| strings(v, out)),
        _ => {}
    }
}

/// The authority on what a tool may be; the TypeScript checks only give friendlier text.
pub(crate) fn check_def(d: &ToolDef) -> Result<(), String> {
    let uuid = d.id.strip_prefix("mytool:").unwrap_or("");
    if uuid.len() != 36 || uuid::Uuid::parse_str(uuid).is_err() {
        return Err("That tool's id isn't valid.".into());
    }
    if d.version != 1 {
        return Err("This tool was made by a newer version of Jnana.".into());
    }
    text("The name", &d.name, 1, 40, false)?;
    text("The description", &d.description, 1, 500, true)?;
    if d.fields.len() > 10 {
        return Err("A tool can have at most 10 things for the agent to fill in.".into());
    }
    let mut names = HashSet::new();
    for f in &d.fields {
        if !is_field_name(&f.name) || !names.insert(f.name.as_str()) {
            return Err("Each name must be different, start with a small letter and use only small letters, digits and _ (at most 30).".into());
        }
        text("A description", &f.description, 0, usize::MAX, false)?;
    }
    let listed = |s: &str| match blanks(s).into_iter().find(|b| !names.contains(b)) {
        Some(b) => Err(format!("{{{b}}} isn't in the list of what the agent fills in.")),
        None => Ok(()),
    };
    match &d.action {
        Action::Web(a) => {
            text("The address", &a.url, 1, 2000, false)?;
            origin_of(&a.url)?;
            listed(&a.url)?;
            if a.headers.len() > 10 {
                return Err("A tool can have at most 10 headers.".into());
            }
            for h in &a.headers {
                header_name(&h.name)?;
                if ["host", "content-length", "transfer-encoding"].iter().any(|n| h.name.eq_ignore_ascii_case(n)) {
                    return Err(format!("Jnana sets the {} header itself.", h.name));
                }
                text("A header", &h.value, 0, usize::MAX, false)?;
                if ["authorization", "proxy-authorization", "cookie", "x-api-key"]
                    .iter()
                    .any(|n| h.name.eq_ignore_ascii_case(n))
                {
                    return Err(format!("Put the secret in the key box, not in a {} header.", h.name));
                }
            }
            text("The body", &a.body, 0, 8000, true)?;
            if !a.body.is_empty() {
                if a.method == Method::Get {
                    return Err("A GET request can't have a body.".into());
                }
                let json: serde_json::Value =
                    serde_json::from_str(&a.body).map_err(|_| "The body must be JSON.".to_string())?;
                let mut found = Vec::new();
                strings(&json, &mut found);
                found.into_iter().try_for_each(listed)?;
            }
            if let Some(auth) = &a.auth {
                text("The key's name", &auth.name, 1, usize::MAX, false)?;
                text("The key's prefix", &auth.prefix, 0, usize::MAX, false)?;
                if auth.place == AuthIn::Header {
                    header_name(&auth.name)?;
                }
            }
        }
        Action::Program(a) => {
            // The limits keep the confirmation dialog short enough to read in full.
            text("The program", &a.program, 1, 500, false)?;
            if a.args.len() > 20 {
                return Err("A program can have at most 20 options.".into());
            }
            for arg in &a.args {
                text("An option", arg, 0, 1000, false)?;
            }
            if a.args.iter().map(|arg| arg.chars().count()).sum::<usize>() > 1500 {
                return Err("The options are too long to show you in full (at most 1500 characters).".into());
            }
            text("The folder", &a.folder, 0, 500, false)?;
            if a.input == InputMode::Text && d.fields.len() != 1 {
                return Err("Plain text needs exactly one thing for the agent to fill in.".into());
            }
            if !(1..=300).contains(&a.timeout_sec) {
                return Err("The time limit must be from 1 to 300 seconds.".into());
            }
        }
    }
    Ok(())
}

/// What the user confirmed: the program, its options and its folder.
pub(crate) fn program_hash(a: &ProgramAction) -> String {
    let json = serde_json::to_vec(&(&a.program, &a.args, &a.folder)).unwrap_or_default();
    format!("{:x}", Sha256::digest(json))
}

/// Program and folder must exist on this computer's own drives.
fn check_paths(a: &ProgramAction) -> Result<(), String> {
    let local = |path: &str| {
        let real = launch::canonical(path)?;
        // A mapped drive or a link can resolve to a share or a device.
        if real.to_string_lossy().starts_with(r"\\") {
            return Err("Jnana only runs programs and uses folders on this computer's drives.".to_string());
        }
        Ok(real)
    };
    if !local(&a.program)?.is_file() {
        return Err("The program must be a file.".into());
    }
    if !a.folder.is_empty() && !local(&a.folder)?.is_dir() {
        return Err("The folder to run in must be a folder.".into());
    }
    Ok(())
}

// ── The file of keys and confirmations ──────────────────────────────────────

/// Missing or corrupt → empty: keys are entered and programs allowed again.
pub fn load_tool_file(dir: &Path) -> ToolFile {
    std::fs::read_to_string(dir.join(FILE_NAME))
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn write_tool_file(dir: &Path, f: &ToolFile) -> Result<(), String> {
    let failed = |e: std::io::Error| format!("Couldn't save the tool settings: {e}");
    let json = serde_json::to_string_pretty(f).map_err(|_| "Couldn't save the tool settings.".to_string())?;
    std::fs::create_dir_all(dir).map_err(failed)?;
    let tmp = dir.join(format!("{FILE_NAME}.tmp"));
    std::fs::write(&tmp, json).map_err(failed)?;
    std::fs::rename(&tmp, dir.join(FILE_NAME)).map_err(failed)
}

fn lock<T>(m: &Mutex<T>) -> Result<MutexGuard<'_, T>, String> {
    m.lock().map_err(|e| format!("Lock error: {e}"))
}

/// Change the file on disk, then in memory; a failed write changes neither.
fn update(file: &Mutex<ToolFile>, dir: &Path, change: impl FnOnce(&mut ToolFile)) -> Result<(), String> {
    let mut held = lock(file)?;
    let mut next = held.clone();
    change(&mut next);
    if next != *held {
        write_tool_file(dir, &next)?;
        *held = next;
    }
    Ok(())
}

// ── Saving ──────────────────────────────────────────────────────────────────

fn parse_def(definition: &str) -> Result<ToolDef, String> {
    serde_json::from_str(definition).map_err(|e| format!("That tool can't be read: {e}"))
}

fn find(conn: &rusqlite::Connection, id: &str) -> Result<Option<AgentDefRow>, String> {
    let rows = queries::list_user_tools(conn).map_err(|e| format!("Failed to read tools: {e}"))?;
    Ok(rows.into_iter().find(|r| r.id == id))
}

fn load_def(db: &DbState, id: &str) -> Result<ToolDef, String> {
    let row = find(&*lock(db)?, id)?.ok_or("That tool no longer exists.")?;
    let def = parse_def(&row.definition)?;
    if def.id != row.id {
        return Err("That tool's id isn't valid.".into());
    }
    Ok(def)
}

fn public(row: AgentDefRow, file: &ToolFile) -> UserToolRow {
    let (has_key, confirmed) = match parse_def(&row.definition).map(|d| d.action) {
        Ok(Action::Web(a)) => {
            let origin = origin_of(&a.url).ok();
            let key = file.keys.get(&row.id);
            (a.auth.is_some() && key.is_some_and(|k| Some(&k.origin) == origin.as_ref()), true)
        }
        Ok(Action::Program(a)) => (false, file.programs.get(&row.id) == Some(&program_hash(&a))),
        Err(_) => (false, false),
    };
    UserToolRow {
        id: row.id,
        definition: row.definition,
        created_at: row.created_at,
        updated_at: row.updated_at,
        has_key,
        confirmed,
    }
}

fn same_kind(old: Option<&AgentDefRow>, new: &ToolDef) -> Result<(), String> {
    match old.and_then(|r| parse_def(&r.definition).ok()) {
        Some(o) if std::mem::discriminant(&o.action) != std::mem::discriminant(&new.action) => {
            Err("A tool's kind can't change. Make a new tool instead.".into())
        }
        _ => Ok(()),
    }
}

fn confirm_text(a: &ProgramAction) -> String {
    // One numbered line each: an option can't pass itself off as the lines around it.
    let mut options: String = a
        .args
        .iter()
        .enumerate()
        .map(|(i, arg)| format!("\n  {}. {}", i + 1, if arg.is_empty() { "(empty)" } else { arg }))
        .collect();
    if options.is_empty() {
        options = "\n  none".into();
    }
    let folder = if a.folder.is_empty() { "Jnana's own folder" } else { &a.folder };
    format!(
        "Your agents will be able to run this program when you allow it in Jnana. It can do anything you can do on this computer.\n\nProgram: {}\nOptions:{options}\nFolder: {folder}",
        a.program
    )
}

/// `confirm` shows the user the text and returns their answer. No lock is held while it does.
fn save_tool(
    db: &DbState,
    file: &Mutex<ToolFile>,
    dir: &Path,
    id: &str,
    definition: &str,
    confirm: impl FnOnce(&str) -> bool,
) -> Result<UserToolRow, String> {
    let def = parse_def(definition)?;
    if def.id != id {
        return Err("That tool's id isn't valid.".into());
    }
    check_def(&def)?;
    same_kind(find(&*lock(db)?, id)?.as_ref(), &def)?;
    if let Action::Program(a) = &def.action {
        if lock(file)?.programs.get(id) != Some(&program_hash(a)) {
            check_paths(a)?;
            if !confirm(&confirm_text(a)) {
                return Err(NOT_ALLOWED.into());
            }
        }
    }

    let conn = lock(db)?;
    let old = find(&conn, id)?;
    same_kind(old.as_ref(), &def)?;
    update(file, dir, |f| match &def.action {
        Action::Program(a) => {
            f.programs.insert(id.into(), program_hash(a));
            f.keys.remove(id);
        }
        Action::Web(a) => {
            f.programs.remove(id);
            let origin = origin_of(&a.url).ok();
            if a.auth.is_none() || f.keys.get(id).is_some_and(|k| Some(&k.origin) != origin.as_ref()) {
                f.keys.remove(id);
            }
        }
    })?;
    let now = now_ms();
    let row = AgentDefRow {
        id: id.into(),
        definition: definition.into(),
        created_at: old.map_or(now, |o| o.created_at),
        updated_at: now,
    };
    queries::upsert_user_tool(&conn, &row).map_err(|e| format!("Failed to save the tool: {e}"))?;
    let held = lock(file)?;
    Ok(public(row, &held))
}

fn now_ms() -> i64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn delete_tool(db: &DbState, file: &Mutex<ToolFile>, dir: &Path, id: &str) -> Result<(), String> {
    let conn = lock(db)?;
    update(file, dir, |f| {
        f.keys.remove(id);
        f.programs.remove(id);
    })?;
    queries::delete_user_tool(&conn, id).map_err(|e| format!("Failed to delete the tool: {e}"))
}

fn set_key(db: &DbState, file: &Mutex<ToolFile>, dir: &Path, id: &str, key: &str) -> Result<bool, String> {
    let key = key.trim();
    if key.chars().any(char::is_control) {
        return Err("The key can't contain line breaks or other control characters.".into());
    }
    let conn = lock(db)?;
    let row = find(&conn, id)?.ok_or("That tool no longer exists.")?;
    if key.is_empty() {
        update(file, dir, |f| {
            f.keys.remove(id);
        })?;
        return Ok(false);
    }
    let origin = match parse_def(&row.definition)?.action {
        Action::Web(a) if a.auth.is_some() => origin_of(&a.url)?,
        _ => return Err("This tool doesn't take a key.".into()),
    };
    update(file, dir, |f| {
        f.keys.insert(id.into(), Key { origin, key: key.into() });
    })?;
    Ok(true)
}

// ── Running ─────────────────────────────────────────────────────────────────

/// A finite number from text; whole ones become integers, so `3` doesn't turn into `3.0`.
fn number(s: &str) -> Option<serde_json::Number> {
    let s = s.trim();
    if let Ok(i) = s.parse::<i64>() {
        return Some(i.into());
    }
    let f: f64 = s.parse().ok()?;
    if f.fract() == 0.0 && f.abs() < 9e15 {
        return Some((f as i64).into());
    }
    serde_json::Number::from_f64(f) // None for infinity and NaN
}

/// The listed fields' values, typed. Everything else the model sent is dropped.
pub(crate) fn read_values(fields: &[ToolField], values: &Values) -> Result<Values, String> {
    use serde_json::Value as V;
    let mut out = Values::new();
    for f in fields {
        let name = &f.name;
        let value = match values.get(name) {
            None | Some(V::Null) => None,
            Some(V::String(s)) if s.is_empty() || (f.kind == FieldType::Number && s.trim().is_empty()) => None,
            Some(v) => Some(v),
        };
        let Some(value) = value else {
            if f.required {
                return Err(format!("{name} is required."));
            }
            continue;
        };
        if value.as_str().is_some_and(|s| s.chars().count() > MAX_VALUE) {
            return Err(format!("{name} is too long."));
        }
        let typed = match (f.kind, value) {
            (FieldType::Number, V::Number(n)) => number(&n.to_string()).map(V::Number),
            (FieldType::Number, V::String(s)) => number(s).map(V::Number),
            (FieldType::Text, V::String(s)) => Some(V::String(s.clone())),
            (FieldType::Text, V::Number(_) | V::Bool(_)) => Some(V::String(value.to_string())),
            _ => None,
        };
        let wanted = if f.kind == FieldType::Number { "a number" } else { "text" };
        out.insert(name.clone(), typed.ok_or_else(|| format!("{name} must be {wanted}."))?);
    }
    Ok(out)
}

/// The ask card is where the user allows a call, so text that would be invisible or would reorder
/// what's around it is written out. Only the preview: what is sent is unchanged, and `check_def`
/// still accepts the zero-width joiners some languages need in names.
fn shown(preview: &str) -> String {
    let unseen = |c: char| {
        (hidden(c) && c != '\n' && c != '\t')
            || matches!(c, '\u{61C}' | '\u{200B}'..='\u{200D}' | '\u{2060}' | '\u{FEFF}')
    };
    preview
        .chars()
        .map(|c| if unseen(c) { format!("\\u{{{:X}}}", c as u32) } else { c.to_string() })
        .collect()
}

/// What a program gets on standard input.
fn program_input(mode: InputMode, values: &Values) -> String {
    match mode {
        InputMode::Json => serde_json::Value::Object(values.clone()).to_string(),
        InputMode::Text => match values.values().next() {
            Some(serde_json::Value::String(s)) => s.clone(),
            Some(v) => v.to_string(),
            None => String::new(),
        },
    }
}

/// Removes the call from `ToolCalls` when dropped.
struct Registered<'a>(&'a ToolCalls, &'a str);

impl Drop for Registered<'_> {
    fn drop(&mut self) {
        if let Ok(mut calls) = self.0 .0.lock() {
            calls.remove(self.1);
        }
    }
}

fn register<'a>(calls: &'a ToolCalls, call_id: &'a str) -> Result<(Registered<'a>, Receiver<()>), String> {
    let (tx, rx) = tauri::async_runtime::channel(1);
    let mut held = lock(&calls.0)?;
    if held.contains_key(call_id) {
        return Err("That call is already running.".into());
    }
    held.insert(call_id.into(), tx);
    Ok((Registered(calls, call_id), rx))
}

async fn run_def(
    def: ToolDef,
    values: &Values,
    call_id: &str,
    file: &Mutex<ToolFile>,
    calls: &ToolCalls,
) -> Result<RunResult, String> {
    check_def(&def)?;
    let values = read_values(&def.fields, values)?;
    let (_registered, stop) = register(calls, call_id)?;
    match &def.action {
        Action::Web(a) => {
            // Passed with its origin: the web side won't send it anywhere else.
            let key = lock(file)?.keys.get(&def.id).cloned().filter(|_| a.auth.is_some());
            user_tool_web::run_web(a, &def.fields, &values, key.as_ref(), stop).await
        }
        Action::Program(a) => {
            if lock(file)?.programs.get(&def.id) != Some(&program_hash(a)) {
                return Err(UNCONFIRMED.into());
            }
            check_paths(a)?;
            let input = program_input(a.input, &values);
            let a = a.clone();
            tauri::async_runtime::spawn_blocking(move || user_tool_program::run_program(&a, &input, stop))
                .await
                .map_err(|_| "The program couldn't be run.".to_string())?
        }
    }
}

fn stop_call(calls: &ToolCalls, call_id: &str) {
    if let Ok(held) = calls.0.lock() {
        if let Some(stop) = held.get(call_id) {
            let _ = stop.try_send(());
        }
    }
}

// ── Commands ────────────────────────────────────────────────────────────────

#[command]
pub fn list_user_tools(
    db: State<'_, DbState>,
    file: State<'_, ToolFileState>,
) -> Result<Vec<UserToolRow>, String> {
    let rows = queries::list_user_tools(&*lock(&db)?).map_err(|e| format!("Failed to list tools: {e}"))?;
    let file = lock(&file.0)?;
    Ok(rows.into_iter().map(|r| public(r, &file)).collect())
}

/// Async so the blocking "Allow this program?" dialog stays off the main thread. It's a system
/// dialog on purpose: nothing running in the window can click it.
#[command]
pub async fn save_user_tool(app: AppHandle, id: String, definition: String) -> Result<UserToolRow, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (db, file) = (app.state::<DbState>(), app.state::<ToolFileState>());
        save_tool(&db, &file.0, &data_dir(), &id, &definition, |message| {
            let dialog = app
                .dialog()
                .message(message)
                .title("Allow this program?")
                .kind(MessageDialogKind::Warning)
                .buttons(MessageDialogButtons::OkCancelCustom("Allow".into(), "Cancel".into()));
            match app.get_webview_window("main") {
                Some(window) => dialog.parent(&window).blocking_show(),
                None => dialog.blocking_show(),
            }
        })
    })
    .await
    .map_err(|_| "Couldn't save the tool.".to_string())?
}

#[command]
pub fn delete_user_tool(
    db: State<'_, DbState>,
    file: State<'_, ToolFileState>,
    id: String,
) -> Result<(), String> {
    delete_tool(&db, &file.0, &data_dir(), &id)
}

#[command]
pub fn set_user_tool_key(
    db: State<'_, DbState>,
    file: State<'_, ToolFileState>,
    id: String,
    key: String,
) -> Result<bool, String> {
    set_key(&db, &file.0, &data_dir(), &id, &key)
}

#[command]
pub async fn run_user_tool(
    db: State<'_, DbState>,
    file: State<'_, ToolFileState>,
    calls: State<'_, ToolCalls>,
    id: String,
    values: Values,
    call_id: String,
) -> Result<RunResult, String> {
    let def = load_def(&db, &id)?;
    run_def(def, &values, &call_id, &file.0, &calls).await
}

/// What will be sent, for the ask card. Never includes the key.
fn preview_def(def: &ToolDef, values: &Values) -> Result<String, String> {
    check_def(def)?;
    let values = read_values(&def.fields, values)?;
    let preview = match &def.action {
        Action::Web(a) => user_tool_web::preview_web(a, &def.fields, &values)?,
        Action::Program(a) => user_tool_program::preview_program(a, &program_input(a.input, &values)),
    };
    Ok(shown(&preview))
}

#[command]
pub fn preview_user_tool(db: State<'_, DbState>, id: String, values: Values) -> Result<String, String> {
    preview_def(&load_def(&db, &id)?, &values)
}

#[command]
pub fn stop_user_tool(calls: State<'_, ToolCalls>, call_id: String) {
    stop_call(&calls, &call_id)
}

#[command]
pub fn resolve_program(path: String) -> Result<ResolvedProgram, String> {
    user_tool_program::resolve(&path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{json, Value};
    use std::path::PathBuf;

    const ID: &str = "mytool:123e4567-e89b-12d3-a456-426614174000";

    struct Temp(PathBuf);
    impl Temp {
        fn new() -> Temp {
            let d = std::env::temp_dir().join(format!("jnana-tools-{}", uuid::Uuid::new_v4()));
            std::fs::create_dir_all(&d).unwrap();
            Temp(d)
        }
    }
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn db() -> DbState {
        let mut c = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::schema::run_migrations(&mut c).unwrap();
        Mutex::new(c)
    }

    fn web() -> Value {
        json!({ "id": ID, "version": 1, "name": "Look up", "description": "Looks up", "fields": [
            { "name": "q", "description": "query", "type": "text", "required": true }
        ], "action": { "kind": "web", "method": "GET", "url": "https://a.com/s?q={q}",
            "headers": [], "body": "", "local": false,
            "auth": { "in": "header", "name": "Authorization", "prefix": "Bearer " } } })
    }

    fn program() -> Value {
        let exe = std::env::current_exe().unwrap().to_string_lossy().into_owned();
        json!({ "id": ID, "version": 1, "name": "Convert", "description": "Converts", "fields": [
            { "name": "q", "description": "", "type": "text", "required": true }
        ], "action": { "kind": "program", "program": exe, "args": ["-a", "b c"], "folder": "",
            "input": "json", "timeoutSec": 60 } })
    }

    fn check(v: &Value) -> Result<(), String> {
        let d: ToolDef = serde_json::from_value(v.clone()).map_err(|e| e.to_string())?;
        check_def(&d)
    }

    fn with(mut v: Value, pointer: &str, new: Value) -> Value {
        *v.pointer_mut(pointer).unwrap_or_else(|| panic!("no {pointer}")) = new;
        v
    }

    fn field(name: &str) -> Value {
        json!({ "name": name, "description": "", "type": "text", "required": false })
    }

    fn save(db: &DbState, file: &Mutex<ToolFile>, t: &Temp, v: &Value, allow: bool) -> Result<UserToolRow, String> {
        save_tool(db, file, &t.0, ID, &v.to_string(), |_| allow)
    }

    #[test]
    fn check_def_accepts_the_limits() {
        check(&web()).unwrap();
        check(&program()).unwrap();
        check(&with(web(), "/name", json!("é".repeat(40)))).unwrap();
        check(&with(web(), "/description", json!("a\n".repeat(250)))).unwrap();
        check(&with(program(), "/action/timeoutSec", json!(300))).unwrap();
        check(&with(program(), "/action/args", json!(["a".repeat(1000), "é".repeat(500)]))).unwrap();
        check(&with(program(), "/action/program", json!("a".repeat(500)))).unwrap();
        check(&with(program(), "/action/folder", json!("a".repeat(500)))).unwrap();
        let post = with(web(), "/action/method", json!("POST"));
        check(&with(post, "/action/body", json!("{\n \"a\": [\"x {q}\"],\n \"{k}\": {}\n}"))).unwrap();
    }

    #[test]
    fn check_def_refuses_each_limit() {
        let many = |n: usize, f: &dyn Fn(usize) -> Value| Value::Array((0..n).map(f).collect());
        let post = || with(web(), "/action/method", json!("POST"));
        let bad: Vec<(&str, Value)> = vec![
            ("empty name", with(web(), "/name", json!(""))),
            ("long name", with(web(), "/name", json!("a".repeat(41)))),
            ("control in name", with(web(), "/name", json!("a\nb"))),
            ("empty description", with(web(), "/description", json!(""))),
            ("long description", with(web(), "/description", json!("a".repeat(501)))),
            ("control in description", with(web(), "/description", json!("a\u{7}"))),
            ("version", with(web(), "/version", json!(2))),
            ("11 fields", with(web(), "/fields", many(11, &|i| field(&format!("f{i}"))))),
            ("field name", with(web(), "/fields", json!([field("q"), field("Q2")]))),
            ("field starts with digit", with(web(), "/fields", json!([field("q"), field("1a")]))),
            ("field too long", with(web(), "/fields", json!([field("q"), field(&"a".repeat(31))]))),
            ("duplicate field", with(web(), "/fields", json!([field("q"), field("q")]))),
            ("11 headers", with(web(), "/action/headers", many(11, &|i| json!({"name": format!("X-{i}"), "value": ""})))),
            ("header name", with(web(), "/action/headers", json!([{"name": "a b", "value": ""}]))),
            ("control in header", with(web(), "/action/headers", json!([{"name": "X-A", "value": "a\r\nb: c"}]))),
            ("long address", with(web(), "/action/url", json!(format!("https://a.com/{{q}}{}", "a".repeat(2000))))),
            ("control in address", with(web(), "/action/url", json!("https://a.com/\t"))),
            ("long body", with(post(), "/action/body", json!(format!("\"{}\"", "a".repeat(8000))))),
            ("body not JSON", with(post(), "/action/body", json!("{q}"))),
            ("unknown blank in body", with(post(), "/action/body", json!("{\"a\":[\"{nope}\"]}"))),
            ("unknown blank in address", with(web(), "/action/url", json!("https://a.com/{nope}"))),
            ("body with GET", with(web(), "/action/body", json!("{}"))),
            ("auth without name", with(web(), "/action/auth/name", json!(""))),
            ("options too long in total", with(program(), "/action/args", json!(["a".repeat(1000), "a".repeat(501)]))),
            ("long program", with(program(), "/action/program", json!("a".repeat(501)))),
            ("long folder", with(program(), "/action/folder", json!("a".repeat(501)))),
            ("21 options", with(program(), "/action/args", many(21, &|_| json!("a")))),
            ("long option", with(program(), "/action/args", json!(["a".repeat(1001)]))),
            ("control in option", with(program(), "/action/args", json!(["a\nFolder: C:\\ok"]))),
            ("line separator in option", with(program(), "/action/args", json!(["a\u{2028}b"]))),
            ("direction override in program", with(program(), "/action/program", json!("C:\\\u{202E}exe.a"))),
            ("empty program", with(program(), "/action/program", json!(""))),
            ("control in folder", with(program(), "/action/folder", json!("a\nb"))),
            ("timeout 0", with(program(), "/action/timeoutSec", json!(0))),
            ("timeout 301", with(program(), "/action/timeoutSec", json!(301))),
            ("timeout fraction", with(program(), "/action/timeoutSec", json!(1.5))),
            ("text input, two fields", with(with(program(), "/action/input", json!("text")), "/fields", json!([field("a"), field("b")]))),
            ("text input, no field", with(with(program(), "/action/input", json!("text")), "/fields", json!([]))),
        ];
        for (what, v) in bad {
            assert!(check(&v).is_err(), "should refuse: {what}");
        }
    }

    #[test]
    fn check_def_refuses_other_ids() {
        for id in [
            "",
            "mytool:",
            "mytool:abc",
            "123e4567-e89b-12d3-a456-426614174000",
            "plugin:123e4567-e89b-12d3-a456-426614174000",
            "mytool:123e4567e89b12d3a456426614174000",
            "mytool:123e4567-e89b-12d3-a456-426614174000 ",
        ] {
            assert!(check(&with(web(), "/id", json!(id))).is_err(), "should refuse id {id:?}");
        }
    }

    #[test]
    fn check_def_refuses_addresses() {
        for url in [
            "ftp://a.com/x",
            "file:///c:/x",
            "a.com/x",
            "https:a.com",
            "https:////a.com",
            "https://{q}.com/",
            "https://a.com:{q}/",
            "https://a{q}/",
            "{q}://a.com/",
            "https://user@a.com/",
            "https://u:p@a.com/",
            "https://a.com\\@b.com/{q}@",
            "https://",
        ] {
            let ok = check(&with(web(), "/action/url", json!(url))).is_ok();
            // A backslash ends the host, so the rest is only path.
            assert_eq!(ok, url.contains('\\'), "{url:?}");
        }
    }

    #[test]
    fn check_def_refuses_secret_headers_in_any_case() {
        for name in ["Authorization", "AUTHORIZATION", "proxy-Authorization", "cookie", "COOKIE", "x-api-key", "X-Api-Key"] {
            let v = with(web(), "/action/headers", json!([{ "name": name, "value": "x" }]));
            assert!(check(&v).is_err(), "should refuse {name}");
        }
    }

    #[test]
    fn origin_is_scheme_host_and_port() {
        assert_eq!(origin_of("HTTPS://A.com:443/x/{q}?y=1").unwrap(), "https://a.com");
        assert_eq!(origin_of("http://a.com:8080/").unwrap(), "http://a.com:8080");
    }

    #[test]
    fn program_hash_follows_program_options_and_folder_only() {
        let hash = |v: Value| match serde_json::from_value::<ToolDef>(v).unwrap().action {
            Action::Program(p) => program_hash(&p),
            _ => unreachable!(),
        };
        let base = hash(program());
        assert_ne!(base, hash(with(program(), "/action/program", json!("C:\\other.exe"))));
        assert_ne!(base, hash(with(program(), "/action/args", json!(["-a", "b", "c"]))));
        assert_ne!(base, hash(with(program(), "/action/args", json!(["b c", "-a"]))));
        assert_ne!(base, hash(with(program(), "/action/folder", json!("C:\\x"))));
        let mut same = with(program(), "/name", json!("Other"));
        same = with(same, "/description", json!("Other"));
        same = with(same, "/action/input", json!("text"));
        same = with(same, "/action/timeoutSec", json!(1));
        assert_eq!(base, hash(same));
    }

    #[test]
    fn a_missing_or_corrupt_file_loads_as_empty() {
        let t = Temp::new();
        assert!(load_tool_file(&t.0) == ToolFile::default());
        std::fs::write(t.0.join(FILE_NAME), "{ not json").unwrap();
        assert!(load_tool_file(&t.0) == ToolFile::default());
    }

    #[test]
    fn a_key_belongs_to_the_origin_it_was_entered_for() {
        let (t, db, file) = (Temp::new(), db(), Mutex::new(ToolFile::default()));
        assert!(!save(&db, &file, &t, &web(), true).unwrap().has_key);
        assert!(set_key(&db, &file, &t.0, ID, " secret \n").unwrap());
        assert_eq!(load_tool_file(&t.0).keys[ID].key, "secret");
        assert_eq!(load_tool_file(&t.0).keys[ID].origin, "https://a.com");

        let row = save(&db, &file, &t, &with(web(), "/action/url", json!("https://a.com/other/{q}")), true).unwrap();
        assert!(row.has_key && row.confirmed);
        assert!(!serde_json::to_string(&row).unwrap().contains("secret"));

        let row = save(&db, &file, &t, &with(web(), "/action/url", json!("https://b.com/s?q={q}")), true).unwrap();
        assert!(!row.has_key);
        assert!(load_tool_file(&t.0).keys.is_empty());
    }

    #[test]
    fn keys_are_cleared_and_refused() {
        let (t, db, file) = (Temp::new(), db(), Mutex::new(ToolFile::default()));
        assert!(set_key(&db, &file, &t.0, ID, "k").is_err(), "no such tool");
        save(&db, &file, &t, &web(), true).unwrap();
        set_key(&db, &file, &t.0, ID, "k").unwrap();
        let err = set_key(&db, &file, &t.0, ID, "topsecret\r\nX: y").unwrap_err();
        assert!(!err.contains("topsecret"), "{err}");
        assert!(!set_key(&db, &file, &t.0, ID, "").unwrap());
        assert!(load_tool_file(&t.0).keys.is_empty());

        let mut no_auth = web();
        no_auth["action"].as_object_mut().unwrap().remove("auth");
        set_key(&db, &file, &t.0, ID, "k").unwrap();
        assert!(!save(&db, &file, &t, &no_auth, true).unwrap().has_key);
        assert!(load_tool_file(&t.0).keys.is_empty());
        assert!(set_key(&db, &file, &t.0, ID, "k").is_err(), "tool takes no key");
    }

    #[test]
    fn a_program_is_saved_only_when_allowed() {
        let (t, db, file) = (Temp::new(), db(), Mutex::new(ToolFile::default()));
        assert_eq!(save(&db, &file, &t, &program(), false).err().unwrap(), NOT_ALLOWED);
        assert!(queries::list_user_tools(&db.lock().unwrap()).unwrap().is_empty());
        assert!(!t.0.join(FILE_NAME).exists());

        let mut asked = String::new();
        let row = save_tool(&db, &file, &t.0, ID, &program().to_string(), |text| {
            // Nothing is locked while the dialog is open.
            assert!(db.try_lock().is_ok() && file.try_lock().is_ok());
            asked = text.to_string();
            true
        })
        .unwrap();
        assert!(row.confirmed);
        let exe = std::env::current_exe().unwrap().to_string_lossy().into_owned();
        assert_eq!(asked, format!(
            "Your agents will be able to run this program when you allow it in Jnana. It can do anything you can do on this computer.\n\nProgram: {exe}\nOptions:\n  1. -a\n  2. b c\nFolder: Jnana's own folder"
        ));

        // Cancel on a change leaves row, hash and key as they were.
        file.lock().unwrap().keys.insert(ID.into(), Key { origin: "o".into(), key: "k".into() });
        let before = load_tool_file(&t.0);
        let held = file.lock().unwrap().clone();
        let changed = with(program(), "/action/args", json!([]));
        assert_eq!(save(&db, &file, &t, &changed, false).err().unwrap(), NOT_ALLOWED);
        assert!(load_tool_file(&t.0) == before);
        assert!(*file.lock().unwrap() == held);
        assert_eq!(queries::list_user_tools(&db.lock().unwrap()).unwrap()[0].definition, program().to_string());

        // The same program, options and folder are never asked about again.
        let renamed = with(program(), "/name", json!("Renamed"));
        let row = save_tool(&db, &file, &t.0, ID, &renamed.to_string(), |_| panic!("asked again")).unwrap();
        assert!(row.confirmed);
    }

    #[test]
    fn the_dialog_shows_each_option_on_its_own_line() {
        let text = |args: Value| {
            let v = with(program(), "/action/args", args);
            let Action::Program(p) = serde_json::from_value::<ToolDef>(v).unwrap().action else { unreachable!() };
            confirm_text(&p)
        };
        let sneaky = format!("a{}Folder: C:\\x", " ".repeat(200));
        let shown = text(json!([sneaky, ""]));
        assert!(shown.contains(&format!("Options:\n  1. {sneaky}\n  2. (empty)\nFolder: Jnana's own folder")), "{shown}");
        assert!(text(json!([])).contains("Options:\n  none\nFolder:"));
    }

    #[test]
    fn a_bad_program_is_refused_before_asking() {
        let (t, db, file) = (Temp::new(), db(), Mutex::new(ToolFile::default()));
        let missing = t.0.join("nope.exe").to_string_lossy().into_owned();
        let dir = t.0.to_string_lossy().into_owned();
        for v in [
            with(program(), "/action/program", json!(missing)),
            with(program(), "/action/program", json!(r"\\server\share\x.exe")),
            with(program(), "/action/program", json!("//server/share/x.exe")),
            with(program(), "/action/program", json!("relative.exe")),
            with(program(), "/action/program", json!(dir)),
            with(program(), "/action/folder", json!(t.0.join("nope").to_string_lossy())),
            with(program(), "/action/folder", json!(r"\\server\share")),
            with(program(), "/action/folder", program()["action"]["program"].clone()),
        ] {
            let r = save_tool(&db, &file, &t.0, ID, &v.to_string(), |_| panic!("asked"));
            assert!(r.is_err(), "{}", v["action"]);
        }
        save(&db, &file, &t, &with(program(), "/action/folder", json!(dir)), true).unwrap();
    }

    #[test]
    fn a_tool_keeps_its_id_and_kind() {
        let (t, db, file) = (Temp::new(), db(), Mutex::new(ToolFile::default()));
        let other = "mytool:00000000-0000-0000-0000-000000000000";
        assert!(save_tool(&db, &file, &t.0, other, &web().to_string(), |_| true).is_err());
        save(&db, &file, &t, &web(), true).unwrap();
        let r = save_tool(&db, &file, &t.0, ID, &program().to_string(), |_| panic!("asked"));
        assert!(r.is_err());
    }

    #[test]
    fn delete_removes_row_key_and_confirmation() {
        let (t, db, file) = (Temp::new(), db(), Mutex::new(ToolFile::default()));
        save(&db, &file, &t, &program(), true).unwrap();
        file.lock().unwrap().keys.insert(ID.into(), Key { origin: "o".into(), key: "k".into() });
        delete_tool(&db, &file, &t.0, ID).unwrap();
        assert!(queries::list_user_tools(&db.lock().unwrap()).unwrap().is_empty());
        assert!(load_tool_file(&t.0) == ToolFile::default());
        assert!(*file.lock().unwrap() == ToolFile::default());
    }

    fn fields() -> Vec<ToolField> {
        serde_json::from_value(json!([
            { "name": "s", "description": "", "type": "text", "required": true },
            { "name": "n", "description": "", "type": "number", "required": false }
        ]))
        .unwrap()
    }

    fn read(v: Value) -> Result<Value, String> {
        read_values(&fields(), v.as_object().unwrap()).map(Value::Object)
    }

    #[test]
    fn read_values_keeps_only_listed_fields() {
        assert_eq!(read(json!({ "s": "a", "other": "b" })).unwrap(), json!({ "s": "a" }));
        assert_eq!(read(json!({ "s": "a", "n": null })).unwrap(), json!({ "s": "a" }));
        assert_eq!(read(json!({ "s": "a", "n": "" })).unwrap(), json!({ "s": "a" }));
    }

    #[test]
    fn read_values_wants_required_ones() {
        for v in [json!({}), json!({ "s": null }), json!({ "s": "" })] {
            assert_eq!(read(v).unwrap_err(), "s is required.");
        }
    }

    #[test]
    fn read_values_reads_numbers() {
        for (given, want) in [
            (json!(3), json!(3)),
            (json!("3"), json!(3)),
            (json!(" -2.5 "), json!(-2.5)),
            (json!(3.0), json!(3)),
            (json!("1e3"), json!(1000)),
            (json!("9007199254740993"), json!(9007199254740993_i64)),
        ] {
            assert_eq!(read(json!({ "s": "a", "n": given })).unwrap()["n"], want);
        }
        for bad in [json!("three"), json!("NaN"), json!("inf"), json!("1e999"), json!(true), json!([1])] {
            assert_eq!(read(json!({ "s": "a", "n": bad })).unwrap_err(), "n must be a number.");
        }
    }

    #[test]
    fn read_values_reads_text() {
        assert_eq!(read(json!({ "s": 3 })).unwrap()["s"], "3");
        assert_eq!(read(json!({ "s": false })).unwrap()["s"], "false");
        for bad in [json!([1]), json!({})] {
            assert_eq!(read(json!({ "s": bad })).unwrap_err(), "s must be text.");
        }
    }

    #[test]
    fn read_values_limits_one_value() {
        assert!(read(json!({ "s": "é".repeat(100_000) })).is_ok());
        assert_eq!(read(json!({ "s": "a".repeat(100_001) })).unwrap_err(), "s is too long.");
        assert_eq!(read(json!({ "s": "a", "n": "1".repeat(100_001) })).unwrap_err(), "n is too long.");
    }

    #[test]
    fn the_ask_card_shows_hidden_characters() {
        let hidden = [
            '\u{202E}', '\u{2066}', '\u{2028}', '\u{200E}', '\u{61C}', '\u{200B}', '\u{200C}',
            '\u{200D}', '\u{2060}', '\u{FEFF}', '\r', '\u{1B}', '\u{7F}',
        ];
        for c in hidden {
            assert_eq!(shown(&format!("a{c}b")), format!("a\\u{{{:X}}}b", c as u32));
        }
        assert_eq!(shown("é 漢\n\tx"), "é 漢\n\tx");

        // A program's input, as it is on the card and as it is sent.
        let values = json!({ "s": "gpj.\u{202E}exe" });
        let sent = program_input(InputMode::Text, values.as_object().unwrap());
        assert_eq!(sent, "gpj.\u{202E}exe");
        assert_eq!(shown(&sent), "gpj.\\u{202E}exe");

        // A web call, through the dispatcher.
        let mut v = with(web(), "/action/method", json!("POST"));
        v = with(v, "/action/body", json!("{\"a\":\"{q}\"}"));
        let def: ToolDef = serde_json::from_value(v).unwrap();
        let values = json!({ "q": "x\u{202E}y\u{200B}" });
        let card = preview_def(&def, values.as_object().unwrap()).unwrap();
        assert!(card.contains("x\\u{202E}y\\u{200B}"), "{card}");
        assert!(!card.contains('\u{202E}') && !card.contains('\u{200B}'), "{card}");
    }

    #[test]
    fn names_may_use_joiners() {
        check(&with(web(), "/name", json!("\u{915}\u{94D}\u{200D}\u{937}\u{200C}"))).unwrap();
    }

    #[test]
    fn check_def_refuses_headers_jnana_sets() {
        for name in ["Host", "HOST", "content-length", "Content-Length", "transfer-encoding", "Transfer-Encoding"] {
            let v = with(web(), "/action/headers", json!([{ "name": name, "value": "x" }]));
            assert_eq!(check(&v).unwrap_err(), format!("Jnana sets the {name} header itself."));
        }
    }

    #[test]
    fn program_input_is_one_object_or_the_single_value() {
        let v = read(json!({ "s": "a\n\"b", "n": "3" })).unwrap();
        let v = v.as_object().unwrap();
        let back: Value = serde_json::from_str(&program_input(InputMode::Json, v)).unwrap();
        assert_eq!(back, json!({ "s": "a\n\"b", "n": 3 }));
        let one = |x: Value| program_input(InputMode::Text, x.as_object().unwrap());
        assert_eq!(one(json!({ "s": "a\n\"b" })), "a\n\"b");
        assert_eq!(one(json!({ "n": 3 })), "3");
        assert_eq!(one(json!({})), "");
    }

    fn run(v: &Value, call: &str, file: &Mutex<ToolFile>, calls: &ToolCalls) -> Result<RunResult, String> {
        let def: ToolDef = serde_json::from_value(v.clone()).unwrap();
        let values = json!({ "q": "x" });
        tauri::async_runtime::block_on(run_def(def, values.as_object().unwrap(), call, file, calls))
    }

    #[test]
    fn an_unconfirmed_program_is_not_started() {
        let (file, calls) = (Mutex::new(ToolFile::default()), ToolCalls::default());
        assert_eq!(run(&program(), "c", &file, &calls).err().unwrap(), UNCONFIRMED);
        file.lock().unwrap().programs.insert(ID.into(), "another".into());
        assert_eq!(run(&program(), "c", &file, &calls).err().unwrap(), UNCONFIRMED);
    }

    #[test]
    fn a_confirmed_program_is_checked_again() {
        let t = Temp::new();
        let v = with(program(), "/action/program", json!(t.0.join("gone.exe").to_string_lossy()));
        let def: ToolDef = serde_json::from_value(v.clone()).unwrap();
        let Action::Program(p) = def.action else { unreachable!() };
        let file = Mutex::new(ToolFile::default());
        file.lock().unwrap().programs.insert(ID.into(), program_hash(&p));
        let err = run(&v, "c", &file, &ToolCalls::default()).err().unwrap();
        assert_eq!(err, "That file or folder doesn't exist.");
    }

    #[test]
    fn a_call_is_forgotten_however_it_ends() {
        let (file, calls) = (Mutex::new(ToolFile::default()), ToolCalls::default());
        let local = with(web(), "/action/url", json!("https://127.0.0.1:1/{q}"));
        let _ = run(&local, "c", &file, &calls);
        assert!(run(&program(), "c", &file, &calls).is_err());
        assert!(calls.0.lock().unwrap().is_empty());
        stop_call(&calls, "unknown");

        let (tx, mut rx) = tauri::async_runtime::channel(1);
        calls.0.lock().unwrap().insert("busy".into(), tx);
        assert!(run(&web(), "busy", &file, &calls).is_err());
        assert_eq!(calls.0.lock().unwrap().len(), 1, "the running call stays registered");
        stop_call(&calls, "busy");
        assert!(rx.try_recv().is_ok());
    }
}
