// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

use crate::commands::agent_runs::{AgentDefRow, AgentPermissionRow, AgentRunRow, PermissionEntry, StagedItem};
use crate::commands::ai_rules::RuleRow;
use crate::commands::ai_workspace::{KnowledgeRow, PresetRow, ProjectRow};
use crate::commands::canvas::CanvasRow;
use crate::commands::folders::FolderRow;
use crate::commands::vaults::VaultRow;
use crate::commands::web::LinkPreview;
use crate::commands::workspaces::{WorkspaceNoteRow, WorkspaceRow};
use crate::commands::chat::{ConversationMeta, ConversationRow};
use crate::commands::media::RecentMediaRow;
use crate::commands::note_templates::NoteFieldsRow;
use crate::commands::notes::{NoteProgressRow, NoteRow};
use crate::commands::themes::ThemeRow;
use crate::commands::media_layout::MediaLayoutRow;
use rusqlite::{params, Connection, OptionalExtension, Result};

// ─── Notes ──────────────────────────────────────────────

pub fn insert_or_update_note(conn: &Connection, note: &NoteRow) -> Result<()> {
    // `folder_id` / `vault_id` / `kind` are set on INSERT (so a note can be created
    // directly into a folder/vault, or as a typed note) but deliberately NOT in the
    // ON CONFLICT branch — a plain note save must never move an existing note between
    // folders or vaults, nor change its type. Those moves go through
    // `set_note_folder` / `set_note_vault`; a note's `kind` is fixed at creation.
    conn.execute(
        "INSERT INTO notes (id, title, content, tags, created_at, updated_at, folder_id, vault_id, kind)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT(id) DO UPDATE SET
           title      = excluded.title,
           content    = excluded.content,
           tags       = excluded.tags,
           updated_at = excluded.updated_at",
        params![
            note.id,
            note.title,
            note.content,
            note.tags,
            note.created_at,
            note.updated_at,
            note.folder_id,
            note.vault_id,
            note.kind,
        ],
    )?;
    Ok(())
}

pub fn fetch_all_notes(conn: &Connection) -> Result<Vec<NoteRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, title, content, tags, created_at, updated_at, folder_id, vault_id, kind
         FROM notes WHERE deleted_at IS NULL AND staged_at IS NULL ORDER BY updated_at DESC",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(NoteRow {
            id:         row.get(0)?,
            title:      row.get(1)?,
            content:    row.get(2)?,
            tags:       row.get(3)?,
            created_at: row.get(4)?,
            updated_at: row.get(5)?,
            folder_id:  row.get(6)?,
            vault_id:   row.get(7)?,
            kind:       row.get(8)?,
        })
    })?;
    rows.collect()
}

pub fn fetch_note(conn: &Connection, id: &str) -> Result<NoteRow> {
    conn.query_row(
        "SELECT id, title, content, tags, created_at, updated_at, folder_id, vault_id, kind
         FROM notes WHERE id = ?1",
        params![id],
        |row| {
            Ok(NoteRow {
                id:         row.get(0)?,
                title:      row.get(1)?,
                content:    row.get(2)?,
                tags:       row.get(3)?,
                created_at: row.get(4)?,
                updated_at: row.get(5)?,
                folder_id:  row.get(6)?,
                vault_id:   row.get(7)?,
                kind:       row.get(8)?,
            })
        },
    )
}

/// Fetch all asset filenames associated with a note (from media_refs + inline content).
/// Used to clean up physical files before deleting a note.
pub fn fetch_asset_paths_for_note(conn: &Connection, note_id: &str) -> Result<Vec<String>> {
    let mut stmt = conn.prepare("SELECT path FROM media_refs WHERE note_id = ?1")?;
    let rows = stmt.query_map(params![note_id], |row| row.get(0))?;
    rows.collect()
}

pub fn remove_note(conn: &Connection, id: &str) -> Result<()> {
    // With PRAGMA foreign_keys = ON + ON DELETE CASCADE,
    // deleting the note automatically cleans up links, media_refs, and annotations.
    conn.execute("DELETE FROM notes WHERE id = ?1", params![id])?;
    Ok(())
}

// ─── Trash (soft-delete) ────────────────────────────────

/// Soft-delete: mark a note trashed. No-op if already trashed or missing.
pub fn trash_note(conn: &Connection, id: &str, at: i64) -> Result<()> {
    conn.execute(
        "UPDATE notes SET deleted_at = ?2 WHERE id = ?1 AND deleted_at IS NULL",
        params![id, at],
    )?;
    Ok(())
}

/// Convert a *blank* note to another note type (e.g. a plain note → canvas),
/// replacing its content with the type's starter content. Guarded to blank notes
/// so a conversion can never discard writing. Returns whether a row changed.
pub fn convert_blank_note_kind(
    conn: &Connection,
    id: &str,
    kind: Option<&str>,
    content: &str,
    at: i64,
) -> Result<bool> {
    let n = conn.execute(
        "UPDATE notes SET kind = ?2, content = ?3, updated_at = ?4
         WHERE id = ?1 AND TRIM(content) = ''",
        params![id, kind, content, at],
    )?;
    Ok(n > 0)
}

/// Restore a trashed note (clears deleted_at).
pub fn restore_note(conn: &Connection, id: &str) -> Result<()> {
    conn.execute("UPDATE notes SET deleted_at = NULL WHERE id = ?1", params![id])?;
    Ok(())
}

/// Trashed notes in one vault, newest-deleted first: (id, title, deleted_at).
pub fn fetch_trashed_notes(conn: &Connection, vault_id: &str) -> Result<Vec<(String, String, i64)>> {
    let mut stmt = conn.prepare(
        "SELECT id, title, deleted_at FROM notes
         WHERE deleted_at IS NOT NULL AND COALESCE(vault_id, 'vault-default') = ?1
         ORDER BY deleted_at DESC",
    )?;
    let rows = stmt.query_map(params![vault_id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
    rows.collect()
}

/// Trashed note ids in one vault (for Empty Trash).
pub fn fetch_trashed_ids(conn: &Connection, vault_id: &str) -> Result<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT id FROM notes
         WHERE deleted_at IS NOT NULL AND COALESCE(vault_id, 'vault-default') = ?1",
    )?;
    let rows = stmt.query_map(params![vault_id], |r| r.get(0))?;
    rows.collect()
}

/// Trashed note ids deleted before `cutoff` (for the retention sweep).
pub fn fetch_expired_trash_ids(conn: &Connection, cutoff: i64) -> Result<Vec<String>> {
    let mut stmt =
        conn.prepare("SELECT id FROM notes WHERE deleted_at IS NOT NULL AND deleted_at < ?1")?;
    let rows = stmt.query_map(params![cutoff], |r| r.get(0))?;
    rows.collect()
}

// ─── Links ──────────────────────────────────────────────

pub fn insert_link(conn: &Connection, from_id: &str, to_id: &str) -> Result<()> {
    conn.execute(
        "INSERT OR IGNORE INTO links (from_id, to_id) VALUES (?1, ?2)",
        params![from_id, to_id],
    )?;
    Ok(())
}

pub fn remove_link(conn: &Connection, from_id: &str, to_id: &str) -> Result<()> {
    conn.execute(
        "DELETE FROM links WHERE from_id = ?1 AND to_id = ?2",
        params![from_id, to_id],
    )?;
    Ok(())
}

/// Diff-and-apply the outbound wikilinks for one note, entirely in SQLite —
/// one IPC round-trip instead of pulling every note + link into the WebView.
///
/// `titles` are the `[[wikilink]]` targets found in the note content, matched
/// case-insensitively against note titles (Unicode-aware lowering happens here
/// in Rust because SQLite's LOWER() only handles ASCII). Inbound links from
/// other notes are untouched. Returns the (added, removed) target note ids so
/// the frontend can emit its link events.
pub fn sync_links_for_note(
    conn: &mut Connection,
    note_id: &str,
    titles: &[String],
) -> Result<(Vec<String>, Vec<String>)> {
    use std::collections::HashSet;

    let wanted: HashSet<String> = titles.iter().map(|t| t.trim().to_lowercase()).collect();

    let tx = conn.transaction()?;

    // Resolve wikilink titles → note ids (skipping self-links). Only live notes in
    // the linking note's own vault are candidates — vaults are separate worlds, so
    // a same-titled note elsewhere (or in Trash) never becomes a link target.
    let mut target_ids: HashSet<String> = HashSet::new();
    {
        let mut stmt = tx.prepare(
            "SELECT id, title FROM notes
             WHERE deleted_at IS NULL AND staged_at IS NULL
               AND COALESCE(vault_id, 'vault-default') =
                   (SELECT COALESCE(vault_id, 'vault-default') FROM notes WHERE id = ?1)",
        )?;
        let rows = stmt.query_map(params![note_id], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })?;
        for row in rows {
            let (id, title) = row?;
            if id != note_id && wanted.contains(&title.trim().to_lowercase()) {
                target_ids.insert(id);
            }
        }
    }

    let outbound: HashSet<String> = {
        let mut stmt = tx.prepare("SELECT to_id FROM links WHERE from_id = ?1")?;
        let rows = stmt.query_map(params![note_id], |row| row.get(0))?;
        rows.collect::<Result<_>>()?
    };

    let added: Vec<String> = target_ids.difference(&outbound).cloned().collect();
    let removed: Vec<String> = outbound.difference(&target_ids).cloned().collect();

    for to_id in &added {
        tx.execute(
            "INSERT OR IGNORE INTO links (from_id, to_id) VALUES (?1, ?2)",
            params![note_id, to_id],
        )?;
    }
    for to_id in &removed {
        tx.execute(
            "DELETE FROM links WHERE from_id = ?1 AND to_id = ?2",
            params![note_id, to_id],
        )?;
    }

    tx.commit()?;
    Ok((added, removed))
}

pub fn fetch_links_for_note(conn: &Connection, note_id: &str) -> Result<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT to_id FROM links WHERE from_id = ?1
         UNION
         SELECT from_id FROM links WHERE to_id = ?1",
    )?;
    let rows = stmt.query_map(params![note_id], |row| row.get(0))?;
    rows.collect()
}

pub fn fetch_all_links(conn: &Connection) -> Result<Vec<(String, String)>> {
    let mut stmt = conn.prepare("SELECT from_id, to_id FROM links")?;
    let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
    rows.collect()
}

// ─── Conversations (AI chat history) ────────────────────

pub fn upsert_conversation(conn: &Connection, c: &ConversationRow) -> Result<()> {
    conn.execute(
        "INSERT INTO conversations (id, mode, title, messages, scope, project_id, vault_id, rule_ids, system_prompt, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
         ON CONFLICT(id) DO UPDATE SET
           title         = excluded.title,
           messages      = excluded.messages,
           scope         = excluded.scope,
           project_id    = excluded.project_id,
           rule_ids      = excluded.rule_ids,
           system_prompt = excluded.system_prompt,
           updated_at    = excluded.updated_at",
        params![c.id, c.mode, c.title, c.messages, c.scope, c.project_id, c.vault_id, c.rule_ids, c.system_prompt, c.created_at, c.updated_at],
    )?;
    Ok(())
}

pub fn fetch_conversation(conn: &Connection, id: &str) -> Result<ConversationRow> {
    conn.query_row(
        "SELECT id, mode, title, messages, scope, project_id, vault_id, rule_ids, system_prompt, created_at, updated_at, agent_source, agent_source_ref
         FROM conversations WHERE id = ?1",
        params![id],
        |row| {
            Ok(ConversationRow {
                id: row.get(0)?,
                mode: row.get(1)?,
                title: row.get(2)?,
                messages: row.get(3)?,
                scope: row.get(4)?,
                project_id: row.get(5)?,
                vault_id: row.get(6)?,
                rule_ids: row.get(7)?,
                system_prompt: row.get(8)?,
                created_at: row.get(9)?,
                updated_at: row.get(10)?,
                agent_source: row.get(11)?,
                agent_source_ref: row.get(12)?,
            })
        },
    )
}

pub fn list_conversations(
    conn: &Connection,
    mode: Option<&str>,
    vault_id: Option<&str>,
) -> Result<Vec<ConversationMeta>> {
    let to_meta = |row: &rusqlite::Row| {
        Ok(ConversationMeta {
            id: row.get(0)?,
            mode: row.get(1)?,
            title: row.get(2)?,
            project_id: row.get(3)?,
            updated_at: row.get(4)?,
            agent_id: row.get(5)?,
            agent_source: row.get(6)?,
            agent_source_ref: row.get(7)?,
        })
    };
    // Chat history is per-vault (v16); a null vault_id lists across all vaults.
    match (mode, vault_id) {
        (Some(m), Some(v)) => {
            let mut stmt = conn.prepare(
                "SELECT id, mode, title, project_id, updated_at, agent_id, agent_source, agent_source_ref FROM conversations
                 WHERE mode = ?1 AND vault_id = ?2 ORDER BY updated_at DESC",
            )?;
            let rows = stmt.query_map(params![m, v], to_meta)?;
            rows.collect()
        }
        (Some(m), None) => {
            let mut stmt = conn.prepare(
                "SELECT id, mode, title, project_id, updated_at, agent_id, agent_source, agent_source_ref FROM conversations
                 WHERE mode = ?1 ORDER BY updated_at DESC",
            )?;
            let rows = stmt.query_map(params![m], to_meta)?;
            rows.collect()
        }
        (None, Some(v)) => {
            let mut stmt = conn.prepare(
                "SELECT id, mode, title, project_id, updated_at, agent_id, agent_source, agent_source_ref FROM conversations
                 WHERE vault_id = ?1 ORDER BY updated_at DESC",
            )?;
            let rows = stmt.query_map(params![v], to_meta)?;
            rows.collect()
        }
        (None, None) => {
            let mut stmt = conn.prepare(
                "SELECT id, mode, title, project_id, updated_at, agent_id, agent_source, agent_source_ref FROM conversations ORDER BY updated_at DESC",
            )?;
            let rows = stmt.query_map([], to_meta)?;
            rows.collect()
        }
    }
}

/// Sets only the agent columns, so `upsert_conversation` can't clobber them.
pub fn set_conversation_agent(
    conn: &Connection,
    id: &str,
    agent_id: &str,
    source: &str,
    source_ref: Option<&str>,
) -> Result<()> {
    conn.execute(
        "UPDATE conversations SET agent_id = ?2, agent_source = ?3, agent_source_ref = ?4 WHERE id = ?1",
        params![id, agent_id, source, source_ref],
    )?;
    Ok(())
}

