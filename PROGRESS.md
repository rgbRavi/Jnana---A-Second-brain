# Jnana - Progress Log

## Status: Phases 1–3 complete; live editor, media layout, context menu, Desk (tabbed/split editor) + peek modal, text colour + highlight, **tables (inline grid editor + header colour)**, and performance improvements landed; release-hardening pass done. **Settings redesign shipped** — full-bleed chrome-free Settings with a left section nav + origin-returning Back button, a new **General** tab (`useGeneralSettings`: startup view, confirm-before-delete, date format, week start), restructured About, and **theme-native form controls** (`SettingSelect`/`SettingSlider`/`SettingToggle` in [SettingControls.tsx](src/ui/settings/SettingControls.tsx)) replacing every OS-default select/slider/checkbox. **Trash / soft-delete + retention shipped** — `notes.deleted_at` (migrate_v18), soft-delete on remove, a `/trash` view (Restore / Delete forever / Empty Trash), a `trashRetentionDays` setting, and a boot-time expiry purge. Heavy routes are now **lazy-loaded** (React.lazy + Suspense) to trim the cold-start bundle. **AI search + PDF text indexing shipped** — the Search view has a **keyword/AI toggle** (AI mode runs debounced semantic retrieval over the local RAG, de-duped per note, workspace-scoped), and **PDF contents are now searchable** by both keyword and AI: pdf.js extracts a note's `![pdf]` attachment text into an `attachment_text` table (migrate_v20, schema v20) on `note:saved`, feeding both the MiniSearch keyword index and the RAG chunker. **Adaptive Rules shipped** — user-authored **Rules** (a per-vault `ai_rules` library, migrate_v21, **schema v21**) selected per **session** (`conversations.rule_ids`) and per **project** (`ai_project_rules`, inherited by the project's chats), re-injected **front + tail** in AI chat/agent to hold instruction fidelity in long threads; refresh + selection are configurable strategies under a new **Settings → How the AI answers** (counters, plus experimental conversation-drift, rule-violation LLM-judge, and relevance-ranked `rag-topK`), each **degrading gracefully to the cheap defaults** when no AI is configured, with a local metrics ring buffer for A/B. **AI view reliability + UX pass shipped (2026-09-17)** — grounded requests stream (fixes 30s gateway 500s), replies keep running across chat/view switches, retry keeps answer versions, keyboard-reachable message menus, explicit mutually-exclusive modes with a mode line, markdown replies, a user-set note-context token budget with semantic passage selection, PDF text + images/scanned PDFs sent to vision models, image paste/drop in chat, multi-note quiz scope, and an opt-in glass theme effect (see [PLAN.md](PLAN.md)). **Motion plugins shipped** — a `motion` permission and a recoverable `ctx.motion` runtime (anchors, before-events, caps, fault limit, `mod+alt+m` panic chord, safe mode after an unclean launch, backup-before-install), per-moment conflict handling, and two built-in effects (crumple-to-bin, letter-to-Notes; off by default). **Plugin UI actions shipped** — `ctx.ui.registerAction` on both runtimes puts plugin items into note menus, the editor pane header and the sidebar, drawn by Jnana. **Markdown mirror shipped** — an opt-in, one-way live copy of every note as `.md` in a folder the user picks (SQLite stays the source of truth). **Release polish pass (2026-11-12)** — unknown routes fall back to Home, every Settings tab deep-links (`/settings/*`) and the last tab is remembered, Esc on a stacked confirm no longer closes the modal under it, more overlays close on Esc, a 900×600 minimum window, failed chat/project/preset/workspace writes now say so instead of updating the UI anyway, and **pending autosaves flush before the window closes** (`core/closeGuard.ts`). **Structured logging + Developer Log shipped** — one redacted, structured pipeline (`lib/logger.ts`) for app, plugins and Rust, an IPC wrapper tracing every command (`core/ipc.ts`), a Developer Log viewer (Settings → Developer), write-only `ctx.log` for plugins (built-in Canvas and Quiz included), a "doesn't log" note in the install prompt, and 5 × 5 MB log rotation (see [docs/logging.md](docs/logging.md)). **AI web access, presets and system prompts shipped (2026-11-13)** — chat web modes (Off / Always search / Let the model decide) through Rust `web_search` (Brave / Tavily / SearXNG) + `fetch_page_text` with checked citations or a sources list; quizzes from pasted links, web search or model knowledge with answer verification and dispute re-check; per-section provider presets (Chat, Embedding, Transcription, Deep research, Web search) stored Rust-side with write-only keys; optional global / preset / per-conversation system prompts for chat + Agent (`conversations.system_prompt`, migrate_v22, **schema v22**); reasoning display; composer toolbar show/hide + reorder. **Background agent runs + review folders shipped (2026-12-09, `feat/custom-agents`)** — migrate_v25 (**schema v25**: `notes.staged_at`, review-folder columns, `agent_runs`); a background run manager (one at a time, persisted per step, Interrupted → Resume), staged notes hidden from every notes query until the folder is approved (15-day expiry → Trash), the **Knowledge base creator** agent, and an "Agent runs" right-rail panel. **Agents in chats shipped (2026-12-10, `feat/custom-agents`)** — migrate_v26 (**schema v26**: agent columns on `conversations`/`agent_runs`, `ai_presets.agents`, `ai_agents`, `agent_grants`); every run belongs to a chat, `@Agent prompt` in Free Chat launches named agents (several at once, 429 backoff), user-defined agents with AI drafting and `.agent.json` import/export, an "Agents" right-rail panel, start-from-note/folder/dashboard, and skills that start agents (with per-agent standing approval). **Form-made agent tools built (2026-12-23, `feat/my-tools`)** — migrate_v30 (**schema v30**: `ai_tools`); users make agent tools with a form ("Call a web service" or "Run a program"), run only by Rust from the saved definition, with per-tool permission, keys and allowed programs kept in `agent_tools.json` outside the database, AI drafting and `.tool.json` import/export. **Change list built (2026-12-23, `feat/change-list`)** — agents propose small edits to existing notes (`propose_edit`, staged as `jnana.change` items, no migration), reviewed before/after one by one or all together; outdated changes are left in review, approved ones can be undone from the run card, and the built-in **Knowledge rectifier** agent uses it. **Note templates, phase 1 built (2026-12-24)** — migrate_v31 (**schema v31**: `note_templates`, `note_fields`, `workspaces.template`); templates are rows, never notes, so search, the graph and `[[` never see them; a picker, form and editor in one modal, `/template`, a student pack, AI drafting, `.template.json` import/export, and answers kept with the note (rail editing, frontmatter). Not yet checked by hand in the app. **Note templates, phase 2 built (2026-12-24, `feat/note-templates-ai`)** — no migration; `<<ai: …>>` sections written when a note is made (live on the Desk, saved after each one, Stop), agents write notes through a template (`create_note` takes its parameters from it, answers stored with the staged note), and a built-in **Concept** template used by the Knowledge base creator. Not yet checked by hand in the app. **Note templates, phase 3 built (2026-12-24, `feat/note-templates-rich`)** — no migration; the template body is written in the live editor with the formatting toolbar, two field types (**Long text** and **Table**), ` ```table ` blocks filled cell by cell, a results table in Lab report, and both types for agents and AI drafting. Not yet checked by hand in the app. **Liquid glass built (2026-12-29, `theme/liquid_glass`)** — glass levels Off / Floating / Blurlass / Overklass with bending edges in Chromium, one registration helper (`lib/glass`), `--glass-tint` in Theme Studio; checked in the app on Windows, not on macOS or Linux. **Next up:** auto-backup; further settings features (storage maintenance, app lock, …) planned in [docs/superpowers/plans/](docs/superpowers/plans/).

