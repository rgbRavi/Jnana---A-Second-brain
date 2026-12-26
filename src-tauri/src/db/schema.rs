// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

use rusqlite::{Connection, Result};

/// The ordered migration list. A `const` (not a local) so `run_migrations` and the
/// `#[cfg(test)] migrate_to` helper share one source of truth. Function items coerce
/// to `fn` pointers in const position.
const MIGRATIONS: &[(i32, fn(&Connection) -> Result<()>)] = &[
    (1, migrate_v1),
    (2, migrate_v2),
    (3, migrate_v3),
    (4, migrate_v4),
    (5, migrate_v5),
    (6, migrate_v6),
    (7, migrate_v7),
    (8, migrate_v8),
    (9, migrate_v9),
    (10, migrate_v10),
    (11, migrate_v11),
    (12, migrate_v12),
    (13, migrate_v13),
    (14, migrate_v14),
    (15, migrate_v15),
    (16, migrate_v16),
    (17, migrate_v17),
    (18, migrate_v18),
    (19, migrate_v19),
    (20, migrate_v20),
    (21, migrate_v21),
    (22, migrate_v22),
    (23, migrate_v23),
    (24, migrate_v24),
    (25, migrate_v25),
    (26, migrate_v26),
    (27, migrate_v27),
    (28, migrate_v28),
    (29, migrate_v29),
    (30, migrate_v30),
    (31, migrate_v31),
];

/// Stable id of the auto-seeded default vault (migrate_v14). Existing notes and
/// folders are backfilled into it, and the app never lets the user delete the
/// last remaining vault, so this row effectively always exists.
pub const DEFAULT_VAULT_ID: &str = "vault-default";

/// The newest schema version this build knows how to produce. Kept in sync with
/// `MIGRATIONS` via a `debug_assert` in `run_migrations`, and used by `init_db` to
/// decide whether an existing DB is about to be upgraded (and so should be
/// snapshotted first). Bump this when you add a `migrate_vN`.
pub const LATEST_VERSION: i32 = 31;

/// Run all pending migrations in order.
/// This is safe to call on every app launch — it only applies new migrations.
pub fn run_migrations(conn: &mut Connection) -> Result<()> {
    // Ensure the version tracking table exists (this never changes).
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS schema_version (
            version INTEGER NOT NULL
        );"
    )?;

    let version: i32 = conn
        .query_row("SELECT COALESCE(MAX(version), 0) FROM schema_version", [], |r| r.get(0))
        .unwrap_or(0);

    // Each migration runs in its OWN transaction, so a failure (or crash/power
    // loss) can never leave a half-applied schema. Every migrate_vN ends with its
    // `INSERT INTO schema_version VALUES(N)`, so the DDL and the version bump
    // commit atomically — after an aborted run the whole batch is rolled back and
    // re-applied cleanly next launch, instead of a non-idempotent `ALTER TABLE`
    // tripping on a column that a partial run already added.
    //
    // Tripwire: if a new migrate_vN is added but LATEST_VERSION isn't bumped, the
    // pre-migration snapshot in init_db would silently skip the final step.
    debug_assert_eq!(MIGRATIONS.last().map(|(v, _)| *v).unwrap_or(0), LATEST_VERSION);

    for (v, migrate) in MIGRATIONS {
        if version < *v {
            let tx = conn.transaction()?;
            migrate(&tx)?;
            tx.commit()?;
        }
    }

    let current: i32 = conn
        .query_row("SELECT COALESCE(MAX(version), 0) FROM schema_version", [], |r| r.get(0))
        .unwrap_or(version);
    if current != version {
        log::info!("run_migrations: schema migrated v{} → v{}", version, current);
    } else {
        log::debug!("run_migrations: schema up to date (v{})", current);
    }

    Ok(())
}

/// Test-only: bring a fresh connection up to exactly `target` schema version by
/// running the real migrations (each in its own transaction), so tests can build a
/// genuine "old install" fixture to migrate forward from.
#[cfg(test)]
pub(crate) fn migrate_to(conn: &mut Connection, target: i32) -> Result<()> {
    conn.execute_batch("CREATE TABLE IF NOT EXISTS schema_version (version INTEGER NOT NULL);")?;
    for (v, migrate) in MIGRATIONS {
        if *v <= target {
            let tx = conn.transaction()?;
            migrate(&tx)?;
            tx.commit()?;
        }
    }
    Ok(())
}