pub fn delete_conversation(conn: &Connection, id: &str) -> Result<()> {
    conn.execute("DELETE FROM conversations WHERE id = ?1", params![id])?;
    Ok(())
}

pub fn rename_conversation(conn: &Connection, id: &str, title: &str, updated_at: i64) -> Result<()> {
    conn.execute(
        "UPDATE conversations SET title = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, title, updated_at],
    )?;
    Ok(())
}

// ─── Adaptive rules ──────────────────────────────────────

pub fn list_rules(conn: &Connection, vault_id: &str) -> Result<Vec<RuleRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, vault_id, name, text, critical, created_at FROM ai_rules WHERE vault_id = ?1 ORDER BY created_at",
    )?;
    let rows = stmt.query_map(params![vault_id], |row| {
        Ok(RuleRow {
            id: row.get(0)?,
            vault_id: row.get(1)?,
            name: row.get(2)?,
            text: row.get(3)?,
            critical: row.get::<_, i64>(4)? != 0,
            created_at: row.get(5)?,
        })
    })?;
    rows.collect()
}

pub fn save_rule(conn: &Connection, r: &RuleRow) -> Result<()> {
    conn.execute(
        "INSERT INTO ai_rules (id, vault_id, name, text, critical, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, text = excluded.text, critical = excluded.critical",
        params![r.id, r.vault_id, r.name, r.text, r.critical as i64, r.created_at],
    )?;
    Ok(())
}

pub fn delete_rule(conn: &Connection, id: &str) -> Result<()> {
    conn.execute("DELETE FROM ai_rules WHERE id = ?1", params![id])?;
    Ok(())
}

pub fn list_project_rules(conn: &Connection, project_id: &str) -> Result<Vec<String>> {
    let mut stmt = conn.prepare("SELECT rule_id FROM ai_project_rules WHERE project_id = ?1")?;
    let rows = stmt.query_map(params![project_id], |row| row.get(0))?;
    rows.collect()
}

pub fn set_project_rules(conn: &Connection, project_id: &str, rule_ids: &[String]) -> Result<()> {
    conn.execute("DELETE FROM ai_project_rules WHERE project_id = ?1", params![project_id])?;
    for rid in rule_ids {
        conn.execute(
            "INSERT OR IGNORE INTO ai_project_rules (project_id, rule_id) VALUES (?1, ?2)",
            params![project_id, rid],
        )?;
    }
    Ok(())
}

// ─── AI presets (Styles & Skills) ───────────────────────

pub fn list_presets(conn: &Connection, kind: &str) -> Result<Vec<PresetRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, kind, name, description, body, created_at, updated_at, agents
         FROM ai_presets WHERE kind = ?1 ORDER BY name COLLATE NOCASE",
    )?;
    let rows = stmt.query_map(params![kind], |row| {
        Ok(PresetRow {
            id: row.get(0)?,
            kind: row.get(1)?,
            name: row.get(2)?,
            description: row.get(3)?,
            body: row.get(4)?,
            created_at: row.get(5)?,
            updated_at: row.get(6)?,
            agents: row.get(7)?,
        })
    })?;
    rows.collect()
}

pub fn upsert_preset(conn: &Connection, p: &PresetRow) -> Result<()> {
    conn.execute(
        "INSERT INTO ai_presets (id, kind, name, description, body, created_at, updated_at, agents)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(id) DO UPDATE SET
           name        = excluded.name,
           description = excluded.description,
           body        = excluded.body,
           agents      = excluded.agents,
           updated_at  = excluded.updated_at",
        params![p.id, p.kind, p.name, p.description, p.body, p.created_at, p.updated_at, p.agents],
    )?;
    Ok(())
}

pub fn delete_preset(conn: &Connection, id: &str) -> Result<()> {
    conn.execute("DELETE FROM ai_presets WHERE id = ?1", params![id])?;
    Ok(())
}

// ─── AI projects + knowledge ────────────────────────────

pub fn list_projects(conn: &Connection) -> Result<Vec<ProjectRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, description, instructions, created_at, updated_at, color, vault_id
         FROM ai_projects ORDER BY updated_at DESC",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(ProjectRow {
            id: row.get(0)?,
            name: row.get(1)?,
            description: row.get(2)?,
            instructions: row.get(3)?,
            created_at: row.get(4)?,
            updated_at: row.get(5)?,
            color: row.get(6)?,
            vault_id: row.get(7)?,
        })
    })?;
    rows.collect()
}

pub fn upsert_project(conn: &Connection, p: &ProjectRow) -> Result<()> {
    conn.execute(
        "INSERT INTO ai_projects (id, name, description, instructions, created_at, updated_at, color, vault_id)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(id) DO UPDATE SET
           name         = excluded.name,
           description  = excluded.description,
           instructions = excluded.instructions,
           updated_at   = excluded.updated_at,
           color        = excluded.color",
        params![p.id, p.name, p.description, p.instructions, p.created_at, p.updated_at, p.color, p.vault_id],
    )?;
    Ok(())
}

pub fn delete_project(conn: &Connection, id: &str) -> Result<()> {
    // Knowledge rows cascade; detach any conversations that belonged to it.
    conn.execute("UPDATE conversations SET project_id = NULL WHERE project_id = ?1", params![id])?;
    conn.execute("DELETE FROM ai_projects WHERE id = ?1", params![id])?;
    Ok(())
}

pub fn list_project_knowledge(conn: &Connection, project_id: &str) -> Result<Vec<KnowledgeRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, project_id, kind, ref_id, label, created_at
         FROM ai_project_knowledge WHERE project_id = ?1 ORDER BY created_at",
    )?;
    let rows = stmt.query_map(params![project_id], |row| {
        Ok(KnowledgeRow {
            id: row.get(0)?,
            project_id: row.get(1)?,
            kind: row.get(2)?,
            ref_id: row.get(3)?,
            label: row.get(4)?,
            created_at: row.get(5)?,
        })
    })?;
    rows.collect()
}

pub fn insert_project_knowledge(conn: &Connection, k: &KnowledgeRow) -> Result<()> {
    conn.execute(
        "INSERT OR REPLACE INTO ai_project_knowledge (id, project_id, kind, ref_id, label, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![k.id, k.project_id, k.kind, k.ref_id, k.label, k.created_at],
    )?;
    Ok(())
}

pub fn delete_project_knowledge(conn: &Connection, id: &str) -> Result<()> {
    conn.execute("DELETE FROM ai_project_knowledge WHERE id = ?1", params![id])?;
    Ok(())
}

// ─── Workspaces ─────────────────────────────────────────

pub fn list_workspaces(conn: &Connection) -> Result<Vec<WorkspaceRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, icon, color, description, vault_id, created_at, updated_at, archived_at, template
         FROM workspaces ORDER BY updated_at DESC",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(WorkspaceRow {
            id: row.get(0)?,
            name: row.get(1)?,
            icon: row.get(2)?,
            color: row.get(3)?,
            description: row.get(4)?,
            vault_id: row.get(5)?,
            created_at: row.get(6)?,
            updated_at: row.get(7)?,
            archived_at: row.get(8)?,
            template: row.get(9)?,
        })
    })?;
    rows.collect()
}

pub fn upsert_workspace(conn: &Connection, w: &WorkspaceRow) -> Result<()> {
    conn.execute(
        "INSERT INTO workspaces (id, name, icon, color, description, vault_id, created_at, updated_at, archived_at, template)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
         ON CONFLICT(id) DO UPDATE SET
           name        = excluded.name,
           icon        = excluded.icon,
           color       = excluded.color,
           description = excluded.description,
           updated_at  = excluded.updated_at,
           archived_at = excluded.archived_at",
        params![w.id, w.name, w.icon, w.color, w.description, w.vault_id, w.created_at, w.updated_at, w.archived_at, w.template],
    )?;
    Ok(())
}

pub fn delete_workspace(conn: &Connection, id: &str) -> Result<()> {
    // Junctions (workspace_notes) cascade; notes are untouched.
    conn.execute("DELETE FROM workspaces WHERE id = ?1", params![id])?;
    Ok(())
}

pub fn list_workspace_notes(conn: &Connection, workspace_id: &str) -> Result<Vec<WorkspaceNoteRow>> {
    let mut stmt = conn.prepare(
        "SELECT note_id, pinned FROM workspace_notes
         WHERE workspace_id = ?1 ORDER BY added_at DESC",
    )?;
    let rows = stmt.query_map(params![workspace_id], |row| {
        Ok(WorkspaceNoteRow {
            note_id: row.get(0)?,
            pinned: row.get::<_, i64>(1)? != 0,
        })
    })?;
    rows.collect()
}

pub fn add_workspace_note(conn: &Connection, workspace_id: &str, note_id: &str, now: i64) -> Result<()> {
    conn.execute(
        "INSERT OR IGNORE INTO workspace_notes (workspace_id, note_id, pinned, added_at)
         VALUES (?1, ?2, 0, ?3)",
        params![workspace_id, note_id, now],
    )?;
    Ok(())
}

pub fn remove_workspace_note(conn: &Connection, workspace_id: &str, note_id: &str) -> Result<()> {
    conn.execute(
        "DELETE FROM workspace_notes WHERE workspace_id = ?1 AND note_id = ?2",
        params![workspace_id, note_id],
    )?;
    Ok(())
}

pub fn set_workspace_note_pinned(
    conn: &Connection,
    workspace_id: &str,
    note_id: &str,
    pinned: bool,
) -> Result<()> {
    conn.execute(
        "UPDATE workspace_notes SET pinned = ?3 WHERE workspace_id = ?1 AND note_id = ?2",
        params![workspace_id, note_id, pinned as i64],
    )?;
    Ok(())
}

pub fn list_note_workspace_ids(conn: &Connection, note_id: &str) -> Result<Vec<String>> {
    let mut stmt = conn.prepare("SELECT workspace_id FROM workspace_notes WHERE note_id = ?1")?;
    let rows = stmt.query_map(params![note_id], |row| row.get(0))?;
    rows.collect()
}

pub fn workspace_note_counts(conn: &Connection) -> Result<Vec<(String, i64)>> {
    let mut stmt =
        conn.prepare("SELECT workspace_id, COUNT(*) FROM workspace_notes GROUP BY workspace_id")?;
    let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
    rows.collect()
}

// ─── Folders (virtual tree / vault) ─────────────────────

pub fn list_folders(conn: &Connection) -> Result<Vec<FolderRow>> {
    // Whole tree in one shot — it's tiny; the UI builds the adjacency list.
    // Ordered so siblings come out in manual `position`, then name as a
    // deterministic tie-break.
    let mut stmt = conn.prepare(
        "SELECT id, parent_id, name, position, vault_id, created_at, updated_at,
                review_expires_at, agent_run_id
         FROM folders ORDER BY position, name COLLATE NOCASE",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(FolderRow {
            id: row.get(0)?,
            parent_id: row.get(1)?,
            name: row.get(2)?,
            position: row.get(3)?,
            vault_id: row.get(4)?,
            created_at: row.get(5)?,
            updated_at: row.get(6)?,
            review_expires_at: row.get(7)?,
            agent_run_id: row.get(8)?,
        })
    })?;
    rows.collect()
}

// ─── Agent review folders + staged notes ────────────────

/// How long an unapproved review folder lives before it is discarded (15 days).
pub const REVIEW_TTL_MS: i64 = 15 * 86_400_000;

/// A top-level folder holding an agent run's staged notes until the user approves.
pub fn create_review_folder(
    conn: &Connection,
    id: &str,
    vault_id: &str,
    name: &str,
    run_id: &str,
    now: i64,
) -> Result<FolderRow> {
    let expires = now + REVIEW_TTL_MS;
    conn.execute(
        "INSERT INTO folders (id, parent_id, name, position, vault_id, created_at, updated_at,
                              review_expires_at, agent_run_id)
         VALUES (?1, NULL, ?2, ?3, ?4, ?3, ?3, ?5, ?6)",
        params![id, name, now, vault_id, expires, run_id],
    )?;
    Ok(FolderRow {
        id: id.into(),
        parent_id: None,
        name: name.into(),
        position: now,
        vault_id: vault_id.into(),
        created_at: now,
        updated_at: now,
        review_expires_at: Some(expires),
        agent_run_id: Some(run_id.into()),
    })
}

/// A staged note made through a template: the note and its answers, or neither.
pub fn create_staged_note_with_fields(
    conn: &mut Connection,
    id: &str,
    folder_id: &str,
    title: &str,
    content: &str,
    tags_json: &str,
    template_id: &str,
    answers: &serde_json::Value,
    now: i64,
) -> std::result::Result<NoteRow, String> {
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let row = create_staged_note(&tx, id, folder_id, title, content, tags_json, None, now)?;
    set_note_fields(&tx, id, template_id, answers, now).map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(row)
}

/// Insert a staged (hidden until approved) note into a review folder. The vault
/// comes from the folder. The `Err` string is shown to the model.
pub fn create_staged_note(
    conn: &Connection,
    id: &str,
    folder_id: &str,
    title: &str,
    content: &str,
    tags_json: &str,
    kind: Option<&str>,
    now: i64,
) -> std::result::Result<NoteRow, String> {
    let gone = "The review folder no longer exists, so the note was not created.".to_string();
    let vault_id: String = conn
        .query_row(
            "SELECT vault_id FROM folders WHERE id = ?1 AND review_expires_at IS NOT NULL",
            params![folder_id],
            |r| r.get(0),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .ok_or(gone)?;

    let wanted = title.trim().to_lowercase();
    let taken = {
        let mut stmt = conn
            .prepare(
                "SELECT title FROM notes
                 WHERE deleted_at IS NULL
                   AND ((staged_at IS NULL AND COALESCE(vault_id, 'vault-default') = ?1)
                        OR (staged_at IS NOT NULL AND folder_id = ?2))",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![vault_id, folder_id], |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        let mut hit = false;
        for t in rows {
            if t.map_err(|e| e.to_string())?.trim().to_lowercase() == wanted {
                hit = true;
                break;
            }
        }
        hit
    };
    if taken {
        return Err(format!(
            "A note titled \"{title}\" already exists. Pick a different title, or link to it with [[{title}]]."
        ));
    }

    conn.execute(
        "INSERT INTO notes (id, title, content, tags, created_at, updated_at, folder_id, vault_id, staged_at, kind)
         VALUES (?1, ?2, ?3, ?4, ?5, ?5, ?6, ?7, ?5, ?8)",
        params![id, title, content, tags_json, now, folder_id, vault_id, kind],
    )
    .map_err(|e| format!("Failed to create note: {e}"))?;
    fetch_note(conn, id).map_err(|e| e.to_string())
}

pub fn list_staged_notes(conn: &Connection, folder_id: &str) -> Result<Vec<NoteRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, title, content, tags, created_at, updated_at, folder_id, vault_id, kind
         FROM notes WHERE folder_id = ?1 AND staged_at IS NOT NULL AND deleted_at IS NULL
         ORDER BY created_at",
    )?;
    let rows = stmt.query_map(params![folder_id], |row| {
        Ok(NoteRow {
            id: row.get(0)?,
            title: row.get(1)?,
            content: row.get(2)?,
            tags: row.get(3)?,
            created_at: row.get(4)?,
            updated_at: row.get(5)?,
            folder_id: row.get(6)?,
            vault_id: row.get(7)?,
            kind: row.get(8)?,
        })
    })?;
    rows.collect()
}