Last updated: 2026-11-12

---

## What is Jnana

Jnana is a local-first desktop knowledge app for students. It supports plain notes, PDFs, local
video, audio (record + transcribe), YouTube, images, web-page embeds, and document import. Notes
connect through wikilinks and a graph view, with **keyword search (MiniSearch) and an AI/semantic
search mode** over the local vector store — both of which also search **text extracted from PDF
attachments** — plus auto/user tags and favourites. **Workspaces** organize notes into named groups (notes stay global, many-to-many) — each
with an Overview, Notes, Graph and **Canvas** (a freeform spatial board). A global **Ctrl/⌘-` command palette** ties navigation together. The AI layer is a local
vector store in SQLite (embeddings per note chunk) with pluggable providers (OpenAI-compatible or
local Ollama), a Thread/Day analyzer, tag/link suggestions, graded quizzes, an agent loop, and an
optional per-workspace retrieval scope. **Theme Studio** (Settings → Appearance) gives token-level
theming — presets, derived accent, base swap, radius, a WCAG contrast guardrail, export/import —
applied live to the whole app and persisted to SQLite. Notes render through a **hybrid markdown
renderer** (`react-markdown` + `remark-gfm` + a custom plugin) — real headings/bold/lists/code/
tables alongside the app's own wikilink/timestamp/media/colour tokens — with a composer **format
toolbar** (bold/italic/headings/lists/…, plus **text-colour + highlight** swatches) for applying markdown without
typing syntax. A full **plugin system** ships too: custom note types, UI widgets, and commands, with
first-party built-ins (Flashcards, Pomodoro), a plugin manager, and installable third-party plugins
(local `.zip`/folder or a curated catalog).

---

## Tech Stack

| Layer | Choice | Notes |
|---|---|---|
| Desktop framework | Tauri v2 | Rust backend with WebView frontend |
| Frontend | React 19 + TypeScript | UI and hooks |
| Backend | Rust | File system, database, protocol handler, commands |
| Database | SQLite via rusqlite | Local persistence |
| Build tool | Vite 7 | Frontend build/dev tooling |
| Package manager | npm | Project package manager |
| Video player | Plyr 3 | Local video playback |
| PDF renderer | pdfjs-dist 5 | Canvas PDF rendering |
| Document conversion/extraction | LibreOffice + Pandoc | PDF conversion and plain-text extraction |
| Graph view | react-force-graph-2d | Note graph visualization |
| Markdown rendering | react-markdown + remark-gfm | AST renderer; custom `remarkJnana` plugin layers in the app's own tokens |

---

## Repository

GitHub: https://github.com/rgbRavi/Jnana---A-Second-brain

Clone and run:

```bash
git clone https://github.com/rgbRavi/Jnana---A-Second-brain.git
cd Jnana---A-Second-brain
npm install
npm run tauri dev
```

Prerequisites:
- Node.js v18+
- Rust + Cargo
- Microsoft C++ Build Tools on Windows

For document conversion:
- LibreOffice is preferred
- Pandoc is used for text extraction and as a fallback in document conversion

---

## Folder Structure

```text
Jnana---A-Second-brain/
|-- src/
|   |-- types/
|   |   `-- index.ts
|   |-- lib/
|   |   |-- eventBus.ts
|   |   |-- pluginRegistry.ts
|   |   `-- pluginWorker.ts
|   |-- core/
|   |   |-- notes.ts
|   |   |-- media.ts
|   |   `-- annotations.ts
|   |-- hooks/
|   |   |-- useNotes.ts
|   |   |-- useGraph.ts
|   |   |-- useAnnotations.ts
|   |   |-- useDocumentUpload.ts
|   |   |-- useNoteAttachments.ts
|   |   |-- usePendingMedia.ts
|   |   `-- usePdfAnnotations.ts
|   |-- ui/
|   |   |-- editor/
|   |   |   |-- NoteCreator.tsx
|   |   |   |-- NoteItem.tsx
|   |   |   `-- MarkdownLite.tsx
|   |   |-- graph/
|   |   |   `-- GraphView.tsx
|   |   |-- media/
|   |   |   |-- VideoPlayer.tsx
|   |   |   `-- PdfViewer.tsx
|   |   |-- AsyncImage.tsx
|   |   |-- AsyncYouTube.tsx
|   |   `-- NoteModal.tsx
|   |-- App.tsx
|   `-- App.css
|-- src-tauri/
|   |-- src/
|   |   |-- main.rs
|   |   |-- lib.rs
|   |   |-- commands/
|   |   |   |-- notes.rs
|   |   |   |-- media.rs
|   |   |   |-- assets.rs
|   |   |   `-- annotations.rs
|   |   `-- db/
|   |       |-- mod.rs
|   |       |-- schema.rs
|   |       `-- queries.rs
|   `-- Cargo.toml
`-- package.json
```

---

## Architecture Notes

### Import rule

```text
ui -> hooks -> core -> types
          -> lib