/// V1: Initial schema — notes, links, media_refs, annotations.
fn migrate_v1(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS notes (
            id          TEXT PRIMARY KEY,
            title       TEXT NOT NULL DEFAULT 'Untitled',
            content     TEXT NOT NULL DEFAULT '',
            tags        TEXT NOT NULL DEFAULT '[]',
            created_at  INTEGER NOT NULL,
            updated_at  INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS links (
            from_id     TEXT NOT NULL,
            to_id       TEXT NOT NULL,
            PRIMARY KEY (from_id, to_id),
            FOREIGN KEY (from_id) REFERENCES notes(id) ON DELETE CASCADE,
            FOREIGN KEY (to_id)   REFERENCES notes(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS media_refs (
            id          TEXT PRIMARY KEY,
            note_id     TEXT NOT NULL,
            media_type  TEXT NOT NULL,
            path        TEXT NOT NULL,
            meta        TEXT NOT NULL DEFAULT '{}',
            FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS annotations (
            id          TEXT PRIMARY KEY,
            note_id     TEXT NOT NULL,
            media_id    TEXT NOT NULL,
            kind        TEXT NOT NULL,
            position    TEXT NOT NULL,
            content     TEXT NOT NULL DEFAULT '',
            created_at  INTEGER NOT NULL,
            FOREIGN KEY (note_id)  REFERENCES notes(id)  ON DELETE CASCADE,
            FOREIGN KEY (media_id) REFERENCES media_refs(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS favourites (
            note_id     TEXT PRIMARY KEY,
            FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE
        );

        INSERT INTO schema_version (version) VALUES (1);
        ",
    )
}

/// V2: Add favourites table (was missing from v1 for existing databases).
fn migrate_v2(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS favourites (
            note_id TEXT PRIMARY KEY,
            FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE
        );

        INSERT INTO schema_version (version) VALUES (2);
        ",
    )
}

/// V3: Local vector store for the AI/RAG layer.
///
/// Each note is split into chunks; every chunk gets an embedding vector
/// (produced by whichever AI provider the user configured). Vectors are
/// stored as a raw little-endian f32 BLOB plus their dimension, so cosine
/// search can be done entirely in Rust without a vector-DB dependency.
fn migrate_v3(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS embeddings (
            id          TEXT PRIMARY KEY,
            note_id     TEXT NOT NULL,
            chunk_index INTEGER NOT NULL,
            chunk_text  TEXT NOT NULL,
            vector      BLOB NOT NULL,
            dim         INTEGER NOT NULL,
            model       TEXT NOT NULL,
            created_at  INTEGER NOT NULL,
            FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_embeddings_note ON embeddings(note_id);

        INSERT INTO schema_version (version) VALUES (3);
        ",
    )
}

/// V4: AI chat conversations (history for both "Focused AI Assist" and "AI Chat").
///
/// One row per conversation. `messages` is a JSON array of the mode's message
/// union and `scope` is the focused-mode scope snapshot (null for free chat) —
/// stored as JSON columns, matching how `notes.tags` / annotation positions are
/// persisted. Plenty for personal scale; revisit only if a single conversation
/// grows large enough that rewriting the blob per turn is noticeable.
fn migrate_v4(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS conversations (
            id          TEXT PRIMARY KEY,
            mode        TEXT NOT NULL,
            title       TEXT NOT NULL DEFAULT 'New chat',
            messages    TEXT NOT NULL DEFAULT '[]',
            scope       TEXT,
            created_at  INTEGER NOT NULL,
            updated_at  INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_conversations_mode_updated
            ON conversations(mode, updated_at);

        INSERT INTO schema_version (version) VALUES (4);
        ",
    )
}

/// V5: AI presets — reusable response Styles and Skills (Claude-style).
///
/// Both are "a named instruction that augments the system prompt", so they share
/// one table keyed by `kind` ('style' | 'skill'). `body` holds the instruction
/// text. Projects (with their own knowledge base) get a separate later migration.
fn migrate_v5(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS ai_presets (
            id          TEXT PRIMARY KEY,
            kind        TEXT NOT NULL,
            name        TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            body        TEXT NOT NULL DEFAULT '',
            created_at  INTEGER NOT NULL,
            updated_at  INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_ai_presets_kind ON ai_presets(kind);

        INSERT INTO schema_version (version) VALUES (5);
        ",
    )
}

/// V6: AI Projects — a project carries custom instructions plus a knowledge base
/// (attached notes and uploaded files) that grounds every chat inside it.
/// Conversations gain a nullable `project_id` so chats can belong to a project.
fn migrate_v6(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS ai_projects (
            id           TEXT PRIMARY KEY,
            name         TEXT NOT NULL,
            description  TEXT NOT NULL DEFAULT '',
            instructions TEXT NOT NULL DEFAULT '',
            created_at   INTEGER NOT NULL,
            updated_at   INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS ai_project_knowledge (
            id          TEXT PRIMARY KEY,
            project_id  TEXT NOT NULL,
            kind        TEXT NOT NULL,   -- 'note' | 'file'
            ref_id      TEXT NOT NULL,   -- note id, or asset filename
            label       TEXT NOT NULL DEFAULT '',
            created_at  INTEGER NOT NULL,
            FOREIGN KEY (project_id) REFERENCES ai_projects(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_project_knowledge_project ON ai_project_knowledge(project_id);

        ALTER TABLE conversations ADD COLUMN project_id TEXT;
        CREATE INDEX IF NOT EXISTS idx_conversations_project ON conversations(project_id);

        INSERT INTO schema_version (version) VALUES (6);
        ",
    )
}

/// V7: Dashboard data — media import timestamps (for "Recent imports"), a per-
/// project color, and a reading-progress table (for "Continue learning").
fn migrate_v7(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "
        ALTER TABLE media_refs ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0;
        UPDATE media_refs SET created_at = (CAST(strftime('%s','now') AS INTEGER) * 1000) WHERE created_at = 0;

        ALTER TABLE ai_projects ADD COLUMN color TEXT;

        CREATE TABLE IF NOT EXISTS note_progress (
            note_id    TEXT PRIMARY KEY,
            progress   REAL NOT NULL DEFAULT 0,
            updated_at INTEGER NOT NULL,
            FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE
        );

        INSERT INTO schema_version (version) VALUES (7);
        ",
    )
}

/// V8: Workspaces — named groups that organize notes without separate vaults.
/// Notes stay global; membership is many-to-many (a note can be in several
/// workspaces). Collections are lightweight sub-groups inside a workspace. All
/// junctions cascade on note/workspace/collection delete, so removing a note from
/// a workspace only drops the association — it never deletes the note.
fn migrate_v8(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS workspaces (
            id          TEXT PRIMARY KEY,
            name        TEXT NOT NULL,
            icon        TEXT NOT NULL DEFAULT '',
            color       TEXT,
            description TEXT NOT NULL DEFAULT '',
            created_at  INTEGER NOT NULL,
            updated_at  INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS workspace_notes (
            workspace_id TEXT NOT NULL,
            note_id      TEXT NOT NULL,
            pinned       INTEGER NOT NULL DEFAULT 0,
            added_at     INTEGER NOT NULL,
            PRIMARY KEY (workspace_id, note_id),
            FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE,
            FOREIGN KEY (note_id)      REFERENCES notes(id)      ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS collections (
            id           TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL,
            name         TEXT NOT NULL,
            created_at   INTEGER NOT NULL,
            FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS collection_notes (
            collection_id TEXT NOT NULL,
            note_id       TEXT NOT NULL,
            added_at      INTEGER NOT NULL,
            PRIMARY KEY (collection_id, note_id),
            FOREIGN KEY (collection_id) REFERENCES collections(id) ON DELETE CASCADE,
            FOREIGN KEY (note_id)       REFERENCES notes(id)       ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_workspace_notes_note ON workspace_notes(note_id);
        CREATE INDEX IF NOT EXISTS idx_collections_workspace ON collections(workspace_id);
        CREATE INDEX IF NOT EXISTS idx_collection_notes_note ON collection_notes(note_id);

        INSERT INTO schema_version (version) VALUES (8);
        ",
    )
}

/// V9: Workspace canvases — a freeform, spatial board per workspace. The whole
/// board (nodes / edges / freehand drawings) is stored as one JSON document
/// (JSON-Canvas-compatible shape) in `data`. Multi-canvas-ready (a workspace can
/// hold several); cascades on workspace delete so a removed workspace drops its
/// canvases while its notes stay global.
fn migrate_v9(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS canvases (
            id           TEXT PRIMARY KEY,
            workspace_id TEXT NOT NULL,
            title        TEXT NOT NULL DEFAULT 'Canvas',
            data         TEXT NOT NULL DEFAULT '{\"nodes\":[],\"edges\":[],\"drawings\":[]}',
            created_at   INTEGER NOT NULL,
            updated_at   INTEGER NOT NULL,
            FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_canvases_workspace ON canvases(workspace_id);

        INSERT INTO schema_version (version) VALUES (9);
        ",
    )
}

/// V10: Link-preview cache — Open-Graph metadata for embedded web pages (the
/// `![webpage](url)` note embed + canvas link nodes), keyed by URL so a page's
/// card isn't re-fetched on every render.
fn migrate_v10(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS link_previews (
            url         TEXT PRIMARY KEY,
            title       TEXT NOT NULL DEFAULT '',
            description TEXT NOT NULL DEFAULT '',
            image       TEXT NOT NULL DEFAULT '',
            favicon     TEXT NOT NULL DEFAULT '',
            site_name   TEXT NOT NULL DEFAULT '',
            fetched_at  INTEGER NOT NULL
        );

        INSERT INTO schema_version (version) VALUES (10);
        ",
    )
}

/// V11: Theme Studio — token-level theming. `json` is the opaque theme object
/// (tokens/fonts/density/...) the frontend owns; Rust never parses it, the same
/// treatment as canvas `data` and conversation `messages`. Built-in presets and
/// the user's saved custom themes are rows with `is_builtin` distinguishing them;
/// the currently-active theme (which may be a hand-edited, unsaved variant) lives
/// in a sentinel row keyed by `__active__` so it persists across restarts without
/// polluting the saved-themes list.
fn migrate_v11(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS themes (
            id          TEXT PRIMARY KEY,
            name        TEXT NOT NULL,
            json        TEXT NOT NULL,
            is_builtin  INTEGER NOT NULL DEFAULT 0,
            created_at  INTEGER NOT NULL
        );

        INSERT INTO schema_version (version) VALUES (11);
        ",
    )
}

/// V12: Per-note media layout — presentation metadata (width/alignment/caption)
/// for media embeds, kept OUT of the note's markdown (which stays the portable,
/// presentation-free source of truth). Keyed by `media_key` (asset URL + document-
/// order occurrence ordinal, computed by remarkJnana / the CM6 decoration walk) so
/// duplicate embeds of the same file get independent layout. `json` is opaque to
/// Rust — same treatment as canvas `data` / themes `json`. Its own table (not a
/// notes column) so resizing never touches `notes.updated_at` or triggers the
/// note-saved cascade (search re-index, link sync, etc.).
fn migrate_v12(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS note_media_layout (
            note_id     TEXT NOT NULL,
            media_key   TEXT NOT NULL,
            json        TEXT NOT NULL,
            PRIMARY KEY (note_id, media_key),
            FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE
        );

        INSERT INTO schema_version (version) VALUES (12);
        ",
    )
}

/// V13: Virtual folders — a single global folder tree that gives Obsidian
/// migrants the "vault" front door they expect, without any real filesystem
/// directories (virtual rows sidestep cross-platform path landmines: case
/// sensitivity, illegal chars, MAX_PATH, reserved names). Deliberately
/// SINGLE-parent — a note lives in exactly one folder (or is unfiled) — which is
/// what makes a folder feel like a folder. Hence a nullable `folder_id` COLUMN on
/// `notes`, not a junction table (junctions cover the "lives in many" need via
/// tags/collections/workspaces). Folders are an extra lens, never a container:
/// deleting a folder cascades its sub-folders but only SET NULLs its notes'
/// `folder_id` (they survive, unfiled) — the FK does this automatically under
/// `PRAGMA foreign_keys = ON`.
fn migrate_v13(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS folders (
            id          TEXT PRIMARY KEY,
            parent_id   TEXT REFERENCES folders(id) ON DELETE CASCADE,
            name        TEXT NOT NULL,
            position    INTEGER NOT NULL DEFAULT 0,
            created_at  INTEGER NOT NULL,
            updated_at  INTEGER NOT NULL
        );

        -- Nullable so existing notes are 'unfiled' (NULL); SET NULL keeps notes
        -- alive when their folder is deleted. Adding a column with a NULL-default
        -- FK reference is allowed by SQLite's ALTER TABLE ADD COLUMN.
        ALTER TABLE notes ADD COLUMN folder_id TEXT REFERENCES folders(id) ON DELETE SET NULL;

        INSERT INTO schema_version (version) VALUES (13);
        ",
    )
}

/// V14: Vaults — the Obsidian-style top-level container. Each note and folder
/// belongs to exactly one vault; the file explorer shows one active vault's tree
/// at a time. A single default vault is seeded and all pre-existing notes/folders
/// backfilled into it (so the upgrade is invisible until the user makes a second
/// vault). Deleting a vault cascades its folders; its notes are reassigned by the
/// `delete_vault` command before the row goes (the FK's SET NULL is only a
/// safety net — the app never orphans a note). `folder_id`'s vault must match the
/// note's vault, an invariant maintained by `set_note_folder`.
fn migrate_v14(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS vaults (
            id          TEXT PRIMARY KEY,
            name        TEXT NOT NULL,
            position    INTEGER NOT NULL DEFAULT 0,
            created_at  INTEGER NOT NULL,
            updated_at  INTEGER NOT NULL
        );

        -- Seed the default vault every existing note/folder folds into.
        INSERT INTO vaults (id, name, position, created_at, updated_at)
        VALUES ('vault-default', 'My Vault', 0,
                CAST(strftime('%s','now') AS INTEGER) * 1000,
                CAST(strftime('%s','now') AS INTEGER) * 1000);

        ALTER TABLE notes   ADD COLUMN vault_id TEXT REFERENCES vaults(id) ON DELETE SET NULL;
        ALTER TABLE folders ADD COLUMN vault_id TEXT REFERENCES vaults(id) ON DELETE CASCADE;

        UPDATE notes   SET vault_id = 'vault-default';
        UPDATE folders SET vault_id = 'vault-default';

        INSERT INTO schema_version (version) VALUES (14);
        ",
    )
}

/// V15: Vault-scope workspaces and AI projects. Both are now Obsidian-style
/// per-vault: a workspace/project belongs to one vault (like notes/folders), so
/// switching the active vault swaps which ones are shown. Backfilled into the
/// default vault. Cascades when a vault is deleted (its workspaces/projects — and
/// their junction rows — go with it), consistent with folders.
fn migrate_v15(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "
        ALTER TABLE workspaces  ADD COLUMN vault_id TEXT REFERENCES vaults(id) ON DELETE CASCADE;
        ALTER TABLE ai_projects ADD COLUMN vault_id TEXT REFERENCES vaults(id) ON DELETE CASCADE;

        UPDATE workspaces  SET vault_id = 'vault-default';
        UPDATE ai_projects SET vault_id = 'vault-default';

        INSERT INTO schema_version (version) VALUES (15);
        ",
    )
}

/// V16: Vault-scope AI conversations. Chat history is per-vault (like workspaces
/// / projects), so a new vault starts with an empty history instead of showing
/// another vault's chats. Backfilled into the default vault; cascades on vault
/// delete.
fn migrate_v16(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "
        ALTER TABLE conversations ADD COLUMN vault_id TEXT REFERENCES vaults(id) ON DELETE CASCADE;
        UPDATE conversations SET vault_id = 'vault-default';

        INSERT INTO schema_version (version) VALUES (16);
        ",
    )
}

/// V17: Plugin-defined note types + plugin storage. `notes.kind` tags a note with
/// a registered note-type id (NULL = plain markdown, the default), so a plugin can
/// supply a custom view/editor while the note keeps riding folders/vaults/graph/
/// export as ordinary content. `plugin_kv` is a per-plugin opaque-JSON key/value
/// store (side-state a plugin needs beyond note content — e.g. a flashcard deck's
/// SM-2 schedule); Rust never parses `value`, same as themes/canvas blobs.
fn migrate_v17(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "
        ALTER TABLE notes ADD COLUMN kind TEXT;

        CREATE TABLE IF NOT EXISTS plugin_kv (
            plugin_id TEXT NOT NULL,
            key       TEXT NOT NULL,
            value     TEXT NOT NULL,
            PRIMARY KEY (plugin_id, key)
        );

        INSERT INTO schema_version (version) VALUES (17);
        ",
    )
}

