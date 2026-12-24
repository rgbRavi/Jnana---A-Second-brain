// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

use crate::db::{queries, DbState};
use serde::{Deserialize, Serialize};
use tauri::{command, State};

/// A stored AI-chat conversation. `messages` and `scope` are JSON strings the
/// frontend (de)serializes — the union of message shapes differs per mode, so
/// they live as opaque JSON blobs here.
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ConversationRow {
    pub id: String,
    /// "focused" | "chat"
    pub mode: String,
    pub title: String,
    pub messages: String,
    pub scope: Option<String>,
    /// Owning project (AI Chat mode), or null.
    pub project_id: Option<String>,
    /// The vault this conversation belongs to (v16). Set on create.
    pub vault_id: String,
    /// JSON array of rule ids applied to this conversation (v21), or null.
    pub rule_ids: Option<String>,
    /// Per-conversation system prompt (v22), or null.
    #[serde(default)]
    pub system_prompt: Option<String>,
    /// Where a named-agent chat was started (read-only here; `set_conversation_agent` writes it).
    #[serde(default)]
    pub agent_source: Option<String>,
    #[serde(default)]
    pub agent_source_ref: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

/// Lightweight conversation summary for the history list (no message bodies).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversationMeta {
    pub id: String,
    pub mode: String,
    pub title: String,
    pub project_id: Option<String>,
    pub updated_at: i64,
    /// Named agent that started this chat (v26), or null.
    pub agent_id: Option<String>,
    /// "chat" | "note" | "folder" | "dashboard"
    pub agent_source: Option<String>,
    pub agent_source_ref: Option<String>,
}

/// Sets the agent columns only; `save_conversation` never touches them.
#[command]
pub fn set_conversation_agent(
    state: State<'_, DbState>,
    id: String,
    agent_id: String,
    source: String,
    source_ref: Option<String>,
) -> Result<(), String> {
    let conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    queries::set_conversation_agent(&conn, &id, &agent_id, &source, source_ref.as_deref())
        .map_err(|e| format!("Failed to set conversation agent: {}", e))
}

#[command]
pub fn list_conversations(
    state: State<'_, DbState>,
    mode: Option<String>,
    vault_id: Option<String>,
) -> Result<Vec<ConversationMeta>, String> {
    let conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    queries::list_conversations(&conn, mode.as_deref(), vault_id.as_deref())
        .map_err(|e| format!("Failed to list conversations: {}", e))
}

#[command]
pub fn get_conversation(state: State<'_, DbState>, id: String) -> Result<ConversationRow, String> {
    let conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    queries::fetch_conversation(&conn, &id)
        .map_err(|e| format!("Failed to fetch conversation: {}", e))
}

#[command]
pub fn save_conversation(state: State<'_, DbState>, conversation: ConversationRow) -> Result<(), String> {
    let conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    queries::upsert_conversation(&conn, &conversation)
        .map_err(|e| format!("Failed to save conversation: {}", e))
}

#[command]
pub fn delete_conversation(state: State<'_, DbState>, id: String) -> Result<(), String> {
    let conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    queries::delete_conversation(&conn, &id)
        .map_err(|e| format!("Failed to delete conversation: {}", e))
}

#[command]
pub fn rename_conversation(
    state: State<'_, DbState>,
    id: String,
    title: String,
    updated_at: i64,
) -> Result<(), String> {
    let conn = state.lock().map_err(|e| format!("DB lock error: {}", e))?;
    queries::rename_conversation(&conn, &id, &title, updated_at)
        .map_err(|e| format!("Failed to rename conversation: {}", e))
}