```

Current status:
- `ui/` does not import from `core/` directly
- UI attachment and PDF annotation flows were moved behind hooks
- `hooks/` are the main orchestration layer for UI actions

### Event bus

Cross-module communication uses `eventBus`.

Events in active use:
- `note:saved`
- `note:deleted`
- `link:created`
- `link:removed`
- `annotation:created`
- `annotation:updated`
- `annotation:deleted`
- `plugin:registered`

### Plugin system

A full plugin system ships, on **two runtimes**. `"runtime": "worker"` runs a plugin in a Web
Worker where every capability is answered by the host and an ungranted one is *refused* — a real
boundary. The default main-thread runtime is a trust decision instead: install-time consent bounds
what is recorded and shown, not what the code can reach.

What exists now:
- Registry + capability-gated context (`bus`, scoped `storage`, gated `notes` / `media` / `net`,
  `registerNoteType`, `ui`); both runtimes
- **Custom note types** — a typed note is still a `Note` (data in `content`, `notes.kind` column);
  read/edit choke-point (`NoteRenderer`) falls back to markdown; registry is reactive
- **UI widgets + commands** — floating widget tray (`PluginWidgetHost`) + command-palette entries,
  with user-rebindable **keyboard shortcuts** (`lib/pluginHotkeys.ts`)
- **Right-rail panels + fenced-block renderers** — React for main-thread plugins, or declared as
  **blocks** (`lib/pluginBlocks.ts`) so a sandboxed plugin can own them too
- **Attachments** — the `media` permission, separate from `notes`: list a note's media, read bytes
  (capped at 25 MB, checked in Rust), write a new asset
- **Themes + backdrops** — `registerTheme` / `setBackground` (`lib/pluginThemes.ts`): a plugin ships
  colour schemes and an animated backdrop as **validated token data**, never CSS. Themes are offered
  in Settings → Appearance and *copied* into the user's theme when picked, so uninstalling changes
  nothing they are looking at. Sandbox-safe
- **Plugin types** — a manifest declares `"type": "theme"` or `"utility"`. A label, not a capability
  gate: it groups and badges the Installed list (filter + sections + sort by name or install date)
  and lets the consent prompt flag a "theme" that also wants notes or the network
- **UI actions** — `ctx.ui.registerAction` (`lib/pluginActions.ts`) adds items to `note.menu`,
  `editor.toolbar` and `sidebar`. Declarative (validated, ≤ 3 per slot, drawn by Jnana), so sandboxed
  plugins can use it; the editor pane saves pending edits before `run`
- **Motion** — the `motion` permission gives main-thread plugins `ctx.motion` (`lib/motion/`):
  animations on add-only `data-anchor` targets, owned by a runtime that unload, the `mod+alt+m` panic
  chord, a fault limit and reduced motion can tear down. One plugin plays per app moment (user pick
  in Appearance → Motion). Installing asks to back up first; after an unclean launch motion plugins
  are skipped for one session
- **Per-plugin storage** (`plugin_kv` table, opaque JSON, scoped by id, 5 MB cap)
- **Loader** — install from a local `.zip`, an unpacked folder, or a curated remote **catalog**;
  built ESM entry loaded via a Blob URL with `react` rewritten to host shims
- **Consent + revocation** — preview → one-shot Rust-minted token → install; per-permission revoke
  afterwards; a "sandboxed plugins only" policy enforced at load
- **Runtime safety** — every API call rate-limited and counted (`guard`), workers heartbeat-watched,
  every plugin surface inside its own error boundary
- **Plugin manager** (Settings → Plugins) — Installed / Browse / Updates / Developer, with
  enable/disable, uninstall, storage clear, a Plugin Console, and scaffold/package/load-local/reload
- **Logging** — write-only `ctx.log` on both runtimes (budget-charged, validated, redacted); host-side
  lifecycle/permission-denial/API-call entries per plugin; the Plugin Console is a view of the app
  log, and Settings → Developer → Developer Log filters by plugin. Install consent notes a package
  whose entry module never logs
- **Built-ins**: Flashcard deck (note type + SM-2), Pomodoro (widget + commands), and motion effects
  (crumple-to-bin, letter-to-Notes; off by default, public API only)
- **Reference plugins** in `examples/`: `sample-plugin` (main thread, note type), `sample-worker-plugin`
  (sandboxed: command, block panel, fence), `sample-theme` (a theme plugin — no permissions, no build
  step), `sample-actions-plugin` ("Note Helpers" — sandboxed UI actions), `sample-motion-plugin`
  ("Confetti on Save") and `ink-portal-plugin` (ink wash on sidebar navigation), plus `plugin-testbed`
  (a manual harness claiming every surface at once)
- **Curated registry** — `JnanaApp/JnanaPlugins` catalog, with checksum + manifest agreement checked
  before the consent prompt

Still deferred: download **signature** verification (the catalog's `sha256` is not a signature),
rendered fenced blocks in **edit mode** (read mode only today), and a full route/tab extension
point.

### State ownership

`useNotes` is created once in `App.tsx`, and note CRUD flows through that hook.

### Link sync

`syncLinksForNote` parses `[[wikilink]]` titles in the WebView, then hands them
to the Rust `sync_links` command, which resolves titles and diffs the links
table inside SQLite in one transaction:
- new outbound links are added
- stale outbound links are removed
- inbound links from other notes are preserved
- the returned added/removed ids drive `link:created` / `link:removed` events

### Media pipeline

Local media import is split into two steps:

1. Copy file into assets storage
2. Register `media_refs` after the note exists

For new unsaved notes, deferred registration is handled through hook state in `usePendingMedia`.

### Annotation pipeline

PDF markup — highlights, freehand **ink** (`pdf_ink`), and **text boxes** (`pdf_text`) — is created
through `usePdfAnnotations` hook wrappers and stored in SQLite. All are overlay annotations in PDF
point space; the `.pdf` file is never modified. Kinds are opaque `TEXT`, so new ones need no migration.

The Rust `save_annotation` command ensures a matching `media_refs` row exists before inserting the
annotation (its catch-all maps any unknown kind to media_type `"pdf"`), which helps older or
partially-registered notes keep working. `update_annotation` mutates only `content`;
`update_annotation_position` was added for drag-to-move / text-colour changes to `position`.

### Asset protocol

The custom `jnana-asset://` scheme is served by Tauri and supports byte ranges for local video seeking. `Access-Control-Allow-Origin` reflects the app's own origins only.

On Linux, `<video>`/`<audio>` use `media_server.rs` instead: an HTTP server on a random `127.0.0.1` port, with a per-launch token and byte ranges, because WebKitGTK can't play media from a custom scheme. `mediaUrl()` picks the right URL.

---

## Database Schema

```sql
notes                 -- id, title, content, tags, created_at, updated_at
links                 -- from_id, to_id
media_refs            -- id, note_id, media_type, path, meta, created_at
annotations           -- id, note_id, media_id, kind, position, content, created_at
favourites            -- note_id
embeddings            -- id, note_id, chunk_index, chunk_text, vector, dim, model, created_at
conversations         -- AI chat history (v4); + project_id (v6)
ai_presets            -- reusable Styles/Skills (v5)
ai_projects           -- project instructions (v6)
ai_project_knowledge  -- a project's attached notes/files (v6)
note_progress         -- per-note reading progress 0..1 (v7)
workspaces            -- id, name, icon, color, description, created_at, updated_at (v8)
workspace_notes       -- workspace_id, note_id, pinned, added_at  (junction, v8)
collections           -- id, workspace_id, name, created_at (v8)
collection_notes      -- collection_id, note_id, added_at (junction, v8)
canvases              -- id, workspace_id, title, data (JSON-Canvas doc), created_at, updated_at (v9)
link_previews         -- url, title, description, image, favicon, site_name, fetched_at (v10)
themes                -- id, name, json (opaque theme object), is_builtin, created_at (v11)
note_media_layout     -- note_id, media_key, json (width/alignment/caption), PRIMARY KEY(note_id, media_key) (v12)
note_templates        -- id, definition (JSON), created_at, updated_at (v31)
note_fields           -- note_id, template_id, answers (JSON), updated_at (v31); workspaces also gained `template`
```

Notes:
- foreign keys are enabled; child + junction rows cascade on delete (removing a note/workspace only
  drops association rows — notes themselves stay global)