/// V18: Soft-delete. A non-null `deleted_at` (epoch ms) marks a note as trashed;
/// normal loads (`fetch_all_notes`) exclude those rows so the note vanishes
/// app-wide while its row/links/assets stay intact for a lossless restore.
fn migrate_v18(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "
        ALTER TABLE notes ADD COLUMN deleted_at INTEGER;
        INSERT INTO schema_version (version) VALUES (18);
        ",
    )
}

/// V19: Unify canvases into notes. Each per-workspace `canvases` row becomes a
/// `notes` row with `kind='canvas'` (content = the board JSON) plus a
/// `workspace_notes` junction row, so a canvas rides folders/vaults/search/export/
/// trash like any note and can be created anywhere. The canvas id is reused as the
/// note id (both UUIDs — no collision). The `canvases` table is intentionally left
/// intact as a rollback net; removal is deferred to a later migration + command
/// cleanup once this is proven in the field. Guards make the batch safe to re-run.
fn migrate_v19(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "
        INSERT INTO notes (id, title, content, tags, kind, vault_id, folder_id, created_at, updated_at)
        SELECT c.id, c.title, c.data, '[]', 'canvas',
               COALESCE((SELECT w.vault_id FROM workspaces w WHERE w.id = c.workspace_id), 'vault-default'),
               NULL, c.created_at, c.updated_at
        FROM canvases c
        WHERE NOT EXISTS (SELECT 1 FROM notes n WHERE n.id = c.id);

        INSERT OR IGNORE INTO workspace_notes (workspace_id, note_id, pinned, added_at)
        SELECT c.workspace_id, c.id, 0, c.created_at FROM canvases c;

        INSERT INTO schema_version (version) VALUES (19);
        ",
    )
}

