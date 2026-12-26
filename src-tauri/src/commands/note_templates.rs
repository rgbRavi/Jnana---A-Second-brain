// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Note templates and the answers kept with notes made from them. Definitions are
// JSON owned by the frontend; templates hold no code.

use crate::commands::agent_runs::AgentDefRow;
use crate::db::{queries, DbState};
use serde::Serialize;
use serde_json::Value;
use tauri::{command, State};

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct NoteFieldsRow {
    pub note_id: String,
    pub template_id: String,
    pub answers: Value,
}

fn now_ms() -> i64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

#[command]
pub fn list_note_templates(state: State<'_, DbState>) -> Result<Vec<AgentDefRow>, String> {
    let conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    queries::list_note_templates(&conn).map_err(|e| format!("Failed to list templates: {}", e))
}

#[command]
pub fn save_note_template(
    state: State<'_, DbState>,
    template: AgentDefRow,
    renames: Vec<(String, String)>,
) -> Result<(), String> {
    let mut conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    queries::save_note_template(&mut conn, &template, &renames).map_err(|e| format!("Failed to save template: {}", e))
}

#[command]
pub fn delete_note_template(state: State<'_, DbState>, id: String) -> Result<(), String> {
    let conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    queries::delete_note_template(&conn, &id).map_err(|e| format!("Failed to delete template: {}", e))
}

#[command]
pub fn get_note_fields(state: State<'_, DbState>, note_id: String) -> Result<Option<NoteFieldsRow>, String> {
    let conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    queries::get_note_fields(&conn, &note_id).map_err(|e| format!("Failed to read answers: {}", e))
}

#[command]
pub fn list_note_fields(state: State<'_, DbState>) -> Result<Vec<NoteFieldsRow>, String> {
    let conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    queries::list_note_fields(&conn).map_err(|e| format!("Failed to read answers: {}", e))
}

#[command]
pub fn set_note_fields(
    state: State<'_, DbState>,
    note_id: String,
    template_id: String,
    answers: Value,
) -> Result<(), String> {
    let conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    queries::set_note_fields(&conn, &note_id, &template_id, &answers, now_ms())
        .map_err(|e| format!("Failed to save answers: {}", e))
}

#[command]
pub fn count_field_answers(
    state: State<'_, DbState>,
    template_id: String,
    keys: Vec<String>,
) -> Result<i64, String> {
    let conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    queries::count_field_answers(&conn, &template_id, &keys).map_err(|e| format!("Failed to count answers: {}", e))
}

#[command]
pub fn remove_field_answers(
    state: State<'_, DbState>,
    template_id: String,
    keys: Vec<String>,
) -> Result<(), String> {
    let mut conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    queries::remove_field_answers(&mut conn, &template_id, &keys).map_err(|e| format!("Failed to remove answers: {}", e))
}