- WAL mode is enabled
- schema versioning is **currently at v18** — migrations: v2 favourites, v3 embeddings, v4
  conversations, v5 ai_presets, v6 ai_projects(+knowledge, conversations.project_id), v7 note_progress,
  v8 workspaces/collections, v9 canvases, v10 link_previews, v11 themes, v12 note_media_layout,
  v13 folders (notes.folder_id), v14 vaults (notes/folders.vault_id), v15 workspaces/ai_projects.vault_id,
  v16 conversations.vault_id, v17 notes.kind + plugin_kv, v18 notes.deleted_at (Trash/soft-delete). The
  migration test in `db/schema.rs` asserts this version + expected tables.
- `themes.json` is an opaque blob the frontend owns (like canvas `data` / conversation `messages`) —
  Rust never parses it. The active theme lives in a sentinel row (`id = '__active__'`) so it
  persists without polluting the built-in/saved themes list.
- `note_media_layout.json` is also opaque to Rust (`{ width?, alignment?, caption? }`); keyed by
  `media_key = "${url}#${ordinal}"` (document-order occurrence of each asset URL) — stays off the
  note-save path so resizing never triggers a note:saved cascade.
- AI settings (including the API key) live outside the DB in `ai_config.json` in the app data dir, managed by Rust

---

## Tauri Commands

### Notes

| Command | Description |
|---|---|
| `get_all_notes` | Fetch all notes ordered by `updated_at DESC` |
| `get_note` | Fetch one note by id |
| `save_note` | Upsert via `INSERT ... ON CONFLICT DO UPDATE` |
| `delete_note` | Delete note and clean up linked asset files |
| `get_links` | Fetch note ids linked to a note in either direction |
| `get_all_links` | Fetch all `(from_id, to_id)` pairs |
| `create_link` | Insert link if missing |
| `remove_link` | Remove one directed link |
| `sync_links` | Diff one note's outbound wikilinks inside SQLite; returns added/removed ids |
| `add_favourite` / `remove_favourite` / `get_favourite_note_ids` | Favourites |

### AI / RAG

| Command | Description |
|---|---|
| `get_ai_config` / `set_ai_config` | AI settings stored Rust-side; API key is write-only and redacted on read |
| `ai_request` | POST a JSON body to an endpoint path of the configured provider; Rust supplies the host and injects the key |
| `ai_chat_stream` | Stream a chat completion: forwards raw SSE/NDJSON chunks to the frontend over a Tauri Channel (live tokens) |
| `ai_chat_cancel` | Stop an in-flight `ai_chat_stream` by request id |
| `import_file` | Copy a user-picked file into assets (for AI-chat attachments); returns the stored filename |
| `list_conversations` / `get_conversation` | AI chat history (per-mode list; full conversation by id) |
| `save_conversation` / `rename_conversation` / `delete_conversation` | Upsert/rename/delete a stored conversation |
| `list_presets` / `save_preset` / `delete_preset` | AI Styles & Skills (reusable system-prompt presets) |
| `list_projects` / `save_project` / `delete_project` | AI Projects (instructions + knowledge base) |
| `list_project_knowledge` / `add_project_knowledge` / `remove_project_knowledge` | Manage a project's attached notes/files |
| `save_note_embeddings` | Replace a note's chunk embeddings atomically |
| `search_embeddings` | In-process cosine similarity over all stored chunks |
| `delete_note_embeddings` | Remove a note from the vector index |
| `get_indexed_note_ids` / `get_index_stats` | Index introspection for the UI |

### Media

| Command | Description |
|---|---|
| `import_media` | Copy a file into the assets directory and return the stored filename |
| `convert_to_pdf` | Convert documents to PDF via LibreOffice or Pandoc fallback |
| `extract_text` | Extract plain text from documents via Pandoc |
| `read_table_file` | Read a data file as CSV text for table import (csv direct; xlsx/xls → csv via LibreOffice) |
| `write_text_file` | Write UTF-8 text to a user-chosen path (from the native Save-As dialog) — backs table Export as CSV |
| `register_media_ref` | Insert media metadata after note save |
| `get_media_refs` | Fetch stored media paths for a note |
| `save_asset` | Save arbitrary bytes such as uploaded images |
| `get_asset` | Read asset bytes |
| `get_asset_path` | Resolve an asset to an absolute OS path |

### Annotations

| Command | Description |
|---|---|
| `save_annotation` | Save annotation and ensure media ref exists |
| `get_annotations_for_note` | Fetch all annotations for a note |
| `get_annotations_for_media` | Fetch annotations for one media item |
| `update_annotation` | Update annotation text |
| `delete_annotation` | Delete annotation |

### Workspaces & collections

| Command | Description |
|---|---|
| `list_workspaces` / `save_workspace` / `delete_workspace` | Workspace CRUD (save = upsert) |
| `list_workspace_counts` | Per-workspace note counts (manager badges) |
| `list_workspace_notes` / `add_workspace_note(s)` / `remove_workspace_note` | Membership (many-to-many) |
| `set_workspace_note_pinned` / `list_note_workspace_ids` | Per-workspace pin; a note's workspaces |
| `list_collections` / `save_collection` / `delete_collection` | Collection CRUD inside a workspace |
| `list_collection_note_ids` / `add_collection_note` / `remove_collection_note` | Collection membership |

### Note templates

| Command | Description |
|---|---|
| `list_note_templates` / `save_note_template` / `delete_note_template` | Saved templates; a save moves answers of renamed fields in the same transaction |
| `get_note_fields` / `list_note_fields` / `set_note_fields` | The answers kept with a note |
| `count_field_answers` / `remove_field_answers` | For answers of fields removed from a template |

### Canvas & web

| Command | Description |
|---|---|
| `get_or_create_workspace_canvas` | The workspace's first canvas, creating an empty one on first open |
| `list_canvases` / `get_canvas` | List a workspace's canvases / fetch one fresh by id |
| `save_canvas` | Upsert a canvas's JSON doc (data only on conflict, so renames aren't clobbered) |
| `rename_canvas` / `delete_canvas` | Rename / delete a canvas |
| `fetch_link_preview` | Fetch + cache Open-Graph/title metadata for an embedded web page (`link_previews`) |

### Media layout

| Command | Description |
|---|---|
| `get_media_layout` | Fetch all `(media_key, json)` rows for a note as a list |
| `set_media_layout` | Upsert one row (ON CONFLICT DO UPDATE) — separate from note save, so resizing never triggers `note:saved` |

### Themes

| Command | Description |
|---|---|
| `list_themes` | Built-in presets + saved custom themes (excludes the active-theme sentinel row) |
| `save_theme` / `delete_theme` | Upsert / delete a theme row (`json` is opaque to Rust) |
| `get_active_theme` / `set_active_theme` | Read/write the currently-active theme (sentinel row) |

---

## What's Working

### Foundation
- [x] App window opens on Windows
- [x] React to Tauri bridge works
- [x] Notes create, edit, and delete
- [x] SQLite persistence works across restarts
- [x] UI no longer imports `core/` directly

### Notes
- [x] Optimistic note updates
- [x] Wikilinks create graph edges on save
- [x] Diff-based wikilink syncing
- [x] Full-screen note modal
- [x] Inline editing on note cards
- [x] Image upload and embed