/// V20: Searchable attachment text. Extracted plain text from a note's PDF
/// (and, later, other document) attachments, so PDF contents become findable by
/// keyword and semantic search. One row per (note, file); re-extraction replaces
/// it. Keyed by note so it cascades on note delete. `text` is opaque to Rust.
fn migrate_v20(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "
        CREATE TABLE IF NOT EXISTS attachment_text (
            note_id    TEXT NOT NULL,
            filename   TEXT NOT NULL,
            text       TEXT NOT NULL,
            updated_at INTEGER NOT NULL,
            PRIMARY KEY (note_id, filename),
            FOREIGN KEY (note_id) REFERENCES notes(id) ON DELETE CASCADE
        );

        INSERT INTO schema_version (version) VALUES (20);
        ",
    )
}

/// V21: Storage foundation for Adaptive Rules — user-authored AI rules per vault
/// (`ai_rules`), an optional many-to-many attachment of rules to AI projects
/// (`ai_project_rules`), and a `conversations.rule_ids` column recording which
/// rules applied to a given chat.
fn migrate_v21(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS ai_rules (
            id TEXT PRIMARY KEY,
            vault_id TEXT NOT NULL REFERENCES vaults(id) ON DELETE CASCADE,
            name TEXT NOT NULL DEFAULT '',
            text TEXT NOT NULL DEFAULT '',
            critical INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS ai_project_rules (
            project_id TEXT NOT NULL REFERENCES ai_projects(id) ON DELETE CASCADE,
            rule_id TEXT NOT NULL REFERENCES ai_rules(id) ON DELETE CASCADE,
            PRIMARY KEY (project_id, rule_id)
        );
        ALTER TABLE conversations ADD COLUMN rule_ids TEXT;
        INSERT INTO schema_version VALUES (21);",
    )
}