/// Make the folder's staged notes live and the folder an ordinary one, atomically.
pub fn approve_review_folder(conn: &mut Connection, folder_id: &str) -> Result<Vec<NoteRow>> {
    let tx = conn.transaction()?;
    let approved = list_staged_notes(&tx, folder_id)?;
    tx.execute(
        "UPDATE notes SET staged_at = NULL
         WHERE folder_id = ?1 AND staged_at IS NOT NULL AND deleted_at IS NULL",
        params![folder_id],
    )?;
    // Nothing approved into it: remove the folder rather than leave an empty one. Anything the
    // user filed there themselves (notes, sub-folders) keeps it.
    let removed = approved.is_empty()
        && tx.execute(
            "DELETE FROM folders WHERE id = ?1 AND review_expires_at IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM notes WHERE folder_id = ?1 AND deleted_at IS NULL)
             AND NOT EXISTS (SELECT 1 FROM folders WHERE parent_id = ?1)
             AND NOT EXISTS (SELECT 1 FROM staged_items WHERE folder_id = ?1)",
            params![folder_id],
        )? > 0;
    if !removed {
        tx.execute(
            "UPDATE folders SET review_expires_at = NULL WHERE id = ?1",
            params![folder_id],
        )?;
    }
    tx.commit()?;
    Ok(approved)
}

/// Trash a staged note. Clearing `staged_at` means a Trash restore yields a normal note.
pub fn discard_staged_note(conn: &Connection, id: &str, now: i64) -> Result<()> {
    conn.execute(
        "UPDATE notes SET deleted_at = ?2, staged_at = NULL WHERE id = ?1 AND staged_at IS NOT NULL",
        params![id, now],
    )?;
    Ok(())
}

/// Trash every staged note in the folder, delete the folder, return the note count.
pub fn discard_review_folder(conn: &mut Connection, folder_id: &str, now: i64) -> Result<usize> {
    let tx = conn.transaction()?;
    let n = tx.execute(
        "UPDATE notes SET deleted_at = ?2, staged_at = NULL
         WHERE folder_id = ?1 AND staged_at IS NOT NULL AND deleted_at IS NULL",
        params![folder_id, now],
    )?;
    tx.execute("DELETE FROM staged_items WHERE folder_id = ?1", params![folder_id])?;
    tx.execute("DELETE FROM folders WHERE id = ?1", params![folder_id])?;
    tx.commit()?;
    Ok(n)
}

/// Insert a staged item (non-note agent output) into a review folder. No title-clash rule.
pub fn create_staged_item(
    conn: &Connection,
    id: &str,
    folder_id: &str,
    kind: &str,
    title: &str,
    payload: &str,
    now: i64,
) -> std::result::Result<StagedItem, String> {
    let live: bool = conn
        .query_row(
            "SELECT 1 FROM folders WHERE id = ?1 AND review_expires_at IS NOT NULL",
            params![folder_id],
            |_| Ok(true),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .unwrap_or(false);
    if !live {
        return Err("The review folder no longer exists, so the item was not created.".into());
    }
    conn.execute(
        "INSERT INTO staged_items (id, folder_id, kind, title, payload, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![id, folder_id, kind, title, payload, now],
    )
    .map_err(|e| format!("Failed to create item: {e}"))?;
    Ok(StagedItem {
        id: id.into(),
        folder_id: folder_id.into(),
        kind: kind.into(),
        title: title.into(),
        payload: payload.into(),
        created_at: now,
    })
}

pub fn list_staged_items(conn: &Connection, folder_id: &str) -> Result<Vec<StagedItem>> {
    let mut stmt = conn.prepare(
        "SELECT id, folder_id, kind, title, payload, created_at
         FROM staged_items WHERE folder_id = ?1 ORDER BY created_at, rowid",
    )?;
    let rows = stmt.query_map(params![folder_id], |r| {
        Ok(StagedItem {
            id: r.get(0)?,
            folder_id: r.get(1)?,
            kind: r.get(2)?,
            title: r.get(3)?,
            payload: r.get(4)?,
            created_at: r.get(5)?,
        })
    })?;
    rows.collect()
}

pub fn delete_staged_item(conn: &Connection, id: &str) -> Result<()> {
    conn.execute("DELETE FROM staged_items WHERE id = ?1", params![id])?;
    Ok(())
}

/// Trash staged notes whose review folder is gone: nothing lists them, so they'd stay hidden forever.
pub fn trash_orphaned_staged_notes(conn: &Connection, now: i64) -> Result<usize> {
    conn.execute(
        "UPDATE notes SET deleted_at = ?1, staged_at = NULL
         WHERE staged_at IS NOT NULL AND deleted_at IS NULL AND folder_id IS NULL",
        params![now],
    )
}

pub fn expired_review_folder_ids(conn: &Connection, now: i64) -> Result<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT id FROM folders WHERE review_expires_at IS NOT NULL AND review_expires_at < ?1",
    )?;
    let rows = stmt.query_map(params![now], |r| r.get(0))?;
    rows.collect()
}

// ── Agent runs ──────────────────────────────────────────────────────────────

pub fn upsert_agent_run(conn: &Connection, r: &AgentRunRow) -> Result<()> {
    conn.execute(
        "INSERT INTO agent_runs (id, agent_id, vault_id, prompt, status, steps, transcript, answer,
                                 error, review_folder_id, step_count, note_count, created_at, updated_at,
                                 conversation_id, skill_ids, parent_run_id, waited_on, depth)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)
         ON CONFLICT(id) DO UPDATE SET
           prompt           = excluded.prompt,
           status           = excluded.status,
           steps            = excluded.steps,
           transcript       = excluded.transcript,
           answer           = excluded.answer,
           error            = excluded.error,
           review_folder_id = excluded.review_folder_id,
           step_count       = excluded.step_count,
           note_count       = excluded.note_count,
           conversation_id  = excluded.conversation_id,
           skill_ids        = excluded.skill_ids,
           parent_run_id    = excluded.parent_run_id,
           waited_on        = excluded.waited_on,
           depth            = excluded.depth,
           updated_at       = excluded.updated_at",
        params![
            r.id, r.agent_id, r.vault_id, r.prompt, r.status, r.steps, r.transcript, r.answer,
            r.error, r.review_folder_id, r.step_count, r.note_count, r.created_at, r.updated_at,
            r.conversation_id, r.skill_ids, r.parent_run_id, r.waited_on, r.depth
        ],
    )?;
    Ok(())
}

pub fn list_agent_runs(conn: &Connection) -> Result<Vec<AgentRunRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, agent_id, vault_id, prompt, status, steps,
                CASE WHEN status = 'interrupted' THEN transcript ELSE '[]' END,
                answer, error, review_folder_id, step_count, note_count, created_at, updated_at,
                conversation_id, skill_ids, parent_run_id, waited_on, depth
         FROM agent_runs ORDER BY created_at DESC",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(AgentRunRow {
            id: r.get(0)?,
            agent_id: r.get(1)?,
            vault_id: r.get(2)?,
            prompt: r.get(3)?,
            status: r.get(4)?,
            steps: r.get(5)?,
            transcript: r.get(6)?,
            answer: r.get(7)?,
            error: r.get(8)?,
            review_folder_id: r.get(9)?,
            step_count: r.get(10)?,
            note_count: r.get(11)?,
            created_at: r.get(12)?,
            updated_at: r.get(13)?,
            conversation_id: r.get(14)?,
            skill_ids: r.get(15)?,
            parent_run_id: r.get(16)?,
            waited_on: r.get(17)?,
            depth: r.get(18)?,
        })
    })?;
    rows.collect()
}

pub fn delete_agent_run(conn: &Connection, id: &str) -> Result<()> {
    conn.execute("DELETE FROM agent_runs WHERE id = ?1", params![id])?;
    Ok(())
}

// ── User agents + grants ────────────────────────────────────────────────────

pub fn list_agents(conn: &Connection) -> Result<Vec<AgentDefRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, definition, created_at, updated_at FROM ai_agents ORDER BY created_at",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(AgentDefRow { id: r.get(0)?, definition: r.get(1)?, created_at: r.get(2)?, updated_at: r.get(3)? })
    })?;
    rows.collect()
}

pub fn upsert_agent(conn: &Connection, a: &AgentDefRow) -> Result<()> {
    conn.execute(
        "INSERT INTO ai_agents (id, definition, created_at, updated_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(id) DO UPDATE SET definition = excluded.definition, updated_at = excluded.updated_at",
        params![a.id, a.definition, a.created_at, a.updated_at],
    )?;
    Ok(())
}

/// Deletes the agent and its permission rows.
pub fn delete_agent(conn: &Connection, id: &str) -> Result<()> {
    conn.execute("DELETE FROM agent_permissions WHERE agent_id = ?1", params![id])?;
    conn.execute("DELETE FROM ai_agents WHERE id = ?1", params![id])?;
    Ok(())
}

pub fn list_agent_permissions(conn: &Connection) -> Result<Vec<AgentPermissionRow>> {
    let mut stmt = conn.prepare(
        "SELECT agent_id, permission_id, target, label, decision, fingerprint FROM agent_permissions",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(AgentPermissionRow {
            agent_id: r.get(0)?,
            permission_id: r.get(1)?,
            target: r.get(2)?,
            label: r.get(3)?,
            decision: r.get(4)?,
            fingerprint: r.get(5)?,
        })
    })?;
    rows.collect()
}

/// Replaces all of one permission's rows for one agent, atomically.
pub fn set_agent_permissions(
    conn: &mut Connection,
    agent_id: &str,
    permission_id: &str,
    rows: &[PermissionEntry],
) -> Result<()> {
    let tx = conn.transaction()?;
    tx.execute(
        "DELETE FROM agent_permissions WHERE agent_id = ?1 AND permission_id = ?2",
        params![agent_id, permission_id],
    )?;
    for r in rows {
        tx.execute(
            "INSERT OR REPLACE INTO agent_permissions (agent_id, permission_id, target, label, decision, fingerprint)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![agent_id, permission_id, r.target, r.label, r.decision, r.fingerprint],
        )?;
    }
    tx.commit()
}

// ── Form-made agent tools (same row shape as agents) ─────────────────────────

pub fn list_user_tools(conn: &Connection) -> Result<Vec<AgentDefRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, definition, created_at, updated_at FROM ai_tools ORDER BY created_at",
    )?;
    let rows = stmt.query_map([], |r| {
        Ok(AgentDefRow { id: r.get(0)?, definition: r.get(1)?, created_at: r.get(2)?, updated_at: r.get(3)? })
    })?;
    rows.collect()
}

pub fn upsert_user_tool(conn: &Connection, t: &AgentDefRow) -> Result<()> {
    conn.execute(
        "INSERT INTO ai_tools (id, definition, created_at, updated_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(id) DO UPDATE SET definition = excluded.definition, updated_at = excluded.updated_at",
        params![t.id, t.definition, t.created_at, t.updated_at],
    )?;
    Ok(())
}

/// Deletes the tool and every agent's permission answers for it.
pub fn delete_user_tool(conn: &Connection, id: &str) -> Result<()> {
    conn.execute("DELETE FROM agent_permissions WHERE permission_id = ?1", params![id])?;
    conn.execute("DELETE FROM ai_tools WHERE id = ?1", params![id])?;
    Ok(())
}

/// Runs still queued/running at startup were cut off by the app closing.
pub fn mark_interrupted_runs(conn: &Connection, now: i64) -> Result<usize> {
    conn.execute(
        "UPDATE agent_runs SET status = 'interrupted', updated_at = ?1
         WHERE status IN ('queued', 'running', 'waiting')",
        params![now],
    )
}

pub fn upsert_folder(conn: &Connection, f: &FolderRow) -> Result<()> {
    conn.execute(
        "INSERT INTO folders (id, parent_id, name, position, vault_id, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(id) DO UPDATE SET
           name       = excluded.name,
           position   = excluded.position,
           updated_at = excluded.updated_at",
        params![f.id, f.parent_id, f.name, f.position, f.vault_id, f.created_at, f.updated_at],
    )?;
    Ok(())
}

pub fn delete_folder(conn: &Connection, id: &str) -> Result<()> {
    // Sub-folders cascade (parent_id FK); contained notes SET NULL → unfiled.
    // Both are enforced by the FKs under PRAGMA foreign_keys = ON, so a plain
    // DELETE is enough — notes are never destroyed by deleting a folder.
    conn.execute("DELETE FROM folders WHERE id = ?1", params![id])?;
    Ok(())
}

/// True if `candidate_ancestor` is `folder` itself or one of its ancestors —
/// used to reject a reparent that would create a cycle (moving a folder into its
/// own descendant). Walks parent pointers; the tree is tiny.
fn folder_is_ancestor_of(conn: &Connection, candidate_ancestor: &str, folder: &str) -> Result<bool> {
    let mut current = Some(folder.to_string());
    while let Some(id) = current {
        if id == candidate_ancestor {
            return Ok(true);
        }
        current = conn
            .query_row("SELECT parent_id FROM folders WHERE id = ?1", params![id], |r| r.get::<_, Option<String>>(0))
            .optional()?
            .flatten();
    }
    Ok(false)
}