### Markdown rendering & composer
- [x] **Hybrid markdown AST renderer** — `MarkdownLite` on `react-markdown` + `remark-gfm`: real
      headings/bold/italic/lists/blockquotes/code/tables/strikethrough/task-lists
- [x] Custom `remarkJnana` plugin preserves the app's tokens — `[[wikilinks]]`, `[V0::…]`/
      `[A0::…]`/`[MM:SS]` timestamps, `[c:NAME]…[/c]` **colour** / `[h:NAME]…[/h]` **highlight** spans
      (matched via one `\1`-backreferenced pattern so the two nest), document-order
      `data-video-index`/`data-audio-index` for `![video]`/`![audio]`, and stable **`data-media-key`**
      (`${url}#${ordinal}`) for every media node (used to apply saved layout sizes without touching
      markdown text)
- [x] Custom `urlTransform` keeps `jnana-asset://` and `external://` embeds working
- [x] **`FormatToolbar`** (bold/italic/strike/inline-code/H1/H2/bullet/numbered/quote/link/
      code-block) wired into NoteCreator, NoteItem's edit mode, and NoteModal's edit mode
- [x] **Text colour & highlight** — toolbar swatch dropdowns (curated palette + a custom-colour
      picker), "Text colour" / "Highlight" right-click submenus, and generated `/`-menu rows wrap the
      selection in a `[c:NAME]…[/c]` (coloured text) / `[h:NAME]…[/h]` (translucent `color-mix`
      highlight) token (`core/markdown/colors.ts` — curated palette + a single `resolveColor()`
      CSS-injection sanitiser accepting a palette name / `#hex` / bare colour word). Rendered as styled
      `<span>`s in read-mode (recursively, so the two nest) and styled with markers hidden in the live
      editor. The editor popups (context menu / `/` / `[[`) portal to `document.body` so they position
      correctly inside the docked composer's transformed panel
- [x] Code-highlighting seam (`core/markdown/highlight.ts`) — fenced code renders as plain styled
      monospace; ready for a lazy-loaded highlighter later
- [x] **Live editor (CodeMirror 6)** — `LiveEditor.tsx` + `LiveEditor.decorations.tsx` — Obsidian/
      Typora-style WYSIWYG: syntax markers hidden, bold/italic/headings styled, media/wikilink/
      timestamp tokens rendered as interactive React widgets (same components as read-mode); reveals
      raw markdown near the cursor for editing. Used in NoteCreator, NoteItem edit mode, and NoteModal
      edit mode
- [x] **Right-click context menu in LiveEditor** — formatting submenu, import submenu (image/video/
      audio/document/YouTube/webpage inserts at click position), cut/copy/paste/paste-as-plain-text,
      "Add table" placeholder toast. Menu rendered inside `LiveEditor` itself — all three composers
      get it automatically. `ContextMenu.tsx` is generic and reusable
- [x] **Slash (`/`) command menu** — inline, filterable palette in `LiveEditor` (`SlashMenu.tsx` +
      `core/markdown/slashCommands.ts`, pure detector + declarative `SlashAction` registry): format
      (headings/lists/quote/code/bold/italic/inline-code), insert (divider, link-to-note), and media/
      embed imports. `/query` is real doc text; capture-phase keydown owns Arrow/Enter/Tab/Escape
      before CM6. All three composers inherit it
- [x] **`[[` wikilink autocomplete** — `WikilinkMenu.tsx` + `core/markdown/wikilinks.ts`: type `[[`
      for a live, searchable note picker; a **Create "…"** row for an unresolved title links a note that
      doesn't exist yet. Opens only on a doc change (not when the caret lands in an existing `[[Foo]]`);
      completion consumes a trailing `]]`. Clicking a missing `[[wikilink]]` (emits `wikilink:create`)
      or its faded graph pseudo-node materializes the note
- [x] **Media resize + alignment in live editor** — `ResizableMediaFrame` wrap on every media widget:
      hover toolbar (drag grip ⠿, align L/C/R, move ▲/▼) + corner resize handle (pointer-capture
      gesture). Sizes persisted to `note_media_layout` (v12) off the note-save path; read-mode (cards
      + modal) renders saved sizes. Embeds are always `inline-block`, so consecutive ones on a line
      share a row; **alignment is a `text-align` on the container** (CM6 line / read-mode `<p>`), so
      it justifies the row instead of forcing the embed onto its own line (`onLayoutChange` nudges the
      editor to rebuild the line decoration on align)
- [x] **Media drag-to-rearrange + reorder (▲/▼)** — drag a widget's grip onto another embed:
      left/right edge = same row (side by side), top/bottom = stacked; a fixed `dropBar` previews the
      target. ▲/▼ still swap a block up/down. Pure transforms in `core/markdown/format.ts`
      (`rearrangeMedia` returns the whole new document string; `moveMediaBlock` swaps blocks); markdown
      is the source of truth for order, layout metadata follows independently. New media inserts as its
      own blank-line-separated block so it stacks identically in the editor and read-mode
- [x] **PDF thumbnail** — `PdfThumbnail.tsx` renders the first page at ~216×192 px (no controls).
      `PdfEmbed` shows the thumbnail in cards and modal read view (viewport-lazy — pdf.js only runs
      once the embed scrolls into view); clicking opens the full `PdfViewer` in a portal. Prevents
      PDFs from dominating card height. The rendered page is cached at module scope (keyed by
      filename) so an editor-widget remount repaints instantly; in the live editor the embed is
      wrapped in `ResizableMediaFrame` for resize/drag/align/move like images
- [x] **PDF markup tools** — `PdfViewer.tsx` overlays a tool mode (select/highlight/pen/eraser/text)
      over the page canvas, driven from a toolbar + right-click menu. Ink reuses `core/ink.ts`
      (`strokePath`, extracted from the canvas `DrawLayer`); text boxes auto-contrast the page bg
      (canvas `getImageData`) with a manual colour override; highlights get an inline note editor.
      All marks stored in PDF point space so they survive zoom/page changes
- [x] **`MemoizedMarkdown` + `notesRef` pattern** — inner `memo()` component decouples full
      re-parse from `notes` identity changes; `notesRef` keeps `notes` out of `components` deps