/// V22: per-conversation system prompt (`conversations.system_prompt`).
fn migrate_v22(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "ALTER TABLE conversations ADD COLUMN system_prompt TEXT;
        INSERT INTO schema_version VALUES (22);",
    )
}

/// V23: workspaces can be archived (`workspaces.archived_at`, ms epoch; NULL = active).
fn migrate_v23(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "ALTER TABLE workspaces ADD COLUMN archived_at INTEGER;
        INSERT INTO schema_version VALUES (23);",
    )
}

/// Must match `AUTO_TAG_PREFIXES` in src/core/tags.ts. A tag with one of these
/// prefixes is treated as system-owned and dropped by `inferTags` on the next save.
const AUTO_TAG_PREFIXES: &[&str] = &["has:", "long-form"];

/// Mirrors `TagEditor.addTag`: trim, lowercase, each whitespace run becomes `-`.
fn normalize_tag(name: &str) -> String {
    name.split_whitespace().collect::<Vec<_>>().join("-").to_lowercase()
}

/// V24: workspace collections become tags. Each member note gets its collections'
/// normalised names appended to `tags` (existing order kept, no duplicates, empty
/// names skipped, a name that would look automatic gets a `collection-` prefix),
/// then both collection tables are dropped (their indexes go with
/// them). `updated_at` is left alone — a structural change, not a user edit. A note
/// whose `tags` isn't a JSON string array is left untouched and logged.
fn migrate_v24(conn: &Connection) -> Result<()> {
    // (note_id, tags JSON, collection names in creation order), one entry per note.
    let mut by_note: Vec<(String, String, Vec<String>)> = Vec::new();
    {
        let mut stmt = conn.prepare(
            "SELECT cn.note_id, n.tags, c.name FROM collection_notes cn
             JOIN collections c ON c.id = cn.collection_id
             JOIN notes n ON n.id = cn.note_id
             ORDER BY cn.note_id, c.created_at, c.id",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?))
        })?;
        for row in rows {
            let (note_id, tags, name) = row?;
            match by_note.last_mut() {
                Some((id, _, names)) if *id == note_id => names.push(name),
                _ => by_note.push((note_id, tags, vec![name])),
            }
        }
    }

    for (note_id, raw, names) in by_note {
        let mut tags: Vec<String> = match serde_json::from_str(&raw) {
            Ok(t) => t,
            Err(e) => {
                log::warn!("migrate_v24: note {} tags not a JSON string array, left as is ({:?})", note_id, e.classify());
                continue;
            }
        };
        let before = tags.len();
        for mut tag in names.iter().map(|n| normalize_tag(n)) {
            if AUTO_TAG_PREFIXES.iter().any(|p| tag.starts_with(p)) {
                tag = format!("collection-{}", tag); // else it would look automatic and be dropped
            }
            if !tag.is_empty() && !tags.contains(&tag) {
                tags.push(tag);
            }
        }
        if tags.len() != before {
            let json = serde_json::to_string(&tags).expect("Vec<String> always serializes");
            conn.execute("UPDATE notes SET tags = ?1 WHERE id = ?2", rusqlite::params![json, note_id])?;
        }
    }

    conn.execute_batch(
        "DROP TABLE collection_notes;
        DROP TABLE collections;
        INSERT INTO schema_version VALUES (24);",
    )
}

/// V25: background agent runs. `notes.staged_at` hides a note (NULL = live) until its
/// review folder is accepted; `folders.review_expires_at`/`agent_run_id` mark a review
/// folder; `agent_runs` stores each run's steps, transcript and result.
fn migrate_v25(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "ALTER TABLE notes ADD COLUMN staged_at INTEGER;
        ALTER TABLE folders ADD COLUMN review_expires_at INTEGER;
        ALTER TABLE folders ADD COLUMN agent_run_id TEXT;
        CREATE TABLE agent_runs (
            id TEXT PRIMARY KEY,
            agent_id TEXT NOT NULL,
            vault_id TEXT NOT NULL REFERENCES vaults(id) ON DELETE CASCADE,
            prompt TEXT NOT NULL,
            status TEXT NOT NULL,
            steps TEXT NOT NULL DEFAULT '[]',
            transcript TEXT NOT NULL DEFAULT '[]',
            answer TEXT NOT NULL DEFAULT '',
            error TEXT,
            review_folder_id TEXT,
            step_count INTEGER NOT NULL DEFAULT 0,
            note_count INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );
        INSERT INTO schema_version VALUES (25);",
    )
}