/// Reparent a folder. Rejects a move that would form a cycle (into itself or a
/// descendant), returning `Ok(false)` so the caller can surface a friendly error
/// without it being a hard failure.
pub fn move_folder(conn: &Connection, id: &str, new_parent: Option<&str>, now: i64) -> Result<bool> {
    if let Some(parent) = new_parent {
        if parent == id || folder_is_ancestor_of(conn, id, parent)? {
            return Ok(false);
        }
    }
    conn.execute(
        "UPDATE folders SET parent_id = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, new_parent, now],
    )?;
    Ok(true)
}

/// Set (or clear, when `folder_id` is `None`) a note's folder AND its vault — the
/// single-parent move. A note's vault must always match its folder's vault, so
/// both move together (when unfiling, the caller passes the vault to keep the note
/// in). Touches only `folder_id`/`vault_id`, never `updated_at` or content, so it
/// won't trip the note-saved cascade (search re-index, link sync).
pub fn set_note_folder(
    conn: &Connection,
    note_id: &str,
    folder_id: Option<&str>,
    vault_id: &str,
) -> Result<()> {
    conn.execute(
        "UPDATE notes SET folder_id = ?2, vault_id = ?3 WHERE id = ?1",
        params![note_id, folder_id, vault_id],
    )?;
    Ok(())
}

// ─── Vaults (Obsidian-style top-level container) ────────

pub fn list_vaults(conn: &Connection) -> Result<Vec<VaultRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, position, created_at, updated_at
         FROM vaults ORDER BY position, name COLLATE NOCASE",
    )?;
    let rows = stmt.query_map([], |row| {
        Ok(VaultRow {
            id: row.get(0)?,
            name: row.get(1)?,
            position: row.get(2)?,
            created_at: row.get(3)?,
            updated_at: row.get(4)?,
        })
    })?;
    rows.collect()
}

pub fn upsert_vault(conn: &Connection, v: &VaultRow) -> Result<()> {
    conn.execute(
        "INSERT INTO vaults (id, name, position, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(id) DO UPDATE SET
           name       = excluded.name,
           position   = excluded.position,
           updated_at = excluded.updated_at",
        params![v.id, v.name, v.position, v.created_at, v.updated_at],
    )?;
    Ok(())
}

pub fn count_vaults(conn: &Connection) -> Result<i64> {
    conn.query_row("SELECT COUNT(*) FROM vaults", [], |r| r.get(0))
}

/// Delete a vault, first reassigning every note it holds to `reassign_to` and
/// unfiling them (their old folders live in the deleted vault and cascade away).
/// Never destroys notes — Jnana's philosophy. The caller guarantees at least one
/// other vault exists to receive them. Folders waiting for review move along with
/// what's in them, so nothing unapproved goes live or gets lost.
pub fn delete_vault(conn: &Connection, id: &str, reassign_to: &str) -> Result<()> {
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "UPDATE folders SET vault_id = ?2, parent_id = NULL
         WHERE vault_id = ?1 AND review_expires_at IS NOT NULL",
        params![id, reassign_to],
    )?;
    tx.execute(
        "UPDATE notes SET vault_id = ?2,
                folder_id = (SELECT f.id FROM folders f
                             WHERE f.id = notes.folder_id AND f.review_expires_at IS NOT NULL)
         WHERE vault_id = ?1",
        params![id, reassign_to],
    )?;
    // Folders in this vault cascade via the FK when the vault row goes.
    tx.execute("DELETE FROM vaults WHERE id = ?1", params![id])?;
    tx.commit()
}

// ─── Plugin KV store ────────────────────────────────────

/// Per-plugin opaque-JSON key/value storage (v17). `value` is never parsed by
/// Rust — same treatment as themes/canvas blobs. Scoped by `plugin_id` so plugins
/// can't read each other's keys.
pub fn plugin_kv_get(conn: &Connection, plugin_id: &str, key: &str) -> Result<Option<String>> {
    conn.query_row(
        "SELECT value FROM plugin_kv WHERE plugin_id = ?1 AND key = ?2",
        params![plugin_id, key],
        |row| row.get(0),
    )
    .optional()
}

pub fn plugin_kv_set(conn: &Connection, plugin_id: &str, key: &str, value: &str) -> Result<()> {
    conn.execute(
        "INSERT INTO plugin_kv (plugin_id, key, value) VALUES (?1, ?2, ?3)
         ON CONFLICT(plugin_id, key) DO UPDATE SET value = excluded.value",
        params![plugin_id, key, value],
    )?;
    Ok(())
}

pub fn plugin_kv_delete(conn: &Connection, plugin_id: &str, key: &str) -> Result<()> {
    conn.execute(
        "DELETE FROM plugin_kv WHERE plugin_id = ?1 AND key = ?2",
        params![plugin_id, key],
    )?;
    Ok(())
}

pub fn plugin_kv_list(conn: &Connection, plugin_id: &str) -> Result<Vec<(String, String)>> {
    let mut stmt = conn.prepare(
        "SELECT key, value FROM plugin_kv WHERE plugin_id = ?1 ORDER BY key",
    )?;
    let rows = stmt.query_map(params![plugin_id], |row| Ok((row.get(0)?, row.get(1)?)))?;
    rows.collect()
}

/// Set or clear a note's `kind` (`None` makes it an ordinary markdown note).
pub fn set_note_kind(conn: &Connection, note_id: &str, kind: Option<&str>, at: i64) -> Result<()> {
    conn.execute(
        "UPDATE notes SET kind = ?2, updated_at = ?3 WHERE id = ?1",
        params![note_id, kind, at],
    )?;
    Ok(())
}

/// Bytes one plugin currently occupies in `plugin_kv` (keys + values).
pub fn plugin_kv_bytes(conn: &Connection, plugin_id: &str) -> Result<i64> {
    conn.query_row(
        "SELECT COALESCE(SUM(length(key) + length(value)), 0) FROM plugin_kv WHERE plugin_id = ?1",
        params![plugin_id],
        |row| row.get(0),
    )
}

/// Every plugin id that has stored something, with its key count and size. Used to
/// find rows whose plugin is no longer installed — data that would otherwise sit in
/// the DB (and every backup) with nothing in the UI able to reach it.
pub fn plugin_kv_owners(conn: &Connection) -> Result<Vec<(String, i64, i64)>> {
    let mut stmt = conn.prepare(
        "SELECT plugin_id, count(*), COALESCE(SUM(length(key) + length(value)), 0)
         FROM plugin_kv GROUP BY plugin_id ORDER BY plugin_id",
    )?;
    let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?;
    rows.collect()
}

/// Drop all of a plugin's stored keys (the manager's "Clear data" action).
pub fn plugin_kv_clear(conn: &Connection, plugin_id: &str) -> Result<()> {
    conn.execute("DELETE FROM plugin_kv WHERE plugin_id = ?1", params![plugin_id])?;
    Ok(())
}

// ─── Canvases ───────────────────────────────────────────

pub fn list_canvases(conn: &Connection, workspace_id: &str) -> Result<Vec<CanvasRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, workspace_id, title, data, created_at, updated_at
         FROM canvases WHERE workspace_id = ?1 ORDER BY created_at",
    )?;
    let rows = stmt.query_map(params![workspace_id], |row| {
        Ok(CanvasRow {
            id: row.get(0)?,
            workspace_id: row.get(1)?,
            title: row.get(2)?,
            data: row.get(3)?,
            created_at: row.get(4)?,
            updated_at: row.get(5)?,
        })
    })?;
    rows.collect()
}

pub fn get_canvas(conn: &Connection, id: &str) -> Result<Option<CanvasRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, workspace_id, title, data, created_at, updated_at FROM canvases WHERE id = ?1",
    )?;
    let mut rows = stmt.query(params![id])?;
    if let Some(row) = rows.next()? {
        Ok(Some(CanvasRow {
            id: row.get(0)?,
            workspace_id: row.get(1)?,
            title: row.get(2)?,
            data: row.get(3)?,
            created_at: row.get(4)?,
            updated_at: row.get(5)?,
        }))
    } else {
        Ok(None)
    }
}

/// Insert a new canvas or update an existing one's **data** only — the title is
/// owned by `rename_canvas`, so frequent doc autosaves never clobber a rename.
pub fn upsert_canvas(conn: &Connection, c: &CanvasRow) -> Result<()> {
    conn.execute(
        "INSERT INTO canvases (id, workspace_id, title, data, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(id) DO UPDATE SET
           data       = excluded.data,
           updated_at = excluded.updated_at",
        params![c.id, c.workspace_id, c.title, c.data, c.created_at, c.updated_at],
    )?;
    Ok(())
}

pub fn rename_canvas(conn: &Connection, id: &str, title: &str, now: i64) -> Result<()> {
    conn.execute(
        "UPDATE canvases SET title = ?2, updated_at = ?3 WHERE id = ?1",
        params![id, title, now],
    )?;
    Ok(())
}

pub fn delete_canvas(conn: &Connection, id: &str) -> Result<()> {
    conn.execute("DELETE FROM canvases WHERE id = ?1", params![id])?;
    Ok(())
}

// ─── Link previews ──────────────────────────────────────

pub fn get_link_preview(conn: &Connection, url: &str) -> Result<Option<(LinkPreview, i64)>> {
    let mut stmt = conn.prepare(
        "SELECT url, title, description, image, favicon, site_name, fetched_at
         FROM link_previews WHERE url = ?1",
    )?;
    let mut rows = stmt.query(params![url])?;
    if let Some(row) = rows.next()? {
        Ok(Some((
            LinkPreview {
                url: row.get(0)?,
                title: row.get(1)?,
                description: row.get(2)?,
                image: row.get(3)?,
                favicon: row.get(4)?,
                site_name: row.get(5)?,
            },
            row.get(6)?,
        )))
    } else {
        Ok(None)
    }
}

pub fn upsert_link_preview(conn: &Connection, p: &LinkPreview, now: i64) -> Result<()> {
    conn.execute(
        "INSERT INTO link_previews (url, title, description, image, favicon, site_name, fetched_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(url) DO UPDATE SET
           title       = excluded.title,
           description = excluded.description,
           image       = excluded.image,
           favicon     = excluded.favicon,
           site_name   = excluded.site_name,
           fetched_at  = excluded.fetched_at",
        params![p.url, p.title, p.description, p.image, p.favicon, p.site_name, now],
    )?;
    Ok(())
}

// ─── Media Refs ─────────────────────────────────────────

pub fn insert_media_ref(
    conn: &Connection,
    id: &str,
    note_id: &str,
    media_type: &str,
    path: &str,
    meta: &str,
    created_at: i64,
) -> Result<()> {
    conn.execute(
        "INSERT OR IGNORE INTO media_refs (id, note_id, media_type, path, meta, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        params![id, note_id, media_type, path, meta, created_at],
    )?;
    Ok(())
}

/// Most-recently imported media, joined to its note title. Scoped to `vault_id`
/// when given (a media's vault is its note's vault) so the dashboard's "recent
/// imports" follows the active vault; `None` returns across all vaults.
/// Recently imported media still referenced by a live note. Trashed notes and
/// refs whose embed has been deleted from the content are left out — see
/// `fetch_media_types` for why the rows themselves aren't deleted.
pub fn recent_media(conn: &Connection, limit: i64, vault_id: Option<&str>) -> Result<Vec<RecentMediaRow>> {
    let map_row = |row: &rusqlite::Row| {
        Ok(RecentMediaRow {
            filename: row.get(0)?,
            media_type: row.get(1)?,
            note_id: row.get(2)?,
            note_title: row.get(3)?,
            created_at: row.get(4)?,
        })
    };
    match vault_id {
        Some(v) => {
            let mut stmt = conn.prepare(
                "SELECT m.path, m.media_type, m.note_id, n.title, m.created_at
                 FROM media_refs m JOIN notes n ON n.id = m.note_id
                 WHERE n.vault_id = ?2
                   AND n.deleted_at IS NULL AND n.staged_at IS NULL
                   AND instr(n.content, m.path) > 0
                 ORDER BY m.created_at DESC, m.rowid DESC
                 LIMIT ?1",
            )?;
            let rows = stmt.query_map(params![limit, v], map_row)?;
            rows.collect()
        }
        None => {
            let mut stmt = conn.prepare(
                "SELECT m.path, m.media_type, m.note_id, n.title, m.created_at
                 FROM media_refs m JOIN notes n ON n.id = m.note_id
                 WHERE n.deleted_at IS NULL AND n.staged_at IS NULL
                   AND instr(n.content, m.path) > 0
                 ORDER BY m.created_at DESC, m.rowid DESC
                 LIMIT ?1",
            )?;
            let rows = stmt.query_map(params![limit], map_row)?;
            rows.collect()
        }
    }
}

pub fn fetch_media_refs(conn: &Connection, note_id: &str) -> Result<Vec<String>> {
    let mut stmt = conn.prepare("SELECT path FROM media_refs WHERE note_id = ?1")?;
    let rows = stmt.query_map(params![note_id], |row| row.get(0))?;
    rows.collect()
}

/// Media types a note still embeds. Filtered by content, not just by the
/// media_refs rows: a row survives the embed being deleted from the note (it
/// anchors annotations via an ON DELETE CASCADE foreign key, so removing it
/// would take the user's annotations with it), and a stale row would keep
/// `has:image` and friends on a note whose media is long gone.
pub fn fetch_media_types(
    conn: &Connection,
    note_id: &str,
    content: Option<&str>,
) -> Result<Vec<String>> {
    // `content` is the caller's live text, for the common case of re-tagging a
    // note that hasn't been saved yet — the stored copy would still show media
    // the user just deleted. Falls back to the stored content when absent.
    match content {
        Some(text) => {
            let mut stmt =
                conn.prepare("SELECT DISTINCT media_type, path FROM media_refs WHERE note_id = ?1")?;
            let rows = stmt.query_map(params![note_id], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })?;
            let mut types: Vec<String> = Vec::new();
            for row in rows {
                let (media_type, path) = row?;
                if text.contains(&path) && !types.contains(&media_type) {
                    types.push(media_type);
                }
            }
            Ok(types)
        }
        None => {
            let mut stmt = conn.prepare(
                "SELECT DISTINCT m.media_type
                   FROM media_refs m JOIN notes n ON n.id = m.note_id
                  WHERE m.note_id = ?1 AND instr(n.content, m.path) > 0",
            )?;
            let rows = stmt.query_map(params![note_id], |row| row.get(0))?;
            rows.collect()
        }
    }
}

