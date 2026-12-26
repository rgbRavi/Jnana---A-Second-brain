// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Agent review folders and staged notes. An agent's notes are created hidden
// (`staged_at` set) inside a review folder until the user approves them.

use crate::commands::folders::FolderRow;
use crate::commands::notes::Note;
use crate::db::{queries, DbState};
use serde::{Deserialize, Serialize};
use tauri::{command, State};

fn now_ms() -> i64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn notes(rows: Vec<crate::commands::notes::NoteRow>) -> Vec<Note> {
    rows.into_iter().map(Note::from_row).collect()
}

#[command]
pub fn create_review_folder(
    state: State<'_, DbState>,
    vault_id: String,
    name: String,
    run_id: String,
) -> Result<FolderRow, String> {
    let conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    let id = uuid::Uuid::new_v4().to_string();
    queries::create_review_folder(&conn, &id, &vault_id, &name, &run_id, now_ms())
        .map_err(|e| format!("Failed to create review folder: {}", e))
}

/// The template a staged note was written through, and its answers.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StagedFields {
    template_id: String,
    answers: serde_json::Value,
}

#[command]
pub fn create_staged_note(
    state: State<'_, DbState>,
    folder_id: String,
    title: String,
    content: String,
    tags: Vec<String>,
    kind: Option<String>,
    fields: Option<StagedFields>,
) -> Result<Note, String> {
    let mut conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    let id = uuid::Uuid::new_v4().to_string();
    let tags_json = serde_json::to_string(&tags).unwrap_or_else(|_| "[]".into());
    match fields {
        // Template notes are always plain markdown, so there is no `kind` to keep.
        Some(f) => queries::create_staged_note_with_fields(&mut conn, &id, &folder_id, &title, &content, &tags_json, &f.template_id, &f.answers, now_ms()),
        None => queries::create_staged_note(&conn, &id, &folder_id, &title, &content, &tags_json, kind.as_deref(), now_ms()),
    }
    .map(Note::from_row)
}

/// Non-note agent output (a flashcard deck, a canvas…) held in a review folder.
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct StagedItem {
    pub id: String,
    pub folder_id: String,
    pub kind: String,
    pub title: String,
    pub payload: String,
    pub created_at: i64,
}

#[command]
pub fn create_staged_item(
    state: State<'_, DbState>,
    folder_id: String,
    kind: String,
    title: String,
    payload: String,
) -> Result<StagedItem, String> {
    let conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    let id = uuid::Uuid::new_v4().to_string();
    queries::create_staged_item(&conn, &id, &folder_id, &kind, &title, &payload, now_ms())
}

#[command]
pub fn list_staged_items(state: State<'_, DbState>, folder_id: String) -> Result<Vec<StagedItem>, String> {
    let conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    queries::list_staged_items(&conn, &folder_id).map_err(|e| format!("Failed to list staged items: {}", e))
}

#[command]
pub fn delete_staged_item(state: State<'_, DbState>, id: String) -> Result<(), String> {
    let conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    queries::delete_staged_item(&conn, &id).map_err(|e| format!("Failed to delete item: {}", e))
}

#[command]
pub fn list_staged_notes(state: State<'_, DbState>, folder_id: String) -> Result<Vec<Note>, String> {
    let conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    queries::list_staged_notes(&conn, &folder_id)
        .map(notes)
        .map_err(|e| format!("Failed to list staged notes: {}", e))
}

#[command]
pub fn approve_review_folder(state: State<'_, DbState>, folder_id: String) -> Result<Vec<Note>, String> {
    let mut conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    queries::approve_review_folder(&mut conn, &folder_id)
        .map(notes)
        .map_err(|e| format!("Failed to approve review folder: {}", e))
}

#[command]
pub fn discard_staged_note(state: State<'_, DbState>, id: String) -> Result<(), String> {
    let conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    queries::discard_staged_note(&conn, &id, now_ms())
        .map_err(|e| format!("Failed to discard note: {}", e))
}

#[command]
pub fn discard_review_folder(state: State<'_, DbState>, folder_id: String) -> Result<usize, String> {
    let mut conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    queries::discard_review_folder(&mut conn, &folder_id, now_ms())
        .map_err(|e| format!("Failed to discard review folder: {}", e))
}

/// Startup sweep: discard review folders past their TTL. Returns how many were removed.
/// Also trashes staged notes that lost their folder (deleting a vault used to do that).
#[command]
pub fn expire_review_folders(state: State<'_, DbState>) -> Result<usize, String> {
    let mut conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    let now = now_ms();
    let ids = queries::expired_review_folder_ids(&conn, now)
        .map_err(|e| format!("Failed to list expired review folders: {}", e))?;
    let mut count = 0;
    for id in &ids {
        queries::discard_review_folder(&mut conn, id, now)
            .map_err(|e| format!("Failed to discard review folder: {}", e))?;
        count += 1;
    }
    queries::trash_orphaned_staged_notes(&conn, now)
        .map_err(|e| format!("Failed to recover staged notes: {}", e))?;
    Ok(count)
}