/// V26: agents in chats. Conversations remember the agent that started them; runs link
/// back to their chat and carry skills; skills can be attached to agents; user-defined
/// agents and their tool grants (keyed by a fingerprint) get their own tables.
fn migrate_v26(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "ALTER TABLE conversations ADD COLUMN agent_id TEXT;
        ALTER TABLE conversations ADD COLUMN agent_source TEXT;
        ALTER TABLE conversations ADD COLUMN agent_source_ref TEXT;
        ALTER TABLE agent_runs ADD COLUMN conversation_id TEXT;
        ALTER TABLE agent_runs ADD COLUMN skill_ids TEXT NOT NULL DEFAULT '[]';
        ALTER TABLE ai_presets ADD COLUMN agents TEXT NOT NULL DEFAULT '[]';
        CREATE TABLE ai_agents (
            id TEXT PRIMARY KEY,
            definition TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );
        CREATE TABLE agent_grants (
            agent_id TEXT PRIMARY KEY,
            fingerprint TEXT NOT NULL,
            granted_at INTEGER NOT NULL
        );
        CREATE INDEX idx_agent_runs_conversation ON agent_runs(conversation_id);
        INSERT INTO schema_version VALUES (26);",
    )
}

/// V27: per-agent permission rows replace `agent_grants`. Every old grant becomes the
/// agent's "Run without asking" row (same fingerprint, so it stays valid). Runs gain
/// a parent link and a "someone waited on this" flag for agent-starts-agent.
fn migrate_v27(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TABLE agent_permissions (
            agent_id TEXT NOT NULL,
            permission_id TEXT NOT NULL,
            target TEXT NOT NULL,
            label TEXT NOT NULL DEFAULT '',
            decision TEXT NOT NULL CHECK(decision IN ('ask','allow','refuse')),
            fingerprint TEXT NOT NULL,
            PRIMARY KEY (agent_id, permission_id, target)
        );
        INSERT INTO agent_permissions (agent_id, permission_id, target, label, decision, fingerprint)
            SELECT agent_id, 'jnana.runWithoutAsking', '*', '', 'allow', fingerprint FROM agent_grants;
        DROP TABLE agent_grants;
        ALTER TABLE agent_runs ADD COLUMN parent_run_id TEXT;
        ALTER TABLE agent_runs ADD COLUMN waited_on INTEGER NOT NULL DEFAULT 0;
        INSERT INTO schema_version VALUES (27);",
    )
}

/// V28: a run's hand-off depth (1 = started by a person), stored at launch so it survives
/// discarding the run's parent. Older rows read as 1; the app also walks the parent chain.
fn migrate_v28(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "ALTER TABLE agent_runs ADD COLUMN depth INTEGER NOT NULL DEFAULT 1;
        INSERT INTO schema_version VALUES (28);",
    )
}

/// V29: staged items — non-note agent output (flashcard decks, canvases…) held in a review
/// folder until approved. `payload` is JSON owned by the frontend.
fn migrate_v29(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TABLE staged_items (
            id TEXT PRIMARY KEY,
            folder_id TEXT NOT NULL,
            kind TEXT NOT NULL,
            title TEXT NOT NULL,
            payload TEXT NOT NULL,
            created_at INTEGER NOT NULL
        );
        CREATE INDEX idx_staged_items_folder ON staged_items(folder_id);
        INSERT INTO schema_version VALUES (29);",
    )
}

/// V30: agent tools made with a form. `definition` is JSON; keys and program
/// confirmations live outside the database (see commands/user_tools.rs).
fn migrate_v30(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TABLE ai_tools (
            id TEXT PRIMARY KEY,
            definition TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );
        INSERT INTO schema_version VALUES (30);",
    )
}