- [x] **Tables** — a ` ```table ` fence holding CSV (first row = header). `remarkJnana` converts the
      `code[lang=table]` mdast node into a `jnana-table` block node (parse-time `occurrence` + a raw
      `meta` string for presentation options); read-mode renders a `TableEmbed`. In the live editor an
      **inline editable grid** (`EditorTableWidget`): type into cells (Tab/Enter to move), paste TSV
      from spreadsheets, add/delete row+col, **drag the ⋮⋮ grips to reorder** rows/columns, **drag a
      column edge to resize** it, a **🎨 header colour** picker, and a **🗑 delete-table** button.
      Cell typing is local and syncs on leave; **structural edits commit immediately as a targeted
      range replace** (`tableBlockRange`) so each is **undoable (Ctrl+Z) with no scroll jump**. It lives
      in a **`StateField`** (`tableDecorationsField`), not the ViewPlugin, because CM6 forbids block/
      line-crossing decorations from plugins. A **Settings → Composer** `tableEditMode` toggle switches
      widget ⇄ raw CSV fence. Insert via a rows×cols `TableSizePicker` (toolbar ▦ / `+` menu / `/table`
      / right-click). Presentation options ride the fence info string (`header=` colour, `w=` column
      widths, plus align/no-header/zebra/aggregate). Pure helpers + tests in `core/table.ts`; exported
      to a GFM pipe table (colour/widths dropped, alignment kept). An app-global **Table tools rail**
      surfaces sort/move/insert/delete/align/transpose/aggregate + **Export as CSV** — a native Save-As
      dialog (`core/saveCsv.ts` → Rust `write_text_file`) with a progress bar + "exported to …" toast.
      Table notes get a `has:table` auto-tag (filterable). Full write-up in [TABLES.md](TABLES.md)
- [x] **Import CSV / XLSX / XLS as a table or a linked file** — the Document/File import
      (`useDocumentUpload`) reads the file via the Rust `read_table_file` command (csv direct; xlsx/xls
      → csv through LibreOffice, first sheet) and offers a choice dialog: *insert as an editable table*
      (the size is shown; all rows kept as data under a prepended empty header) or the *open-externally*
      chip. Assumes UTF-8 + comma; large files warn
- [x] **Single newline → line break in read view** — a dependency-free `remarkBreaks` plugin turns a
      lone `\n` into `<br>` (Obsidian/Bear-style); fenced/inline code stays literal. Supersedes the
      earlier "standard CommonMark newlines collapse" behavior (that ran consecutive lines together)
- [x] **Media/embeds insert at the cursor** — the composer toolbar / `+` menu now inserts at the caret
      instead of appending to the note end (unified with the right-click import in `useComposer` callers)
- [ ] `[D1::Page n]` PDF page-jump markers were dead code; not implemented

### Performance
- [x] **`NoteItem` is memoized** (`React.memo`) with stable, id-based callbacks — editing one card
      no longer re-renders all visible cards
- [x] **`useNotes()` return value is memoized** (`useMemo`) — fixes context object identity defeating
      `React.memo` across all `useNotesContext()` consumers
- [x] **`content-visibility: auto`** on `.noteCard` — browser skips offscreen card layout/paint
      with no library, works with the existing `column-width` grid
- [x] **Favourites refetch only on newly-created notes** (not on every save) — drops the fan-out
      cascade that re-rendered the whole list on every keystroke-save
- [x] **Sidebar collapse smoothness** — pinned workspace links stay mounted (label hidden via CSS,
      not unmounted/remounted); `.notesScroll` `contain: layout paint` isolates the card grid from
      the sidebar width animation
- [x] **Notes-view load pass** (4 fixes to the per-card render burst — the list mounts every visible
      card and each does a full `react-markdown` parse):
  - **No more media-layout double-parse** — `MarkdownLite`'s `getMediaLayout(noteId)` effect now
    skips the IPC call for notes with no media token and only swaps `layoutMap` when there are saved
    rows; text notes parse once instead of twice (`layoutMap` is a `components`-memo dep, so a new
    map identity was forcing a re-parse of every card, media or not)
  - **Card body is a preview** — cards render `truncateMarkdown(note.content, 600)`
    (`core/markdown/preview.ts`; boundary-safe cut + re-closes a dangling code fence) rather than the
    whole note; the modal still renders full content. New `preview.test.ts` (6 cases)
  - **Lazy PDF + web embeds** — new `hooks/useInView.ts` (one-shot `IntersectionObserver` gate);
    `PdfEmbed` defers pdf.js and `WebEmbed` defers its `fetchLinkPreview` until on-screen. Live editor
    PDF widget stays eager (`lazy={false}`). Global IO mock added to `setupTests.ts` for jsdom
  - **Incremental list rendering** — `Notes.tsx` renders `PAGE = 24` cards, grows via a sentinel
    `IntersectionObserver`; window resets on filter/search/sort change, not on note save

### Desk (tabbed / split editor)
- [x] **Segmented Notes route** — `NotesView.tsx` toggles the **Notes** gallery and **Desk**
      desk; sub-view persists (`jnana.notes.subview.v1`). Shortcut **Ctrl/⌘+Shift+E** (also a
      command-palette entry + a segment tooltip) jumps to / toggles the desk.
- [x] **Layout is a pure recursive tree** — `working/layout.ts` (`group` = tab stack, `split` =
      row/col children + flex sizes); pure ops (`openNote`/`closeTab`/`splitGroup`/`closeGroup`/
      `moveTab`/`reconcile`) with 20 unit tests. Module store `useWorkingLayout` persists the tree to
      localStorage → **tabs + splits restore on launch** (reconciled against live notes).
- [x] **EditorPane** — the edit surface lifted out of NoteModal, with **debounced 800 ms autosave**
      (scoped to the desk), a read/edit toggle, and reading-progress. Only the active tab per group
      mounts a CM6 editor. A note opens once (re-open focuses the existing tab).
- [x] **Splits + tabs** — split-right/down move the active note into the new pane; resizable pointer
      dividers; close-pane auto-rebalances siblings; **pointer-event tab drag** (not HTML5 DnD, which
      the Tauri webview swallows) with a drag ghost + drop-target highlight; drop into any pane incl.
      empty ones. *Not yet:* edge-drop-to-split.
- [x] **Last-route restore** — `AppLayout` persists the route (`jnana.lastRoute.v1`) and restores it
      on launch, so quitting on the Desk reopens there.
- [ ] **Deferred:** Same note in two panes (view two parts of a long note): needs a shared draft/save
      across panes. One-open-per-note (`openNote`) stays.

### NoteModal (read-focused peek)
- [x] **Peek view** — used from Home / Search / AI / Canvas / workspaces; read-only render + tag
      edit + suggestions, with **Edit on Desk ↗** (emits `note:navigate`). The gallery card
      click opens it too. Editing itself moved to the Desk.
- [x] **Fullscreen expand** — ⤢/⤡ toggle fills the content area (excluding sidebar); respects
      collapsed sidebar width via `useSidebarPrefs`

### Workspaces, Canvas & web embeds
- [x] **Workspaces** — named groups; notes stay global, many-to-many membership (remove ≠ delete)
- [x] Workspace page tabs: **Dashboard** (scoped stat tiles + pinned/recent/continue/imports),
      **Notes** (reuses the full filter/sort/view-mode toolbar, keyed prefs), **Graph** (scoped to
      the workspace's notes + their internal links, own layout/viewport), **Canvas**, **Insights**
      (orphans / untagged / needs-indexing / suggested links)
- [x] **Collections** — sub-groups inside a workspace; chip-filter the Notes tab; CRUD + note picker
- [x] Templates, per-workspace icon+colour, note-count badges, pinned + open workspaces in the sidebar
      (single disclosure toggle; open rows have a hover × / in-view "✕ Close" that returns to All
      Workspaces; active tab persists per-workspace), quick-note capture into the active workspace,
      add-to-workspace from All Notes
- [x] **Command palette** (Ctrl/⌘-`) — minisearch over notes + workspaces + a command registry
- [x] **Workspace AI/search scope** — point RAG retrieval (AI view) and Search at one workspace
- [x] **Canvas** — hand-rolled pointer-event board (pan/zoom, drag/resize), text/note/media/web
      nodes, edges with optional "Link in graph" (inserts one `[[wikilink]]`), freehand ink
      (`perfect-freehand`), multiple named canvases per workspace, JSON-Canvas storage