// ─── Note reading progress ──────────────────────────────

pub fn set_note_progress(conn: &Connection, note_id: &str, progress: f64, updated_at: i64) -> Result<()> {
    conn.execute(
        "INSERT INTO note_progress (note_id, progress, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(note_id) DO UPDATE SET progress = excluded.progress, updated_at = excluded.updated_at",
        params![note_id, progress, updated_at],
    )?;
    Ok(())
}

pub fn list_note_progress(conn: &Connection) -> Result<Vec<NoteProgressRow>> {
    let mut stmt = conn.prepare("SELECT note_id, progress, updated_at FROM note_progress")?;
    let rows = stmt.query_map([], |row| {
        Ok(NoteProgressRow {
            note_id: row.get(0)?,
            progress: row.get(1)?,
            updated_at: row.get(2)?,
        })
    })?;
    rows.collect()
}

// ─── Annotations ────────────────────────────────────────

pub struct AnnotationRow {
    pub id: String,
    pub note_id: String,
    pub media_id: String,
    pub kind: String,
    pub position: String,
    pub content: String,
    pub created_at: i64,
}

pub fn insert_annotation(
    conn: &Connection,
    row: &AnnotationRow,
) -> Result<()> {
    conn.execute(
        "INSERT INTO annotations (id, note_id, media_id, kind, position, content, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        params![
            row.id,
            row.note_id,
            row.media_id,
            row.kind,
            row.position,
            row.content,
            row.created_at,
        ],
    )?;
    Ok(())
}

pub fn fetch_annotations_for_note(
    conn: &Connection,
    note_id: &str,
) -> Result<Vec<AnnotationRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, note_id, media_id, kind, position, content, created_at
         FROM annotations
         WHERE note_id = ?1
         ORDER BY created_at ASC",
    )?;
    let rows = stmt.query_map(params![note_id], |row| {
        Ok(AnnotationRow {
            id:         row.get(0)?,
            note_id:    row.get(1)?,
            media_id:   row.get(2)?,
            kind:       row.get(3)?,
            position:   row.get(4)?,
            content:    row.get(5)?,
            created_at: row.get(6)?,
        })
    })?;
    rows.collect()
}

pub fn fetch_annotations_for_media(
    conn: &Connection,
    media_id: &str,
) -> Result<Vec<AnnotationRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, note_id, media_id, kind, position, content, created_at
         FROM annotations
         WHERE media_id = ?1
         ORDER BY created_at ASC",
    )?;
    let rows = stmt.query_map(params![media_id], |row| {
        Ok(AnnotationRow {
            id:         row.get(0)?,
            note_id:    row.get(1)?,
            media_id:   row.get(2)?,
            kind:       row.get(3)?,
            position:   row.get(4)?,
            content:    row.get(5)?,
            created_at: row.get(6)?,
        })
    })?;
    rows.collect()
}

pub fn update_annotation_content(
    conn: &Connection,
    id: &str,
    content: &str,
) -> Result<()> {
    conn.execute(
        "UPDATE annotations SET content = ?1 WHERE id = ?2",
        params![content, id],
    )?;
    Ok(())
}

pub fn update_annotation_position(
    conn: &Connection,
    id: &str,
    position: &str,
) -> Result<()> {
    conn.execute(
        "UPDATE annotations SET position = ?1 WHERE id = ?2",
        params![position, id],
    )?;
    Ok(())
}

pub fn remove_annotation(conn: &Connection, id: &str) -> Result<()> {
    conn.execute("DELETE FROM annotations WHERE id = ?1", params![id])?;
    Ok(())
}

pub fn add_favourite(conn: &Connection, note_id: &str) -> Result<()> {
    conn.execute(
        "INSERT OR IGNORE INTO favourites (note_id) VALUES (?1)",
        params![note_id],
    )?;
    Ok(())
}

pub fn fetch_favourite_note_ids(conn: &Connection) -> Result<Vec<String>> {
    let mut stmt = conn.prepare("SELECT note_id FROM favourites")?;
    let rows = stmt.query_map([], |row| row.get(0))?;
    rows.collect()
}

pub fn remove_favourite(conn: &Connection, note_id: &str) -> Result<()> {
    conn.execute("DELETE FROM favourites WHERE note_id = ?1", params![note_id])?;
    Ok(())
}

// ─── Embeddings (RAG vector store) ──────────────────────

pub struct EmbeddingRow {
    pub id: String,
    pub note_id: String,
    pub chunk_index: i64,
    pub chunk_text: String,
    pub vector: Vec<f32>,
    pub model: String,
    pub created_at: i64,
}

/// Pack an f32 vector into a little-endian byte BLOB.
fn vector_to_blob(vector: &[f32]) -> Vec<u8> {
    let mut bytes = Vec::with_capacity(vector.len() * 4);
    for v in vector {
        bytes.extend_from_slice(&v.to_le_bytes());
    }
    bytes
}

/// Unpack a little-endian byte BLOB back into an f32 vector.
fn blob_to_vector(bytes: &[u8]) -> Vec<f32> {
    bytes
        .chunks_exact(4)
        .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]))
        .collect()
}

/// Replace every embedding for a note in a single transaction.
/// Re-indexing a note deletes its stale chunks first, then inserts the new set.
/// Write a note's embeddings. `replace` clears the note's existing rows first;
/// pass false to append a later slice of the same pass — a long note's chunks
/// arrive across several calls, because one JSON payload carrying every vector
/// exceeds what the IPC layer will move in one piece.
pub fn replace_embeddings_for_note(
    conn: &mut Connection,
    note_id: &str,
    rows: &[EmbeddingRow],
    replace: bool,
) -> Result<()> {
    let tx = conn.transaction()?;
    if replace {
        tx.execute("DELETE FROM embeddings WHERE note_id = ?1", params![note_id])?;
    }
    for row in rows {
        let blob = vector_to_blob(&row.vector);
        tx.execute(
            "INSERT INTO embeddings
               (id, note_id, chunk_index, chunk_text, vector, dim, model, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                row.id,
                row.note_id,
                row.chunk_index,
                row.chunk_text,
                blob,
                row.vector.len() as i64,
                row.model,
                row.created_at,
            ],
        )?;
    }
    tx.commit()
}

pub fn delete_embeddings_for_note(conn: &Connection, note_id: &str) -> Result<()> {
    conn.execute("DELETE FROM embeddings WHERE note_id = ?1", params![note_id])?;
    Ok(())
}

/// A single stored chunk plus its decoded vector, used for in-memory search.
pub struct StoredChunk {
    pub note_id: String,
    pub chunk_index: i64,
    pub chunk_text: String,
    pub vector: Vec<f32>,
}

/// Load every chunk vector. The vector store is small (one user's notes),
/// so a full scan + cosine in Rust is fast enough and avoids a vector DB.
pub fn fetch_all_chunks(conn: &Connection) -> Result<Vec<StoredChunk>> {
    let mut stmt = conn.prepare(
        "SELECT note_id, chunk_index, chunk_text, vector FROM embeddings",
    )?;
    let rows = stmt.query_map([], |row| {
        let blob: Vec<u8> = row.get(3)?;
        Ok(StoredChunk {
            note_id: row.get(0)?,
            chunk_index: row.get(1)?,
            chunk_text: row.get(2)?,
            vector: blob_to_vector(&blob),
        })
    })?;
    rows.collect()
}

/// Distinct note ids that currently have at least one embedding,
/// so the indexer can skip already-indexed notes.
pub fn fetch_indexed_note_ids(conn: &Connection) -> Result<Vec<String>> {
    let mut stmt = conn.prepare("SELECT DISTINCT note_id FROM embeddings")?;
    let rows = stmt.query_map([], |row| row.get(0))?;
    rows.collect()
}