/// V31: note templates (JSON definitions, never notes), the answers kept with a
/// note made from one, and which workspace template a workspace came from.
fn migrate_v31(conn: &Connection) -> Result<()> {
    conn.execute_batch(
        "CREATE TABLE note_templates (
            id TEXT PRIMARY KEY,
            definition TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );
        CREATE TABLE note_fields (
            note_id TEXT PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
            template_id TEXT NOT NULL,
            answers TEXT NOT NULL,
            updated_at INTEGER NOT NULL
        );
        CREATE INDEX idx_note_fields_template ON note_fields(template_id);
        ALTER TABLE workspaces ADD COLUMN template TEXT;
        INSERT INTO schema_version VALUES (31);",
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    #[test]
    fn test_run_migrations() {
        let mut conn = Connection::open_in_memory().unwrap();
        let result = run_migrations(&mut conn);
        assert!(result.is_ok());

        // Verify version is at LATEST_VERSION (the tripwire in run_migrations
        // keeps LATEST_VERSION honest against the migrations list).
        let version: i32 = conn
            .query_row("SELECT MAX(version) FROM schema_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, LATEST_VERSION);
        assert_eq!(LATEST_VERSION, 31);

        // ai_rules + ai_project_rules exist
        let n: i64 = conn
            .query_row(
                "SELECT count(*) FROM sqlite_master WHERE type='table' AND name IN ('ai_rules','ai_project_rules')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(n, 2);

        // Verify tables exist
        let mut stmt = conn.prepare("SELECT name FROM sqlite_master WHERE type='table'").unwrap();
        let tables: Vec<String> = stmt.query_map([], |r| r.get(0)).unwrap().collect::<Result<_, _>>().unwrap();
        drop(stmt); // release the immutable borrow before re-running migrations below

        assert!(tables.contains(&"notes".to_string()));
        assert!(tables.contains(&"links".to_string()));
        assert!(tables.contains(&"embeddings".to_string()));
        assert!(tables.contains(&"conversations".to_string()));
        assert!(tables.contains(&"ai_presets".to_string()));
        assert!(tables.contains(&"ai_projects".to_string()));
        assert!(tables.contains(&"ai_project_knowledge".to_string()));
        assert!(tables.contains(&"note_progress".to_string()));
        assert!(tables.contains(&"workspaces".to_string()));
        assert!(tables.contains(&"workspace_notes".to_string()));
        // v24 folded collections into tags and dropped both tables
        assert!(!tables.contains(&"collections".to_string()));
        assert!(!tables.contains(&"collection_notes".to_string()));
        assert!(tables.contains(&"canvases".to_string()));
        assert!(tables.contains(&"link_previews".to_string()));
        assert!(tables.contains(&"themes".to_string()));
        assert!(tables.contains(&"note_media_layout".to_string()));
        assert!(tables.contains(&"folders".to_string()));
        assert!(tables.contains(&"vaults".to_string()));
        assert!(tables.contains(&"plugin_kv".to_string()));
        assert!(tables.contains(&"agent_runs".to_string()));
        assert!(tables.contains(&"staged_items".to_string()));
        assert!(tables.contains(&"ai_agents".to_string()));
        assert!(
            conn.prepare("SELECT id, definition, created_at, updated_at FROM ai_tools LIMIT 0").is_ok(),
            "ai_tools table should exist"
        );
        assert!(tables.contains(&"agent_permissions".to_string()));
        assert!(!tables.contains(&"agent_grants".to_string()));
        assert!(tables.contains(&"attachment_text".to_string()));

        // v18 added notes.deleted_at
        let has_deleted_at: bool = conn
            .prepare("SELECT deleted_at FROM notes LIMIT 0")
            .is_ok();
        assert!(has_deleted_at, "notes.deleted_at column should exist");

        // v23 added workspaces.archived_at
        assert!(
            conn.prepare("SELECT archived_at FROM workspaces LIMIT 0").is_ok(),
            "workspaces.archived_at column should exist"
        );

        // v31 added the template tables and workspaces.template
        assert!(tables.contains(&"note_templates".to_string()));
        assert!(tables.contains(&"note_fields".to_string()));
        assert!(
            conn.prepare("SELECT template FROM workspaces LIMIT 0").is_ok(),
            "workspaces.template column should exist"
        );

        // Running again should be safe (idempotent)
        let result2 = run_migrations(&mut conn);
        assert!(result2.is_ok());
    }

    #[test]
    fn v31_keeps_existing_workspaces() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate_to(&mut conn, 30).unwrap();
        conn.execute("INSERT INTO workspaces (id, name, created_at, updated_at) VALUES ('ws1','WS',1,1)", []).unwrap();
        run_migrations(&mut conn).unwrap();
        let row: (String, Option<String>) = conn
            .query_row("SELECT name, template FROM workspaces WHERE id='ws1'", [], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap();
        assert_eq!(row, ("WS".to_string(), None));
    }

    /// V27: an old standing grant becomes the agent's "Run without asking" row.
    #[test]
    fn test_v27_grants_become_permission_rows() {
        let mut conn = Connection::open_in_memory().unwrap();
        migrate_to(&mut conn, 26).unwrap();
        conn.execute("INSERT INTO agent_grants (agent_id, fingerprint, granted_at) VALUES ('a1','fp1',5)", []).unwrap();
        run_migrations(&mut conn).unwrap();
        let row: (String, String, String, String, String, String) = conn
            .query_row(
                "SELECT agent_id, permission_id, target, label, decision, fingerprint FROM agent_permissions",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)),
            )
            .unwrap();
        assert_eq!(
            row,
            ("a1".into(), "jnana.runWithoutAsking".into(), "*".into(), "".into(), "allow".into(), "fp1".into())
        );
    }

    /// Simulate an old install stuck at v1, then upgrade the whole chain to
    /// LATEST_VERSION — the pre-existing note (and its favourite) must survive every
    /// step. Guards against a future migrate_vN dropping/rewriting existing data.
    #[test]
    fn test_migration_chain_from_v1_preserves_data() {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("CREATE TABLE schema_version (version INTEGER NOT NULL);").unwrap();

        // Bring the DB up to v1 only, the way run_migrations would (its own tx).
        {
            let tx = conn.transaction().unwrap();
            migrate_v1(&tx).unwrap();
            tx.commit().unwrap();
        }
        let v1: i32 = conn
            .query_row("SELECT MAX(version) FROM schema_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(v1, 1);

        // Seed data into the v1 schema.
        conn.execute(
            "INSERT INTO notes (id, title, content, created_at, updated_at) VALUES ('n1','Old Note','body',1,1)",
            [],
        )
        .unwrap();
        conn.execute("INSERT INTO favourites (note_id) VALUES ('n1')", []).unwrap();

        // Upgrade the rest of the way.
        run_migrations(&mut conn).unwrap();

        let version: i32 = conn
            .query_row("SELECT MAX(version) FROM schema_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, LATEST_VERSION);

        // The pre-existing note + favourite came through the full chain intact.
        let title: String = conn
            .query_row("SELECT title FROM notes WHERE id='n1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(title, "Old Note");
        let fav: i32 = conn
            .query_row("SELECT COUNT(*) FROM favourites WHERE note_id='n1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(fav, 1);
    }

    /// V19: a pre-existing per-workspace canvas becomes a `kind='canvas'` note
    /// filed into its workspace (junction row), reusing the canvas id.
    #[test]
    fn test_v19_canvas_becomes_note() {
        let mut conn = Connection::open_in_memory().unwrap();
        // Old install stopped at v18 (canvases + workspaces exist; kind column present).
        migrate_to(&mut conn, 18).unwrap();

        conn.execute(
            "INSERT INTO workspaces (id, name, created_at, updated_at) VALUES ('ws1','WS',1,1)",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO canvases (id, workspace_id, title, data, created_at, updated_at)
             VALUES ('cv1','ws1','My Board','{\"nodes\":[],\"edges\":[],\"drawings\":[]}',1,1)",
            [],
        )
        .unwrap();

        // Apply v19.
        run_migrations(&mut conn).unwrap();

        let (kind, content): (String, String) = conn
            .query_row(
                "SELECT kind, content FROM notes WHERE id='cv1'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(kind, "canvas");
        assert!(content.contains("nodes"), "canvas JSON should carry over as note content");

        let junction: i32 = conn
            .query_row(
                "SELECT COUNT(*) FROM workspace_notes WHERE workspace_id='ws1' AND note_id='cv1'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(junction, 1);

        // Pre-existing workspaces load as not archived after the later v23 column.
        let archived: Option<i64> = conn
            .query_row("SELECT archived_at FROM workspaces WHERE id='ws1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(archived, None);
    }

    #[test]
    fn normalize_tag_matches_tag_editor() {
        assert_eq!(normalize_tag("  Problem   Sets "), "problem-sets");
        assert_eq!(normalize_tag("Lectures"), "lectures");
        assert_eq!(normalize_tag("   "), "");
        assert_eq!(normalize_tag("A\tB\u{3000}C"), "a-b-c");
    }

    /// A v23 DB with workspace ws1 and the given (id, tags) notes, all updated_at=7.
    fn v23_with_notes(notes: &[(&str, &str)]) -> Connection {
        let mut conn = Connection::open_in_memory().unwrap();
        conn.execute_batch("PRAGMA foreign_keys = ON;").unwrap();
        migrate_to(&mut conn, 23).unwrap();
        conn.execute(
            "INSERT INTO workspaces (id, name, created_at, updated_at) VALUES ('ws1','WS',1,1)",
            [],
        )
        .unwrap();
        for (id, tags) in notes {
            conn.execute(
                "INSERT INTO notes (id, title, content, tags, created_at, updated_at) VALUES (?1,'t','c',?2,1,7)",
                rusqlite::params![id, tags],
            )
            .unwrap();
        }
        conn
    }

    /// Collection `cid` named `name` (created at `at`) holding `note_ids`.
    fn add_collection(conn: &Connection, cid: &str, name: &str, at: i64, note_ids: &[&str]) {
        conn.execute(
            "INSERT INTO collections (id, workspace_id, name, created_at) VALUES (?1,'ws1',?2,?3)",
            rusqlite::params![cid, name, at],
        )
        .unwrap();
        for n in note_ids {
            conn.execute(
                "INSERT INTO collection_notes (collection_id, note_id, added_at) VALUES (?1,?2,1)",
                rusqlite::params![cid, n],
            )
            .unwrap();
        }
    }

    fn tags_of(conn: &Connection, id: &str) -> String {
        conn.query_row("SELECT tags FROM notes WHERE id=?1", [id], |r| r.get(0)).unwrap()
    }

    #[test]
    fn v24_copies_collections_to_tags() {
        let mut conn = v23_with_notes(&[("n1", r#"["exam"]"#), ("n2", "[]"), ("n3", r#"["x"]"#)]);
        add_collection(&conn, "c1", "Lectures", 1, &["n1", "n2"]);
        add_collection(&conn, "c2", "Exam", 2, &["n1"]);
        add_collection(&conn, "c3", "   ", 3, &["n3"]); // empty after normalising: no tag
        run_migrations(&mut conn).unwrap();
        assert_eq!(tags_of(&conn, "n1"), r#"["exam","lectures"]"#);
        assert_eq!(tags_of(&conn, "n2"), r#"["lectures"]"#);
        assert_eq!(tags_of(&conn, "n3"), r#"["x"]"#);
    }

    #[test]
    fn v24_dedupes_same_normalised_name() {
        let mut conn = v23_with_notes(&[("n1", "[]")]);
        add_collection(&conn, "c1", "Problem Sets", 1, &["n1"]);
        add_collection(&conn, "c2", "problem  sets", 2, &["n1"]);
        run_migrations(&mut conn).unwrap();
        assert_eq!(tags_of(&conn, "n1"), r#"["problem-sets"]"#);
    }

    #[test]
    fn v24_leaves_bad_json_untouched() {
        let mut conn = v23_with_notes(&[("n1", "[]"), ("n2", "not json")]);
        add_collection(&conn, "c1", "Lectures", 1, &["n1", "n2"]);
        assert!(run_migrations(&mut conn).is_ok());
        assert_eq!(tags_of(&conn, "n2"), "not json");
        assert_eq!(tags_of(&conn, "n1"), r#"["lectures"]"#);
    }

    #[test]
    fn v24_drops_collection_tables_and_keeps_updated_at() {
        let mut conn = v23_with_notes(&[("n1", "[]"), ("gone", "[]")]);
        add_collection(&conn, "c1", "Lectures", 1, &["n1", "gone"]);
        // A deleted note's junction row cascades away before the migration sees it.
        conn.execute("DELETE FROM notes WHERE id='gone'", []).unwrap();
        run_migrations(&mut conn).unwrap();
        let version: i32 = conn
            .query_row("SELECT MAX(version) FROM schema_version", [], |r| r.get(0))
            .unwrap();
        assert_eq!(version, LATEST_VERSION);
        let left: i64 = conn
            .query_row(
                "SELECT count(*) FROM sqlite_master WHERE name IN
                 ('collections','collection_notes','idx_collections_workspace','idx_collection_notes_note')",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(left, 0);
        let updated: i64 = conn
            .query_row("SELECT updated_at FROM notes WHERE id='n1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(updated, 7);
        assert_eq!(tags_of(&conn, "n1"), r#"["lectures"]"#);
        let notes: i64 = conn.query_row("SELECT count(*) FROM notes", [], |r| r.get(0)).unwrap();
        assert_eq!(notes, 1);
    }

    #[test]
    fn v24_renames_tags_that_would_look_automatic() {
        assert_eq!(normalize_tag("Has: labs"), "has:-labs");
        let mut conn = v23_with_notes(&[("n1", "[]")]);
        add_collection(&conn, "c1", "Long-form essays", 1, &["n1"]);
        add_collection(&conn, "c2", "Has: labs", 2, &["n1"]);
        add_collection(&conn, "c3", "long-form  ESSAYS", 3, &["n1"]); // dedupes on the final tag
        add_collection(&conn, "c4", "Lectures", 4, &["n1"]);
        run_migrations(&mut conn).unwrap();
        assert_eq!(
            tags_of(&conn, "n1"),
            r#"["collection-long-form-essays","collection-has:-labs","lectures"]"#
        );
    }

    #[test]
    fn v24_tags_trashed_notes_too() {
        let mut conn = v23_with_notes(&[("n1", "[]")]);
        conn.execute("UPDATE notes SET deleted_at = 5 WHERE id='n1'", []).unwrap();
        add_collection(&conn, "c1", "Lectures", 1, &["n1"]);
        run_migrations(&mut conn).unwrap();
        assert_eq!(tags_of(&conn, "n1"), r#"["lectures"]"#);
    }
}