- [x] **Web-page embeds** — `![webpage](url)` preview card (OG metadata cached Rust-side) + Live
      view iframe (YouTube rewritten to `/embed/`); `has:webpage` auto-tag, chip, and Notes filter

### Note templates — Phases 1–4 (merged into `dev` and `main` 2026-12-26; checked in the app 2026-12-25)
- [x] Templates with a form, saved answers, AI sections, agents writing through a template
- [x] Formatting, long text and table answers
- [x] Table view of the answers in Notes: sort, filter, one row per table row, saved views, Home card, "Quiz me"
- [x] Today's / this week's / this month's note, with a template for each
- [x] Plugin templates and `{{placeholders}}` (main thread and sandboxed)

### Graph
- [x] Force-directed graph view
- [x] Graph simulation pauses after settling
- [x] Focus view for clicked nodes
- [x] Edit/delete from graph panel
- [x] Graph stays in sync through events
- [x] Node right-click menu — connect / disconnect-all / delete
- [x] Connect to a note via rubber-band line + click (appends `[[title]]`)
- [x] **Pseudo-nodes** for unresolved `[[wikilinks]]` — faded, dashed nodes derived from note content
      on the frontend (no link row exists server-side); click one to create the note, then referencing
      notes are re-synced (`useGraph().syncNoteLinks`) so their inbound edges resolve immediately.
      Own position cache; excluded from right-click / degree / hub-orphan logic
- [x] Disconnect all links (strips the `[[wikilink]]` from both sides)
- [x] Native Tauri confirm for delete (WebView `window.confirm` ignored Cancel)
- [x] Collapsible settings panel (Filters / Groups / Display / Forces)
- [x] Filters: text / date / orphans-only / tag chips, live count
- [x] Groups: user-defined color categories by `#tag` or note title
- [x] Display: arrows, hub/orphan highlight, pin, text-fade / node-size / link-thickness, Animate
- [x] Forces: center / repel / link force + distance, presets, reset
- [x] Compact jump-to-note search box

### AI Chat (dual-mode) — Phases 1–2
- [x] Mode toggle: "Focused AI Assist" (analyzer) ⇄ "AI Chat" (chatbot)
- [x] Streaming responses (live tokens) via Rust Channel + TS SSE/NDJSON parsing
- [x] Stop button cancels an in-flight stream
- [x] Multi-turn free chat; in-flight stream survives view switches (store-bound)
- [x] Native multimodal: images→vision blocks, docs→extracted text, audio→transcription
- [x] Attach Jnana notes as context, with an "include thread" (linked notes) option
- [x] Thinking toggle (reasoning models)
- [x] Deep research: own endpoint in AI settings; falls back to a system prompt if unset
- [x] Chat history + New chat persisted to SQLite (both modes; drawer + load/rename/delete)
- [x] Collapsible history sidebar; bottom-pinned composer with scrollable messages (Claude/ChatGPT-style)
- [x] AI settings remember used model names per field (datalist combobox)
- [x] Styles (response tone) + Skills (reusable instructions) — picker + manager, seeded defaults
- [x] Projects: custom instructions + knowledge base (notes/files); grounds & groups its chats