/// One background agent run. `steps` / `transcript` are JSON owned by the frontend.
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AgentRunRow {
    pub id: String,
    pub agent_id: String,
    pub vault_id: String,
    pub prompt: String,
    pub status: String,
    pub steps: String,
    pub transcript: String,
    pub answer: String,
    #[serde(default)]
    pub error: Option<String>,
    #[serde(default)]
    pub review_folder_id: Option<String>,
    pub step_count: i64,
    pub note_count: i64,
    pub created_at: i64,
    pub updated_at: i64,
    /// The chat this run belongs to (v26); null for Project 1 runs.
    #[serde(default)]
    pub conversation_id: Option<String>,
    /// JSON array of skill ids attached to the run (v26).
    #[serde(default = "empty_json_array")]
    pub skill_ids: String,
    /// The run that started this one (v27); null for runs started by a person.
    #[serde(default)]
    pub parent_run_id: Option<String>,
    /// True once a parent run is waiting on this run's answer (v27).
    #[serde(default)]
    pub waited_on: bool,
    /// Hand-off depth, 1 for a run a person started (v28).
    #[serde(default = "one")]
    pub depth: i64,
}

fn one() -> i64 {
    1
}

pub fn empty_json_array() -> String {
    "[]".into()
}

/// A user-defined agent; `definition` is JSON owned by the frontend.
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AgentDefRow {
    pub id: String,
    pub definition: String,
    pub created_at: i64,
    pub updated_at: i64,
}

/// One permission decision for an agent, valid only while its fingerprint matches.
/// `target` is `*` for the permission as a whole, or a named app/folder/agent.
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AgentPermissionRow {
    pub agent_id: String,
    pub permission_id: String,
    pub target: String,
    pub label: String,
    pub decision: String,
    pub fingerprint: String,
}

/// What the frontend sends per row; the agent and permission ride in the command args.
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct PermissionEntry {
    pub target: String,
    pub label: String,
    pub decision: String,
    pub fingerprint: String,
}

#[command]
pub fn list_agents(state: State<'_, DbState>) -> Result<Vec<AgentDefRow>, String> {
    let conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    queries::list_agents(&conn).map_err(|e| format!("Failed to list agents: {}", e))
}

#[command]
pub fn save_agent(state: State<'_, DbState>, agent: AgentDefRow) -> Result<(), String> {
    let conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    queries::upsert_agent(&conn, &agent).map_err(|e| format!("Failed to save agent: {}", e))
}

#[command]
pub fn delete_agent(state: State<'_, DbState>, id: String) -> Result<(), String> {
    let conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    queries::delete_agent(&conn, &id).map_err(|e| format!("Failed to delete agent: {}", e))
}

#[command]
pub fn list_agent_permissions(state: State<'_, DbState>) -> Result<Vec<AgentPermissionRow>, String> {
    let conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    queries::list_agent_permissions(&conn).map_err(|e| format!("Failed to list agent permissions: {}", e))
}

/// Replaces every row of one permission for one agent.
#[command]
pub fn set_agent_permissions(
    state: State<'_, DbState>,
    agent_id: String,
    permission_id: String,
    rows: Vec<PermissionEntry>,
) -> Result<(), String> {
    let mut conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    queries::set_agent_permissions(&mut conn, &agent_id, &permission_id, &rows)
        .map_err(|e| format!("Failed to set agent permissions: {}", e))
}

#[command]
pub fn save_agent_run(state: State<'_, DbState>, run: AgentRunRow) -> Result<(), String> {
    let conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    queries::upsert_agent_run(&conn, &run).map_err(|e| format!("Failed to save agent run: {}", e))
}

#[command]
pub fn list_agent_runs(state: State<'_, DbState>) -> Result<Vec<AgentRunRow>, String> {
    let conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    queries::list_agent_runs(&conn).map_err(|e| format!("Failed to list agent runs: {}", e))
}

#[command]
pub fn delete_agent_run(state: State<'_, DbState>, id: String) -> Result<(), String> {
    let conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    queries::delete_agent_run(&conn, &id).map_err(|e| format!("Failed to delete agent run: {}", e))
}

/// Startup sweep: runs left queued/running by a previous session become `interrupted`.
#[command]
pub fn mark_interrupted_runs(state: State<'_, DbState>) -> Result<usize, String> {
    let conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    queries::mark_interrupted_runs(&conn, now_ms())
        .map_err(|e| format!("Failed to mark interrupted runs: {}", e))
}