/// `(chunk_count, indexed_note_count)` for one vault. Joins through `notes` so
/// the numbers match what that vault actually shows: another vault's notes and
/// trashed notes keep their vectors (retrieval filters them out) but must not
/// be counted here. `vault_id` is COALESCEd the same way the frontend does.
pub fn count_index_stats(conn: &Connection, vault_id: &str) -> Result<(i64, i64)> {
    conn.query_row(
        "SELECT COUNT(*), COUNT(DISTINCT e.note_id)
           FROM embeddings e
           JOIN notes n ON n.id = e.note_id
          WHERE COALESCE(n.vault_id, 'vault-default') = ?1
            AND n.deleted_at IS NULL",
        params![vault_id],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
}

/// (note_id, latest embedding `created_at`) per indexed note, so the UI can
/// flag notes edited since they were last indexed.
pub fn fetch_index_times(conn: &Connection) -> Result<Vec<(String, i64)>> {
    let mut stmt = conn.prepare("SELECT note_id, MAX(created_at) FROM embeddings GROUP BY note_id")?;
    let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
    rows.collect()
}

// ─── Themes ──────────────────────────────────────────────

/// Sentinel id for the row holding the currently-active theme — kept out of
/// the saved/built-in themes list returned by `list_themes`.
const ACTIVE_THEME_ID: &str = "__active__";

pub fn list_themes(conn: &Connection) -> Result<Vec<ThemeRow>> {
    let mut stmt = conn.prepare(
        "SELECT id, name, json, is_builtin, created_at FROM themes
         WHERE id != ?1 ORDER BY is_builtin DESC, name COLLATE NOCASE",
    )?;
    let rows = stmt.query_map(params![ACTIVE_THEME_ID], |row| {
        Ok(ThemeRow {
            id: row.get(0)?,
            name: row.get(1)?,
            json: row.get(2)?,
            is_builtin: row.get::<_, i64>(3)? != 0,
            created_at: row.get(4)?,
        })
    })?;
    rows.collect()
}

pub fn upsert_theme(conn: &Connection, t: &ThemeRow) -> Result<()> {
    conn.execute(
        "INSERT INTO themes (id, name, json, is_builtin, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(id) DO UPDATE SET
           name       = excluded.name,
           json       = excluded.json,
           is_builtin = excluded.is_builtin",
        params![t.id, t.name, t.json, t.is_builtin as i64, t.created_at],
    )?;
    Ok(())
}

pub fn delete_theme(conn: &Connection, id: &str) -> Result<()> {
    conn.execute(
        "DELETE FROM themes WHERE id = ?1 AND id != ?2",
        params![id, ACTIVE_THEME_ID],
    )?;
    Ok(())
}

pub fn get_active_theme(conn: &Connection) -> Result<Option<String>> {
    let mut stmt = conn.prepare("SELECT json FROM themes WHERE id = ?1")?;
    let mut rows = stmt.query(params![ACTIVE_THEME_ID])?;
    if let Some(row) = rows.next()? {
        Ok(Some(row.get(0)?))
    } else {
        Ok(None)
    }
}

pub fn set_active_theme(conn: &Connection, json: &str, now: i64) -> Result<()> {
    conn.execute(
        "INSERT INTO themes (id, name, json, is_builtin, created_at)
         VALUES (?1, 'Active', ?2, 0, ?3)
         ON CONFLICT(id) DO UPDATE SET json = excluded.json",
        params![ACTIVE_THEME_ID, json, now],
    )?;
    Ok(())
}

// ─── Note media layout ──────────────────────────────────

pub fn get_media_layout(conn: &Connection, note_id: &str) -> Result<Vec<MediaLayoutRow>> {
    let mut stmt = conn.prepare(
        "SELECT media_key, json FROM note_media_layout WHERE note_id = ?1",
    )?;
    let rows = stmt.query_map(params![note_id], |row| {
        Ok(MediaLayoutRow {
            media_key: row.get(0)?,
            json: row.get(1)?,
        })
    })?;
    rows.collect()
}

pub fn set_media_layout(conn: &Connection, note_id: &str, media_key: &str, json: &str) -> Result<()> {
    conn.execute(
        "INSERT INTO note_media_layout (note_id, media_key, json)
         VALUES (?1, ?2, ?3)
         ON CONFLICT(note_id, media_key) DO UPDATE SET json = excluded.json",
        params![note_id, media_key, json],
    )?;
    Ok(())
}

/// Insert or replace the extracted text for one (note, file) attachment.
pub fn upsert_attachment_text(
    conn: &Connection,
    note_id: &str,
    filename: &str,
    text: &str,
    updated_at: i64,
) -> Result<()> {
    conn.execute(
        "INSERT INTO attachment_text (note_id, filename, text, updated_at)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(note_id, filename) DO UPDATE SET text = ?3, updated_at = ?4",
        params![note_id, filename, text, updated_at],
    )?;
    Ok(())
}

/// All extracted attachment text for a single note, concatenated (one file's
/// text per paragraph). Empty string when the note has no attachments.
pub fn fetch_attachment_text_for_note(
    conn: &Connection,
    note_id: &str,
) -> Result<String> {
    let mut stmt = conn.prepare(
        "SELECT text FROM attachment_text WHERE note_id = ?1 ORDER BY filename",
    )?;
    let rows = stmt.query_map([note_id], |r| r.get::<_, String>(0))?;
    let mut parts: Vec<String> = Vec::new();
    for r in rows {
        parts.push(r?);
    }
    Ok(parts.join("\n\n"))
}

/// Every note's aggregated attachment text, for a bulk index build. Returns
/// `(note_id, joined_text)` with one entry per note that has any attachment text.
pub fn fetch_all_attachment_text(
    conn: &Connection,
) -> Result<Vec<(String, String)>> {
    let mut stmt = conn.prepare(
        "SELECT note_id, GROUP_CONCAT(text, '\n\n') AS text
         FROM attachment_text GROUP BY note_id",
    )?;
    let rows = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?;
    let mut out: Vec<(String, String)> = Vec::new();
    for r in rows {
        out.push(r?);
    }
    Ok(out)
}

// ─── Note templates and answers ─────────────────────────

pub fn list_note_templates(conn: &Connection) -> Result<Vec<AgentDefRow>> {
    let mut stmt = conn.prepare("SELECT id, definition, created_at, updated_at FROM note_templates ORDER BY created_at")?;
    let rows = stmt.query_map([], |r| {
        Ok(AgentDefRow { id: r.get(0)?, definition: r.get(1)?, created_at: r.get(2)?, updated_at: r.get(3)? })
    })?;
    rows.collect()
}

/// (note_id, answers) of one template's notes; unreadable answers are left out, so they're never rewritten.
fn template_answers(conn: &Connection, template_id: &str) -> Result<Vec<(String, serde_json::Map<String, serde_json::Value>)>> {
    let mut stmt = conn.prepare("SELECT note_id, answers FROM note_fields WHERE template_id = ?1")?;
    let rows = stmt
        .query_map(params![template_id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
        .collect::<Result<Vec<_>>>()?;
    Ok(rows.into_iter().filter_map(|(id, json)| Some((id, serde_json::from_str(&json).ok()?))).collect())
}

fn write_answers(conn: &Connection, note_id: &str, answers: serde_json::Map<String, serde_json::Value>) -> Result<()> {
    conn.execute(
        "UPDATE note_fields SET answers = ?2 WHERE note_id = ?1",
        params![note_id, serde_json::Value::Object(answers).to_string()],
    )?;
    Ok(())
}

/// Saves the template and moves saved answers to renamed keys, in one transaction.
/// Each note's object is rebuilt from the old one, so two keys can swap.
pub fn save_note_template(conn: &mut Connection, t: &AgentDefRow, renames: &[(String, String)]) -> Result<()> {
    let tx = conn.transaction()?;
    tx.execute(
        "INSERT INTO note_templates (id, definition, created_at, updated_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(id) DO UPDATE SET definition = excluded.definition, updated_at = excluded.updated_at",
        params![t.id, t.definition, t.created_at, t.updated_at],
    )?;
    if !renames.is_empty() {
        let map: std::collections::HashMap<&str, &str> = renames.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
        for (note_id, old) in template_answers(&tx, &t.id)? {
            let (moved, kept): (Vec<_>, Vec<_>) = old.into_iter().partition(|(k, _)| map.contains_key(k.as_str()));
            if moved.is_empty() {
                continue;
            }
            let mut next: serde_json::Map<String, serde_json::Value> =
                moved.into_iter().map(|(k, v)| (map[k.as_str()].to_string(), v)).collect();
            for (key, value) in kept {
                // A removed field's answer in the way of a rename moves aside instead of being lost.
                let mut free = key.clone();
                let mut n = 2;
                while next.contains_key(&free) {
                    free = format!("{key}_{n}");
                    n += 1;
                }
                next.insert(free, value);
            }
            write_answers(&tx, &note_id, next)?;
        }
    }
    tx.commit()
}

pub fn delete_note_template(conn: &Connection, id: &str) -> Result<()> {
    conn.execute("DELETE FROM note_templates WHERE id = ?1", params![id])?;
    Ok(())
}

fn note_fields_row(r: &rusqlite::Row) -> Result<NoteFieldsRow> {
    let json: String = r.get(2)?;
    Ok(NoteFieldsRow {
        note_id: r.get(0)?,
        template_id: r.get(1)?,
        answers: serde_json::from_str(&json).unwrap_or(serde_json::Value::Null),
    })
}

pub fn get_note_fields(conn: &Connection, note_id: &str) -> Result<Option<NoteFieldsRow>> {
    conn.query_row(
        "SELECT note_id, template_id, answers FROM note_fields WHERE note_id = ?1",
        params![note_id],
        note_fields_row,
    )
    .optional()
}

pub fn list_note_fields(conn: &Connection) -> Result<Vec<NoteFieldsRow>> {
    let mut stmt = conn.prepare("SELECT note_id, template_id, answers FROM note_fields")?;
    let rows = stmt.query_map([], note_fields_row)?;
    rows.collect()
}

pub fn set_note_fields(conn: &Connection, note_id: &str, template_id: &str, answers: &serde_json::Value, now: i64) -> Result<()> {
    if !answers.is_object() {
        return Err(rusqlite::Error::InvalidParameterName("answers must be an object".into()));
    }
    conn.execute(
        "INSERT INTO note_fields (note_id, template_id, answers, updated_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(note_id) DO UPDATE SET template_id = excluded.template_id, answers = excluded.answers, updated_at = excluded.updated_at",
        params![note_id, template_id, answers.to_string(), now],
    )?;
    Ok(())
}

pub fn count_field_answers(conn: &Connection, template_id: &str, keys: &[String]) -> Result<i64> {
    Ok(template_answers(conn, template_id)?.iter().filter(|(_, a)| keys.iter().any(|k| a.contains_key(k))).count() as i64)
}

pub fn remove_field_answers(conn: &mut Connection, template_id: &str, keys: &[String]) -> Result<()> {
    let tx = conn.transaction()?;
    for (note_id, mut answers) in template_answers(&tx, template_id)? {
        let before = answers.len();
        answers.retain(|k, _| !keys.contains(k));
        if answers.len() != before {
            write_answers(&tx, &note_id, answers)?;
        }
    }
    tx.commit()
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;
    use crate::db::schema::run_migrations;

    fn setup_db() -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        run_migrations(&mut conn).unwrap();
        conn
    }

    fn add_note(conn: &Connection, id: &str, title: &str) {
        conn.execute(
            "INSERT INTO notes (id, title, content, tags, vault_id, created_at, updated_at)
             VALUES (?1, ?2, '', '[]', 'vault-default', 1, 1)",
            params![id, title],
        )
        .unwrap();
    }

    /// Second vault "v2" with a review folder "f" in it.
    fn review_fixture() -> Connection {
        let conn = setup_db();
        conn.execute(
            "INSERT INTO vaults (id, name, created_at, updated_at) VALUES ('v2', 'Second', 1, 1)",
            [],
        )
        .unwrap();
        create_review_folder(&conn, "f", "v2", "Review", "run1", 1000).unwrap();
        conn
    }

    #[test]
    fn create_staged_note_takes_vault_from_folder() {
        let conn = review_fixture();
        let f = list_folders(&conn).unwrap().into_iter().find(|f| f.id == "f").unwrap();
        assert_eq!(f.review_expires_at, Some(1000 + REVIEW_TTL_MS));
        assert_eq!(f.agent_run_id.as_deref(), Some("run1"));
        let n = create_staged_note(&conn, "n1", "f", "Attention", "body", "[]", None, 2000).unwrap();
        assert_eq!(n.vault_id.as_deref(), Some("v2"));
        assert_eq!(n.folder_id.as_deref(), Some("f"));
        assert!(fetch_all_notes(&conn).unwrap().is_empty());
        assert_eq!(list_staged_notes(&conn, "f").unwrap().len(), 1);
    }

    #[test]
    fn staged_note_keeps_its_answers() {
        let mut conn = review_fixture();
        let answers = serde_json::json!({ "course": "ML" });
        let n = create_staged_note_with_fields(&mut conn, "n1", "f", "A", "body", "[]", "user:1", &answers, 1).unwrap();
        assert_eq!(n.folder_id.as_deref(), Some("f"));
        assert_eq!(list_staged_notes(&conn, "f").unwrap().len(), 1);
        approve_review_folder(&mut conn, "f").unwrap();
        assert_eq!(fetch_all_notes(&conn).unwrap().len(), 1);
        let row = get_note_fields(&conn, "n1").unwrap().unwrap();
        assert_eq!(row.template_id, "user:1");
        assert_eq!(row.answers, answers);
    }

    #[test]
    fn staged_note_with_bad_answers_is_not_created() {
        let mut conn = review_fixture();
        let bad = serde_json::json!([1]);
        assert!(create_staged_note_with_fields(&mut conn, "n1", "f", "A", "", "[]", "user:1", &bad, 1).is_err());
        assert!(list_staged_notes(&conn, "f").unwrap().is_empty());
    }

    #[test]
    fn create_staged_note_refuses_duplicate_titles() {
        let conn = review_fixture();
        conn.execute(
            "INSERT INTO notes (id, title, content, tags, vault_id, created_at, updated_at)
             VALUES ('live', ' attention ', '', '[]', 'v2', 1, 1)",
            [],
        )
        .unwrap();
        create_staged_note(&conn, "e", "f", "Encoder", "", "[]", None, 1).unwrap();
        let e = create_staged_note(&conn, "x", "f", "Attention", "", "[]", None, 1).unwrap_err();
        assert!(e.contains("already exists"));
        assert!(create_staged_note(&conn, "y", "f", "encoder", "", "[]", None, 1).is_err());
        // a note with the same title in another vault is fine
        add_note(&conn, "other", "Only-in-default");
        assert!(create_staged_note(&conn, "z", "f", "Only-in-default", "", "[]", None, 1).is_ok());
    }

    #[test]
    fn create_staged_note_requires_review_folder() {
        let conn = review_fixture();
        assert!(create_staged_note(&conn, "a", "missing", "T", "", "[]", None, 1)
            .unwrap_err()
            .contains("no longer exists"));
        conn.execute("UPDATE folders SET review_expires_at = NULL WHERE id = 'f'", []).unwrap();
        assert!(create_staged_note(&conn, "a", "f", "T", "", "[]", None, 1).is_err());
    }

    #[test]
    fn approve_makes_notes_live_and_folder_normal() {
        let mut conn = review_fixture();
        for (id, t) in [("n1", "A"), ("n2", "B"), ("n3", "C")] {
            create_staged_note(&conn, id, "f", t, "", "[]", None, 1).unwrap();
        }
        discard_staged_note(&conn, "n3", 5).unwrap();
        let approved = approve_review_folder(&mut conn, "f").unwrap();
        assert_eq!(approved.len(), 2);
        assert_eq!(fetch_all_notes(&conn).unwrap().len(), 2);
        let f = list_folders(&conn).unwrap().into_iter().find(|f| f.id == "f").unwrap();
        assert_eq!(f.review_expires_at, None);
    }

    #[test]
    fn approve_removes_a_folder_that_would_be_left_empty() {
        let mut conn = review_fixture();
        assert!(approve_review_folder(&mut conn, "f").unwrap().is_empty());
        assert!(list_folders(&conn).unwrap().iter().all(|f| f.id != "f"));

        // ...but not one the user has put something in.
        create_review_folder(&conn, "g", "v2", "Review", "run2", 1000).unwrap();
        add_note(&conn, "mine", "Mine");
        conn.execute("UPDATE notes SET folder_id = 'g' WHERE id = 'mine'", []).unwrap();
        approve_review_folder(&mut conn, "g").unwrap();
        let g = list_folders(&conn).unwrap().into_iter().find(|f| f.id == "g").unwrap();
        assert_eq!(g.review_expires_at, None);
    }

    #[test]
    fn discard_and_expire_send_notes_to_trash() {
        let mut conn = review_fixture();
        create_staged_note(&conn, "n1", "f", "A", "", "[]", None, 1).unwrap();
        create_staged_note(&conn, "n2", "f", "B", "", "[]", None, 1).unwrap();
        discard_staged_note(&conn, "n1", 5).unwrap();
        assert_eq!(fetch_trashed_notes(&conn, "v2").unwrap().len(), 1);
        assert_eq!(
            expired_review_folder_ids(&conn, REVIEW_TTL_MS + 1001).unwrap(),
            vec!["f".to_string()]
        );
        assert!(expired_review_folder_ids(&conn, REVIEW_TTL_MS + 1000).unwrap().is_empty());
        assert_eq!(discard_review_folder(&mut conn, "f", 9).unwrap(), 1);
        assert!(list_folders(&conn).unwrap().iter().all(|f| f.id != "f"));
        assert_eq!(fetch_trashed_notes(&conn, "v2").unwrap().len(), 2);
    }

    #[test]
    fn staged_note_keeps_kind() {
        let conn = review_fixture();
        let n = create_staged_note(&conn, "q", "f", "Quiz", "", "[]", Some("quiz"), 1).unwrap();
        assert_eq!(n.kind.as_deref(), Some("quiz"));
        let n = create_staged_note(&conn, "p", "f", "Plain", "", "[]", None, 1).unwrap();
        assert_eq!(n.kind, None);
    }

    #[test]
    fn deleting_a_vault_keeps_its_review_folders_waiting_in_the_other_vault() {
        let mut conn = review_fixture();
        create_staged_item(&conn, "i1", "f", "jnana.skill", "S", "{}", 2).unwrap();
        create_staged_note(&conn, "n1", "f", "A", "", "[]", None, 1).unwrap();
        conn.execute_batch(
            "INSERT INTO folders (id, name, position, vault_id, created_at, updated_at) VALUES ('plain', 'P', 1, 'v2', 1, 1);
             UPDATE folders SET parent_id = 'plain' WHERE id = 'f';
             INSERT INTO notes (id, title, content, tags, created_at, updated_at, folder_id, vault_id)
             VALUES ('live', 'L', '', '[]', 1, 1, 'plain', 'v2');",
        )
        .unwrap();
        delete_vault(&conn, "v2", "vault-default").unwrap();

        let folders = list_folders(&conn).unwrap();
        assert!(folders.iter().all(|f| f.id != "plain"));
        let f = folders.iter().find(|f| f.id == "f").unwrap();
        assert_eq!((f.vault_id.as_str(), f.parent_id.as_deref()), ("vault-default", None));
        assert!(f.review_expires_at.is_some());
        assert_eq!(list_staged_items(&conn, "f").unwrap().len(), 1);
        // The ordinary note is unfiled; the staged one still waits, hidden from the notes list.
        let live = fetch_note(&conn, "live").unwrap();
        assert_eq!((live.vault_id.as_deref(), live.folder_id), (Some("vault-default"), None));
        assert!(fetch_all_notes(&conn).unwrap().iter().all(|n| n.id != "n1"));
        let approved = approve_review_folder(&mut conn, "f").unwrap();
        assert_eq!(approved[0].vault_id.as_deref(), Some("vault-default"));
        assert!(fetch_all_notes(&conn).unwrap().iter().any(|n| n.id == "n1"));
    }

    #[test]
    fn staged_notes_without_a_folder_go_to_trash() {
        let conn = review_fixture();
        create_staged_note(&conn, "lost", "f", "A", "", "[]", None, 1).unwrap();
        create_staged_note(&conn, "waiting", "f", "B", "", "[]", None, 1).unwrap();
        conn.execute("UPDATE notes SET folder_id = NULL WHERE id = 'lost'", []).unwrap();
        assert_eq!(trash_orphaned_staged_notes(&conn, 9).unwrap(), 1);
        let trashed = fetch_trashed_notes(&conn, "v2").unwrap();
        assert_eq!(trashed.len(), 1);
        assert_eq!(list_staged_notes(&conn, "f").unwrap().len(), 1);
    }

    #[test]
    fn staged_items_need_review_folder_and_go_with_it() {
        let mut conn = review_fixture();
        let a = create_staged_item(&conn, "i1", "f", "flashcards", "Deck", "{}", 2).unwrap();
        assert_eq!(a.folder_id, "f");
        create_staged_item(&conn, "i2", "f", "flashcards", "Deck", "{}", 3).unwrap(); // same title is fine
        let ids: Vec<String> = list_staged_items(&conn, "f").unwrap().into_iter().map(|i| i.id).collect();
        assert_eq!(ids, vec!["i1", "i2"]);
        delete_staged_item(&conn, "i1").unwrap();
        assert_eq!(list_staged_items(&conn, "f").unwrap().len(), 1);
        assert!(create_staged_item(&conn, "x", "missing", "k", "T", "{}", 1)
            .unwrap_err()
            .contains("The review folder no longer exists, so the item was not created."));
        discard_review_folder(&mut conn, "f", 9).unwrap();
        assert!(list_staged_items(&conn, "f").unwrap().is_empty());
    }

    #[test]
    fn staged_notes_hidden_from_fetch_all_notes() {
        let conn = setup_db();
        add_note(&conn, "live", "Live");
        add_note(&conn, "staged", "Staged");
        conn.execute("UPDATE notes SET staged_at = 1 WHERE id = 'staged'", []).unwrap();
        let ids: Vec<String> = fetch_all_notes(&conn).unwrap().into_iter().map(|n| n.id).collect();
        assert_eq!(ids, vec!["live".to_string()]);
    }

    #[test]
    fn sync_links_ignores_staged_targets() {
        let mut conn = setup_db();
        add_note(&conn, "src", "Source");
        add_note(&conn, "tgt", "Target");
        conn.execute("UPDATE notes SET staged_at = 1 WHERE id = 'tgt'", []).unwrap();
        let (added, _) = sync_links_for_note(&mut conn, "src", &["Target".into()]).unwrap();
        assert!(added.is_empty());
        conn.execute("UPDATE notes SET staged_at = NULL WHERE id = 'tgt'", []).unwrap();
        let (added, _) = sync_links_for_note(&mut conn, "src", &["Target".into()]).unwrap();
        assert_eq!(added, vec!["tgt".to_string()]);
    }

    #[test]
    fn conversation_system_prompt_round_trips() {
        let conn = setup_db();
        let mut c = ConversationRow {
            id: "c1".into(),
            mode: "chat".into(),
            title: "t".into(),
            messages: "[]".into(),
            scope: None,
            project_id: None,
            vault_id: "vault-default".into(),
            rule_ids: None,
            system_prompt: Some("Be brief".into()),
            agent_source: None,
            agent_source_ref: None,
            created_at: 1,
            updated_at: 1,
        };
        upsert_conversation(&conn, &c).unwrap();
        assert_eq!(fetch_conversation(&conn, "c1").unwrap().system_prompt.as_deref(), Some("Be brief"));
        c.system_prompt = None;
        upsert_conversation(&conn, &c).unwrap();
        assert_eq!(fetch_conversation(&conn, "c1").unwrap().system_prompt, None);
    }

    #[test]
    fn media_refs_stop_counting_once_their_embed_is_gone() {
        let conn = setup_db();
        // n1 still embeds the image; n2's embed was deleted from the content but
        // its media_refs row survives (annotations cascade off it).
        conn.execute(
            "INSERT INTO notes (id, title, content, tags, vault_id, deleted_at, created_at, updated_at)
             VALUES ('n1', 'Kept',    '![image](jnana-asset://keep.png)', '[]', 'vault-default', NULL, 1, 1),
                    ('n2', 'Removed', 'just text now',                   '[]', 'vault-default', NULL, 1, 1),
                    ('n3', 'Trashed', '![image](jnana-asset://trash.png)','[]', 'vault-default', 9,    1, 1)",
            [],
        )
        .unwrap();
        for (id, note, path) in [
            ("keep.png", "n1", "keep.png"),
            ("gone.png", "n2", "gone.png"),
            ("trash.png", "n3", "trash.png"),
        ] {
            conn.execute(
                "INSERT INTO media_refs (id, note_id, media_type, path, meta, created_at)
                 VALUES (?1, ?2, 'image', ?3, '{}', 1)",
                params![id, note, path],
            )
            .unwrap();
        }

        // Auto-tags: only the note whose content still references the file.
        assert_eq!(fetch_media_types(&conn, "n1", None).unwrap(), vec!["image"]);
        assert!(fetch_media_types(&conn, "n2", None).unwrap().is_empty());

        // With caller-supplied content (the unsaved edit), the stored text is ignored.
        assert!(fetch_media_types(&conn, "n1", Some("embed deleted")).unwrap().is_empty());
        assert_eq!(
            fetch_media_types(&conn, "n2", Some("![image](jnana-asset://gone.png)")).unwrap(),
            vec!["image"]
        );

        // Recent imports: live, still-referenced media only.
        let recent = recent_media(&conn, 10, Some("vault-default")).unwrap();
        let paths: Vec<String> = recent.into_iter().map(|r| r.filename).collect();
        assert_eq!(paths, vec!["keep.png"]);
    }

    #[test]
    fn index_stats_are_scoped_to_one_vault() {
        let conn = setup_db();
        conn.execute(
            "INSERT INTO vaults (id, name, created_at, updated_at) VALUES ('v2', 'Second', 1, 1)",
            [],
        )
        .unwrap();
        // n1 + n3 in the default vault (n3 trashed), n2 in the second vault.
        conn.execute(
            "INSERT INTO notes (id, title, content, tags, vault_id, deleted_at, created_at, updated_at)
             VALUES ('n1', 'A', 'a', '[]', 'vault-default', NULL, 1, 1),
                    ('n2', 'B', 'b', '[]', 'v2',            NULL, 1, 1),
                    ('n3', 'C', 'c', '[]', 'vault-default', 9,    1, 1)",
            [],
        )
        .unwrap();
        for (id, note) in [("e1", "n1"), ("e2", "n1"), ("e3", "n2"), ("e4", "n3")] {
            conn.execute(
                "INSERT INTO embeddings (id, note_id, chunk_index, chunk_text, vector, dim, model, created_at)
                 VALUES (?1, ?2, 0, 'x', X'00', 1, 'm', 1)",
                params![id, note],
            )
            .unwrap();
        }

        // Default vault: n1's two chunks only. n2 is another vault, n3 is trashed.
        assert_eq!(count_index_stats(&conn, "vault-default").unwrap(), (2, 1));
        assert_eq!(count_index_stats(&conn, "v2").unwrap(), (1, 1));
        assert_eq!(count_index_stats(&conn, "nope").unwrap(), (0, 0));
    }

    #[test]
    fn trash_hides_then_restore_shows() {
        let conn = setup_db();
        conn.execute(
            "INSERT INTO notes (id, title, content, tags, created_at, updated_at)
             VALUES ('n1', 'T', 'body', '[]', 1, 1)",
            [],
        )
        .unwrap();

        // Live note is listed, trash is empty. (n1 has NULL vault_id → treated as default.)
        assert_eq!(fetch_all_notes(&conn).unwrap().len(), 1);
        assert_eq!(fetch_trashed_notes(&conn, "vault-default").unwrap().len(), 0);

        // Trash it: gone from live, present in trash.
        trash_note(&conn, "n1", 5000).unwrap();
        assert_eq!(fetch_all_notes(&conn).unwrap().len(), 0);
        let trashed = fetch_trashed_notes(&conn, "vault-default").unwrap();
        assert_eq!(trashed.len(), 1);
        assert_eq!(trashed[0].0, "n1");
        assert_eq!(trashed[0].2, 5000);

        // Trash is vault-scoped: another vault sees none of it.
        assert_eq!(fetch_trashed_notes(&conn, "vault-other").unwrap().len(), 0);
        assert!(fetch_trashed_ids(&conn, "vault-other").unwrap().is_empty());
        assert_eq!(fetch_trashed_ids(&conn, "vault-default").unwrap(), vec!["n1"]);

        // Expiry sweep stays global (retention is an app-wide setting).
        assert_eq!(fetch_expired_trash_ids(&conn, 6000).unwrap(), vec!["n1"]);
        assert!(fetch_expired_trash_ids(&conn, 4000).unwrap().is_empty());

        // Restore: back in live, empty trash.
        restore_note(&conn, "n1").unwrap();
        assert_eq!(fetch_all_notes(&conn).unwrap().len(), 1);
        assert_eq!(fetch_trashed_notes(&conn, "vault-default").unwrap().len(), 0);
    }

    #[test]
    fn test_insert_and_fetch_note() {
        let conn = setup_db();
        let note = NoteRow {
            id: "1".to_string(),
            title: "Test Note".to_string(),
            content: "Hello World".to_string(),
            tags: "[]".to_string(),
            created_at: 12345,
            updated_at: 12345,
            folder_id: None,
            vault_id: None,
            kind: None,
        };

        insert_or_update_note(&conn, &note).unwrap();

        let fetched = fetch_note(&conn, "1").unwrap();
        assert_eq!(fetched.title, "Test Note");
        assert_eq!(fetched.content, "Hello World");

        let all = fetch_all_notes(&conn).unwrap();
        assert_eq!(all.len(), 1);
    }

    #[test]
    fn convert_blank_note_kind_only_touches_blank_notes() {
        let conn = setup_db();
        let mut note = NoteRow {
            id: "blank".to_string(),
            title: "".to_string(),
            content: "  ".to_string(),
            tags: "[]".to_string(),
            created_at: 1,
            updated_at: 1,
            folder_id: None,
            vault_id: None,
            kind: None,
        };
        insert_or_update_note(&conn, &note).unwrap();
        note.id = "written".to_string();
        note.content = "keep me".to_string();
        insert_or_update_note(&conn, &note).unwrap();

        assert!(convert_blank_note_kind(&conn, "blank", Some("canvas"), "{}", 2).unwrap());
        let blank = fetch_note(&conn, "blank").unwrap();
        assert_eq!(blank.kind.as_deref(), Some("canvas"));
        assert_eq!(blank.content, "{}");

        assert!(!convert_blank_note_kind(&conn, "written", Some("canvas"), "{}", 2).unwrap());
        let written = fetch_note(&conn, "written").unwrap();
        assert_eq!(written.kind, None);
        assert_eq!(written.content, "keep me");
    }

    #[test]
    fn test_sync_links_for_note() {
        let mut conn = setup_db();
        
        // Insert notes
        let note1 = NoteRow { id: "1".to_string(), title: "Source".to_string(), content: "".to_string(), tags: "[]".to_string(), created_at: 0, updated_at: 0, folder_id: None, vault_id: None, kind: None };
        let note2 = NoteRow { id: "2".to_string(), title: "Target One".to_string(), content: "".to_string(), tags: "[]".to_string(), created_at: 0, updated_at: 0, folder_id: None, vault_id: None, kind: None };
        let note3 = NoteRow { id: "3".to_string(), title: "Target Two".to_string(), content: "".to_string(), tags: "[]".to_string(), created_at: 0, updated_at: 0, folder_id: None, vault_id: None, kind: None };
        
        insert_or_update_note(&conn, &note1).unwrap();
        insert_or_update_note(&conn, &note2).unwrap();
        insert_or_update_note(&conn, &note3).unwrap();

        // 1. Initial sync (adds link to note 2)
        let titles = vec!["target one".to_string()];
        let (added, removed) = sync_links_for_note(&mut conn, "1", &titles).unwrap();
        assert_eq!(added, vec!["2".to_string()]);
        assert!(removed.is_empty());

        let links = fetch_links_for_note(&conn, "1").unwrap();
        assert_eq!(links, vec!["2".to_string()]);

        // 2. Second sync (removes note 2, adds note 3)
        let titles = vec!["Target Two".to_string()];
        let (added, removed) = sync_links_for_note(&mut conn, "1", &titles).unwrap();
        assert_eq!(added, vec!["3".to_string()]);
        assert_eq!(removed, vec!["2".to_string()]);

        let links = fetch_links_for_note(&conn, "1").unwrap();
        assert_eq!(links, vec!["3".to_string()]);
    }

    #[test]
    fn sync_links_resolves_only_live_notes_in_the_same_vault() {
        let mut conn = setup_db();
        conn.execute(
            "INSERT INTO vaults (id, name, created_at, updated_at) VALUES ('v2', 'Second', 1, 1)",
            [],
        )
        .unwrap();
        let row = |id: &str, title: &str, vault: Option<&str>| NoteRow {
            id: id.to_string(), title: title.to_string(), content: "".to_string(), tags: "[]".to_string(),
            created_at: 0, updated_at: 0, folder_id: None, vault_id: vault.map(str::to_string), kind: None,
        };
        insert_or_update_note(&conn, &row("src", "Source", None)).unwrap();
        insert_or_update_note(&conn, &row("other-vault", "Target", Some("v2"))).unwrap();
        insert_or_update_note(&conn, &row("trashed", "Target", None)).unwrap();
        trash_note(&conn, "trashed", 5).unwrap();

        let (added, _) = sync_links_for_note(&mut conn, "src", &vec!["target".to_string()]).unwrap();
        assert!(added.is_empty(), "no live same-vault note is titled Target");

        insert_or_update_note(&conn, &row("same-vault", "Target", None)).unwrap();
        let (added, _) = sync_links_for_note(&mut conn, "src", &vec!["target".to_string()]).unwrap();
        assert_eq!(added, vec!["same-vault".to_string()]);
    }

    #[test]
    fn test_sync_links_skips_self_and_removes_stale() {
        let mut conn = setup_db();
        let note1 = NoteRow { id: "1".to_string(), title: "Source".to_string(), content: "".to_string(), tags: "[]".to_string(), created_at: 0, updated_at: 0, folder_id: None, vault_id: None, kind: None };
        let note2 = NoteRow { id: "2".to_string(), title: "Target One".to_string(), content: "".to_string(), tags: "[]".to_string(), created_at: 0, updated_at: 0, folder_id: None, vault_id: None, kind: None };
        insert_or_update_note(&conn, &note1).unwrap();
        insert_or_update_note(&conn, &note2).unwrap();

        sync_links_for_note(&mut conn, "1", &vec!["target one".to_string()]).unwrap();

        // Linking a note to its own title resolves to self → skipped, and the
        // previously-added link is now stale → removed.
        let (added, removed) = sync_links_for_note(&mut conn, "1", &vec!["source".to_string()]).unwrap();
        assert!(added.is_empty());
        assert_eq!(removed, vec!["2".to_string()]);
        assert!(fetch_links_for_note(&conn, "1").unwrap().is_empty());
    }

    #[test]
    fn test_sync_links_ignores_unresolved_titles() {
        let mut conn = setup_db();
        let note1 = NoteRow { id: "1".to_string(), title: "Source".to_string(), content: "".to_string(), tags: "[]".to_string(), created_at: 0, updated_at: 0, folder_id: None, vault_id: None, kind: None };
        insert_or_update_note(&conn, &note1).unwrap();

        let (added, removed) = sync_links_for_note(&mut conn, "1", &vec!["does not exist".to_string()]).unwrap();
        assert!(added.is_empty());
        assert!(removed.is_empty());
    }

    #[test]
    fn workspace_archived_at_round_trips() {
        let conn = setup_db();
        let mut w = WorkspaceRow {
            id: "w1".into(),
            name: "W".into(),
            icon: "x".into(),
            color: None,
            description: "".into(),
            vault_id: "vault-default".into(),
            created_at: 1,
            updated_at: 1,
            archived_at: Some(5),
            template: None,
        };
        upsert_workspace(&conn, &w).unwrap();
        assert_eq!(list_workspaces(&conn).unwrap()[0].archived_at, Some(5));
        w.archived_at = None;
        upsert_workspace(&conn, &w).unwrap();
        assert_eq!(list_workspaces(&conn).unwrap()[0].archived_at, None);
    }

    #[test]
    fn upsert_workspace_keeps_its_template() {
        let conn = setup_db();
        let mut w = WorkspaceRow {
            id: "w1".into(), name: "W".into(), icon: "x".into(), color: None, description: "".into(),
            vault_id: "vault-default".into(), created_at: 1, updated_at: 1, archived_at: None,
            template: Some("course".into()),
        };
        upsert_workspace(&conn, &w).unwrap();
        w.template = None;
        upsert_workspace(&conn, &w).unwrap();
        assert_eq!(list_workspaces(&conn).unwrap()[0].template.as_deref(), Some("course"));
    }

    fn template_row(id: &str) -> AgentDefRow {
        AgentDefRow { id: id.into(), definition: "{}".into(), created_at: 1, updated_at: 1 }
    }

    fn answers_of(conn: &Connection, note: &str) -> Option<serde_json::Value> {
        get_note_fields(conn, note).unwrap().map(|f| f.answers)
    }

    #[test]
    fn renames_move_answers_and_can_swap() {
        let mut conn = setup_db();
        add_note(&conn, "n1", "A");
        add_note(&conn, "n2", "B");
        set_note_fields(&conn, "n1", "t1", &serde_json::json!({"a": 1, "b": 2}), 1).unwrap();
        set_note_fields(&conn, "n2", "t2", &serde_json::json!({"a": 1}), 1).unwrap();
        let swap = [("a".to_string(), "b".to_string()), ("b".to_string(), "a".to_string())];
        save_note_template(&mut conn, &template_row("t1"), &swap).unwrap();
        assert_eq!(answers_of(&conn, "n1"), Some(serde_json::json!({"a": 2, "b": 1})));
        assert_eq!(answers_of(&conn, "n2"), Some(serde_json::json!({"a": 1})));
        assert_eq!(list_note_templates(&conn).unwrap().len(), 1);
    }

    /// A removed field's kept answer must survive another field being renamed onto its key.
    #[test]
    fn a_rename_onto_a_kept_key_keeps_both_answers() {
        let mut conn = setup_db();
        add_note(&conn, "n1", "A");
        set_note_fields(&conn, "n1", "t1", &serde_json::json!({"a": 1, "b": 2}), 1).unwrap();
        save_note_template(&mut conn, &template_row("t1"), &[("a".to_string(), "b".to_string())]).unwrap();
        assert_eq!(answers_of(&conn, "n1"), Some(serde_json::json!({"b": 1, "b_2": 2})));
    }

    #[test]
    fn trash_keeps_answers_and_hard_delete_removes_them() {
        let conn = setup_db();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        add_note(&conn, "n1", "A");
        set_note_fields(&conn, "n1", "t1", &serde_json::json!({"a": 1}), 1).unwrap();
        trash_note(&conn, "n1", 5).unwrap();
        assert!(answers_of(&conn, "n1").is_some());
        remove_note(&conn, "n1").unwrap();
        assert!(list_note_fields(&conn).unwrap().is_empty());
    }

    #[test]
    fn set_note_fields_refuses_a_list() {
        let conn = setup_db();
        add_note(&conn, "n1", "A");
        assert!(set_note_fields(&conn, "n1", "t1", &serde_json::json!([1]), 1).is_err());
        assert!(list_note_fields(&conn).unwrap().is_empty());
    }

    #[test]
    fn remove_field_answers_keeps_other_keys() {
        let mut conn = setup_db();
        add_note(&conn, "n1", "A");
        add_note(&conn, "n2", "B");
        set_note_fields(&conn, "n1", "t1", &serde_json::json!({"a": 1, "b": 2}), 1).unwrap();
        set_note_fields(&conn, "n2", "t2", &serde_json::json!({"a": 1}), 1).unwrap();
        let keys = ["a".to_string()];
        assert_eq!(count_field_answers(&conn, "t1", &keys).unwrap(), 1);
        remove_field_answers(&mut conn, "t1", &keys).unwrap();
        assert_eq!(answers_of(&conn, "n1"), Some(serde_json::json!({"b": 2})));
        assert_eq!(answers_of(&conn, "n2"), Some(serde_json::json!({"a": 1})));
        assert_eq!(count_field_answers(&conn, "t1", &keys).unwrap(), 0);
    }

    #[test]
    fn deleting_a_template_keeps_answers() {
        let mut conn = setup_db();
        add_note(&conn, "n1", "A");
        save_note_template(&mut conn, &template_row("t1"), &[]).unwrap();
        set_note_fields(&conn, "n1", "t1", &serde_json::json!({"a": 1}), 1).unwrap();
        delete_note_template(&conn, "t1").unwrap();
        assert!(list_note_templates(&conn).unwrap().is_empty());
        assert!(answers_of(&conn, "n1").is_some());
    }

    fn run_row(id: &str, status: &str) -> AgentRunRow {
        AgentRunRow {
            id: id.into(), agent_id: "a".into(), vault_id: "vault-default".into(),
            prompt: "p".into(), status: status.into(), steps: "[]".into(),
            transcript: "[]".into(), answer: String::new(), error: None,
            review_folder_id: None, step_count: 0, note_count: 0, created_at: 1, updated_at: 1,
            conversation_id: None, skill_ids: "[]".into(), parent_run_id: None, waited_on: false, depth: 1,
        }
    }

    #[test]
    fn agent_run_round_trips() {
        let conn = setup_db();
        let mut r = run_row("r1", "running");
        upsert_agent_run(&conn, &r).unwrap();
        r.status = "done".into();
        r.step_count = 3;
        r.depth = 3;
        upsert_agent_run(&conn, &r).unwrap();
        let rows = list_agent_runs(&conn).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].status, "done");
        assert_eq!(rows[0].step_count, 3);
        assert_eq!(rows[0].depth, 3);
        delete_agent_run(&conn, "r1").unwrap();
        assert!(list_agent_runs(&conn).unwrap().is_empty());
    }

    #[test]
    fn list_agent_runs_is_unbounded_and_loads_transcripts_only_for_interrupted() {
        let conn = setup_db();
        for i in 0..60 {
            let mut r = run_row(&format!("r{i}"), if i == 0 { "interrupted" } else { "done" });
            r.transcript = "[{\"role\":\"user\"}]".into();
            r.created_at = i;
            upsert_agent_run(&conn, &r).unwrap();
        }
        let rows = list_agent_runs(&conn).unwrap();
        assert_eq!(rows.len(), 60);
        assert_eq!(rows.iter().find(|r| r.id == "r0").unwrap().transcript, "[{\"role\":\"user\"}]");
        assert_eq!(rows.iter().find(|r| r.id == "r1").unwrap().transcript, "[]");
    }

    #[test]
    fn set_conversation_agent_survives_upsert() {
        let conn = setup_db();
        let c = ConversationRow {
            id: "c1".into(), mode: "chat".into(), title: "t".into(), messages: "[]".into(),
            scope: None, project_id: None, vault_id: "vault-default".into(), rule_ids: None,
            system_prompt: None, agent_source: None, agent_source_ref: None, created_at: 1, updated_at: 1,
        };
        upsert_conversation(&conn, &c).unwrap();
        set_conversation_agent(&conn, "c1", "builtin:knowledge-base", "note", Some("n1")).unwrap();
        upsert_conversation(&conn, &c).unwrap();
        let m = list_conversations(&conn, Some("chat"), Some("vault-default")).unwrap();
        assert_eq!(m[0].agent_id.as_deref(), Some("builtin:knowledge-base"));
        assert_eq!(m[0].agent_source.as_deref(), Some("note"));
        assert_eq!(m[0].agent_source_ref.as_deref(), Some("n1"));
        let f = fetch_conversation(&conn, "c1").unwrap();
        assert_eq!(f.agent_source.as_deref(), Some("note"));
        assert_eq!(f.agent_source_ref.as_deref(), Some("n1"));
    }

    #[test]
    fn agent_run_round_trips_conversation_and_skills() {
        let conn = setup_db();
        let mut r = run_row("r1", "running");
        r.conversation_id = Some("c1".into());
        r.skill_ids = "[\"s1\"]".into();
        upsert_agent_run(&conn, &r).unwrap();
        let rows = list_agent_runs(&conn).unwrap();
        assert_eq!(rows[0].conversation_id.as_deref(), Some("c1"));
        assert_eq!(rows[0].skill_ids, "[\"s1\"]");
    }

    #[test]
    fn agents_crud_and_delete_clears_grant() {
        let conn = setup_db();
        let mut a = AgentDefRow { id: "a1".into(), definition: "{}".into(), created_at: 1, updated_at: 1 };
        upsert_agent(&conn, &a).unwrap();
        a.definition = "{\"x\":1}".into();
        upsert_agent(&conn, &a).unwrap();
        assert_eq!(list_agents(&conn).unwrap().len(), 1);
        assert_eq!(list_agents(&conn).unwrap()[0].definition, "{\"x\":1}");
        delete_agent(&conn, "a1").unwrap();
        assert!(list_agents(&conn).unwrap().is_empty());
    }

    fn entry(target: &str, decision: &str) -> PermissionEntry {
        PermissionEntry { target: target.into(), label: String::new(), decision: decision.into(), fingerprint: "fp".into() }
    }

    #[test]
    fn set_agent_permissions_replaces_only_that_permission() {
        let mut conn = setup_db();
        set_agent_permissions(&mut conn, "a1", "jnana.openApp", &[entry("*", "refuse"), entry("x.exe", "allow")]).unwrap();
        set_agent_permissions(&mut conn, "a1", "jnana.openPath", &[entry("*", "allow")]).unwrap();
        set_agent_permissions(&mut conn, "a1", "jnana.openApp", &[entry("y.exe", "allow")]).unwrap();
        let rows = list_agent_permissions(&conn).unwrap();
        assert_eq!(rows.len(), 2);
        assert!(rows.iter().any(|r| r.permission_id == "jnana.openApp" && r.target == "y.exe"));
        assert!(rows.iter().any(|r| r.permission_id == "jnana.openPath"));
    }

    #[test]
    fn delete_agent_removes_its_permission_rows() {
        let mut conn = setup_db();
        set_agent_permissions(&mut conn, "a1", "jnana.openApp", &[entry("*", "allow")]).unwrap();
        set_agent_permissions(&mut conn, "a2", "jnana.openApp", &[entry("*", "allow")]).unwrap();
        delete_agent(&conn, "a1").unwrap();
        let rows = list_agent_permissions(&conn).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].agent_id, "a2");
    }

    #[test]
    fn delete_user_tool_removes_only_its_permission_rows() {
        let mut conn = setup_db();
        let tool = AgentDefRow { id: "mytool:a".into(), definition: "{}".into(), created_at: 1, updated_at: 1 };
        upsert_user_tool(&conn, &tool).unwrap();
        set_agent_permissions(&mut conn, "a1", "mytool:a", &[entry("*", "allow")]).unwrap();
        set_agent_permissions(&mut conn, "a2", "mytool:a", &[entry("*", "refuse")]).unwrap();
        set_agent_permissions(&mut conn, "a1", "mytool:b", &[entry("*", "allow")]).unwrap();
        delete_user_tool(&conn, "mytool:a").unwrap();
        assert!(list_user_tools(&conn).unwrap().is_empty());
        let rows = list_agent_permissions(&conn).unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].permission_id, "mytool:b");
    }

    #[test]
    fn preset_agents_round_trip() {
        let conn = setup_db();
        let p = PresetRow {
            id: "p1".into(), kind: "skill".into(), name: "n".into(), description: "".into(),
            body: "b".into(), created_at: 1, updated_at: 1, agents: "[\"a1\"]".into(),
        };
        upsert_preset(&conn, &p).unwrap();
        assert_eq!(list_presets(&conn, "skill").unwrap()[0].agents, "[\"a1\"]");
    }

    #[test]
    fn mark_interrupted_only_touches_active_runs() {
        let conn = setup_db();
        for (id, s) in [("r1", "running"), ("r2", "queued"), ("r3", "done"), ("r4", "waiting")] {
            upsert_agent_run(&conn, &run_row(id, s)).unwrap();
        }
        assert_eq!(mark_interrupted_runs(&conn, 5).unwrap(), 3);
        let rows = list_agent_runs(&conn).unwrap();
        let st = |id: &str| rows.iter().find(|r| r.id == id).unwrap().status.clone();
        assert_eq!(st("r1"), "interrupted");
        assert_eq!(st("r2"), "interrupted");
        assert_eq!(st("r3"), "done");
        assert_eq!(st("r4"), "interrupted");
    }
}