### Agentic AI — Phase A (tools over the vault)
- [x] Tool-calling in the provider (`chatWithTools`) for OpenAI-compatible + Ollama
- [x] Native tools: search / read / recent / graph_neighbors (read) + create / append / set_tags / link (staged writes)
- [x] Agent loop (`runAgent`) with step cap, write de-duplication, and live step callbacks
- [x] 🤖 Agent toggle in AI Chat — step chips + propose-then-confirm ProposalCards (Apply/Skip)
- [x] Reasoning shown per step (`AgentSteps` renders the model's narration above each tool chip)
- [x] A thinking model's own reasoning (DeepSeek `reasoning_content`, OpenRouter `reasoning`, Ollama `thinking`)
      kept by `chatWithTools` and shown in the reply's Thinking block, round by round (`runAgent` `onReasoning`)
- [x] Apply-all composes `[[wikilinks]]` into the note and saves once, so AI-applied links
      surface as graph edges (fixes a link-sync race from the old create-then-update path)
- [x] Message actions — ↻ retry under the newest prompt (keeps every answer as a ‹ n / N › version);
      "⋯" button or right-click: copy, edit & retry, fork from here, delete-from-here, delete message
- [ ] MCP client — Jnana's agent uses external MCP servers (Phase B)
- [ ] MCP server — expose Jnana to Claude Desktop / other agents (Phase C)

### AI view — reliability & UX pass (2026-09-17)
- [x] Grounded one-shots (Analyze / Ask / Quiz / suggestions / grading) stream via `ai_chat_stream`
- [x] Retry / Edit re-run a Focused action; failed Focused turns clean up and stay out of chat history
- [x] Per-conversation in-flight threads: chat saved on send, no abort on switch, toast when a reply
      lands elsewhere
- [x] Retry answer versions (`freeThread.ts`, tested); retry only on the newest prompt
- [x] Shared `ContextMenu` keyboard support; visible "⋯" message actions; Copy message
- [x] Focused ⟂ Agent exclusivity, Deep research gating, mode line above the composer
- [x] Empty-state starters (week quiz / ask notes / analyze last saved note)
- [x] Markdown-rendered assistant replies
- [x] Quiz: custom count, redesigned rail settings, multi-select note scope + Clear all
- [x] Vault-scoped note pickers (chat attach, Focused scope, project knowledge)
- [x] Note-context token budget (default 32k) with fair allocation, embedding-ranked passages or even
      spread, PDF text, scaled note cap (`noteContext.ts`, tested)
- [x] Vision: note images + scanned-PDF pages to vision models; chat image attach via picker / paste /
      drop; per-model vision override
- [x] Themed confirms, token colours, dead components removed; opt-in "Glass & gradient effects" theme
      toggle (`--fx-*` tokens)

### View state persistence
- [x] `useViewState` hook (module-store-backed `useState`) survives view switches
- [x] Composer draft (title / body / tags / favourite) kept across views
- [x] Search query kept (results recompute from it)
- [x] AI chat thread + scope + composer kept
- [x] Graph settings panel (filters / groups / display / forces) kept

### App-wide UX layer
- [x] Toasts (`lib/toast` + `<Toaster />`) replace all blocking native `alert()` calls
- [x] In-app dialogs (`lib/dialog` + `<DialogHost />`): choice / prompt / confirm — replace every
      native `window.prompt` / `window.confirm` (doc-import, YouTube embed, open-note, highlight edit)
- [x] Keyboard `:focus-visible` rings app-wide, themed `::selection`, `prefers-reduced-motion`
- [x] Fixed views that rendered unstyled (Search / Graph / section headings referenced undefined
      global CSS classes); global `color-scheme: dark` + tokenized scrollbars

### Video
- [x] Import local video files
- [x] Serve video through `jnana-asset://`
- [x] Plyr playback with speed/fullscreen controls
- [x] Lazy loading
- [x] Timestamp links seek the first video
- [x] Indexed timestamps like `[V1::MM:SS]`

### YouTube
- [x] Embed with `![youtube](url)`
- [x] Privacy-enhanced `youtube-nocookie.com`
- [x] Offline placeholder state

### PDF
- [x] Import and embed PDFs
- [x] Multi-page controls
- [x] Zoom in/out and fit-width
- [x] Drag highlight selection
- [x] Annotation persistence in SQLite
- [x] Edit annotation note text

### Documents
- [x] Import PDF directly
- [x] Convert doc/docx/odt to PDF
- [x] Extract plain text from documents
- [x] Copy external documents into assets and open via system app
- [x] Imported files persist even if the original file moves

### Appearance (Theme Studio)
- [x] **Settings → Appearance** — Presets / Design / Motion / Advanced tabs; tokens apply straight
      to `document.documentElement`, so the whole running app is the live preview (no separate
      preview pane, no React re-render for the repaint)
- [x] 5 built-in presets (Midnight, Paper, OLED, High Contrast, Reading) + a save/load/delete
      library of custom themes; export-to-clipboard / paste-to-import JSON round-trip
- [x] Derived accent (hover/active/soft/softer via sRGB `mix`), dark⇄light base swap (keeps
      accent/radius/motion), corner-radius slider, WCAG contrast guardrail (5 critical pairs,
      AA/AAA/AA Large/Fail)
- [x] Persisted to SQLite (`themes`, migrate_v11) with a localStorage mirror applied synchronously
      in `main.tsx` before first paint (no flash of default); `theme:changed` event re-themes the
      graph's accent-derived node colors live
- [x] Density / motion / reading-scale tokens drive the spacing scale, `--dur-*` durations and
      reading font size; per-role font picker (Design tab) with installable fonts

### Plugin framework
- [x] Plugin registry
- [x] Inline plugin bus
- [x] Worker plugin isolation
- [x] `plugin:registered` event
- [x] Capability-gated `PluginContext` (bus, scoped storage, gated notes, registerNoteType, ui)
- [x] Custom note types (`notes.kind` + reactive registry + `NoteRenderer` choke-point)
- [x] UI widget + command contributions (`PluginWidgetHost`, command palette)
- [x] Per-plugin storage (`plugin_kv`)
- [x] Loader — install from `.zip` / local folder / remote catalog (Blob-URL load, host-React shims)
- [x] Plugin management UI (Settings → Plugins: Installed / Browse / Updates / Developer)
- [x] Built-in plugins — Flashcard deck, Pomodoro
- [x] Curated catalog + install-time permission consent
- [x] Hardening — revocable per-permission grants, worker sandbox + "sandboxed only" policy, `guard`
      rate limiting, one-shot consent tokens
- [x] UI actions (`note.menu` / `editor.toolbar` / `sidebar`) on both runtimes
- [x] Motion plugins (`ctx.motion`, moment conflicts, safe mode, built-in effects)
- [ ] Download signature verification; fenced renderers in edit mode

### Verification
- [x] Unit tests: **837 passing** across 105 test files (`npm test`, 2026-09-29)
- [x] TypeScript: `strict` + `noUnusedLocals` + `noUnusedParameters` — `npx tsc --noEmit` clean
- [x] Rust: `cargo test` (33 tests) passes, including the v21 migration test
- [ ] End-to-end test coverage not present

---

## What's Not Done Yet

### Phase 2 remaining
- [x] In-memory full-text search (MiniSearch)
- [x] Audio player and audio rendering (`![audio]` + `[A0::HH:MM:SS]` timestamps); themed controls, Copy timestamp
- [x] Voice recording from the mic (`VoiceRecorder`; Save blocked while recording)
- [x] Voice transcription (record → text; cloud OpenAI or local Whisper server; background jobs)
- [x] Markdown file mirror/export (per-note + bulk, with copied assets)
- [x] Live one-way Markdown mirror (Settings → Import / Export)
- [ ] Video timestamp writing from the player UI
- [ ] ffmpeg sidecar for HEVC/H.265 transcoding

### Phase 3 (AI) — started
- [x] Local RAG foundation: chunking, embeddings in SQLite, semantic retrieval
- [x] Provider abstraction: OpenAI-compatible (cloud) + Ollama (local)
- [x] Thread/Day analyzer (topic and time-window modes)
- [x] AI tag suggestions
- [x] AI link suggestions
- [x] Quiz generator
- [x] Graded quizzes (MCQ/MCMA/descriptive, quiz settings, local + AI marking, anti-repeat memory,
      save as a `kind='quiz'` note)
- [x] Flashcard plugin (custom note type + SM-2 scheduling)
- [x] Pomodoro plugin (bundled; exercises the UI widget + command slot API)

### Far future
- [ ] **Book** note type — a proper customizable book: bespoke cover, page/paper styling,
  paper size, handwriting style, page-flip animation. Deferred; best expressed as a
  presentation *view/plugin* layered over ordinary notes (a renderer/skin), **not** a new
  storage primitive — so it rides search/graph/export like any note.

---

## Phase Plan

### Phase 1 - Foundation (nearly complete)
- [x] Plain text note CRUD
- [x] SQLite persistence
- [x] Wikilink graph
- [x] Graph visualization
- [x] Video import and playback
- [x] YouTube embeds
- [x] Image embeds
- [x] PDF annotations
- [x] Document import and conversion
- [x] Annotation persistence
- [x] Plugin framework
- [x] UI-to-core boundary restored through hooks
- [x] Theme switcher UI — Theme Studio (Settings → Appearance), see above

### Phase 2 - Media (in progress)
- [x] PDF viewer with annotations
- [x] Document conversion and import
- [x] In-memory search (MiniSearch)
- [x] Audio player + `[A0::…]` timestamps, with Copy timestamp in the player
- [x] Voice recording from the mic
- [x] Voice transcription (cloud OpenAI or local Whisper server; background jobs + sidebar tray)
- [x] Markdown mirror/export (per-note + bulk, assets copied)
- [ ] Player-assisted timestamp writing for video (audio has Copy timestamp)
- [ ] HEVC transcoding support

### Phase 3 - AI (complete)
- [x] RAG foundation over local notes (user-supplied key or local Ollama)
- [x] Thread/Day analyzer (+ unified scope chat: topic/time/note)
- [x] Tag suggestions
- [x] Link suggestions
- [x] Quiz generator
- [x] Graded quizzes (formats, settings, marking, anti-repeat, save as note)
- [x] Index staleness detection
