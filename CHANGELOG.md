# Changelog

All notable changes to Jnana are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- **Liquid glass.** Settings → Appearance → Design has four glass levels in place of the old switch. **Floating**
  turns menus, sidebars and dialogs into glass, **Blurlass** adds see-through cards that don't bend, to stay light, and **Overklass** bends
  and blurs everything. Buttons, inputs and boxes on glass are see-through, and menus opened from glass
  bend too; note text, tables, code and PDF pages stay solid. Edges bend on Windows; macOS and Linux get blur only. The Advanced tab sets how solid the
  glass is. Themes that had the old switch on become Overklass.
- **Note templates.** Make a note by answering a short form, from a built-in template (Lecture, Paper,
  Lab report, Meeting and more) or your own. AI can draft a template from a description or up to 5 notes.
  - Answers are saved with the note: edit them in the right rail, or list, filter and sort them in the
    new **Table** view in Notes. Views can be saved and shown on Home.
  - Fields can be text, long text, numbers, dates, choices, notes, files and tables.
  - `<<ai: …>>` sections are written by your model when the note is made, and agents can write notes
    through a template.
  - `/template` inserts a template into the current note; commands open today's, this week's and this
    month's note; plugins can add templates and placeholders.
- **Agent mode shows the model's reasoning.** With a thinking model (DeepSeek, OpenRouter reasoning
  models, Ollama thinking models) each round's reasoning appears in the reply's Thinking block, as in chat.
- **Better web reading and two new search providers.** Web pages are read with Readability and kept
  as Markdown (headings, lists, code) instead of flat text; new web search providers Ollama (needs usage
  credits or a plan) and Exa.
- **Adaptive Rules — keep the AI on-instruction in long chats.** Author reusable **Rules** and tick
  which apply **per conversation** and **per project** (a project's rules are inherited by every chat
  under it); Jnana ships a few defaults. Your rules are re-injected near the newest message so the model
  keeps following them deep into a thread, instead of drifting as the conversation grows.
  - **Settings → Advanced AI generation** — a new section to tune *when* rules refresh (off / always /
    on turn+token thresholds / experimental conversation-drift / experimental rule-violation detection)
    and *how* they're selected (all enabled / relevance-ranked), plus a local metrics export for
    comparing strategies. The AI-powered strategies **degrade safely to the cheap defaults** when no AI
    is configured, and the defaults match the previous behaviour — it's opt-in.
- **Quizzes are graded, not just generated.** The quiz mode in AI chat now produces **multiple-choice,
  multi-answer and written** questions, you answer them in place, and you get a score.
  - **Quiz settings** (gear beside the mode picker, plus an optional compact toolbar): how many
    questions, which formats are allowed and what each is worth, negative marking on/off with an
    adjustable penalty, the multi-answer rule (**all-or-nothing / partial credit / proportional**),
    whether answers are revealed **as you answer** or **after submitting**, difficulty
    (easy/medium/hard/mix), and whether questions are drawn through the semantic index or straight
    from the notes in scope.
  - **Marking**: choice questions are scored locally and deterministically; only written answers cost
    a model call. A grader failure marks the question **Ungraded** rather than wrong — it is excluded
    from the score instead of counting as zero. Skipping a question never incurs a penalty, but it
    does stay in the denominator.
  - **No more repeat questions.** Each vault remembers what it has already asked; those questions are
    excluded from the prompt and filtered again after the model replies.
  - **Save a quiz as a note.** A finished quiz becomes a `kind='quiz'` note that rides folders,
    vaults, search, export and trash like any other, and can be retaken from edit mode. In read mode
    (the note modal and the Desk reader) a **Practice retake** runs the quiz without
    touching the saved answers.
  - Empty semantic index with a topic scope now offers **Index now** instead of silently reporting
    that there isn't enough material.

### Changed
- **Workspaces remember their active tab.** The Dashboard/Notes/Graph/Canvas/Insights selection is now
  stored **per workspace** in localStorage (was a single in-memory key shared across all workspaces), so
  returning to a workspace lands where you left off instead of resetting to Dashboard.
- **AI tag / link suggestions redesigned.** The two are now compact icon buttons on one line (label
  revealed on hover); clicking either runs the suggestion and opens a checkbox dropdown of the results
  with **Select all** + an **Apply** button, so you pick which tags/links to apply in one go rather than
  clicking chips one at a time.
- Bundle identity finalized for packaging: `productName` is now `Jnana` (was the scaffold default
  `Jnana---A-Second-brain`) and the Rust crate carries a real `description`.

### Security
- Narrowed the `jnana-asset://` CORS policy from a blanket `Access-Control-Allow-Origin: *` to reflect
  only the app's own WebView origins (deny others with `null`); media and pdf.js are unaffected.

### Fixed
- **AI chat reads PDFs.** An attached PDF, or one inside an attached note, reaches the AI as text
  (it used to fail asking for Pandoc, which can't read PDFs). With a vision model, the pages your
  question needs go as images too, so figures and tables come through: pages you name ("page 4",
  "Figure 3") first, then the best matches. Settings → How the AI answers → *PDF pages sent as
  images* sets the cap (default 10, 0 for text only).
- **Text from Word and ODT files needs no extra software.** `.docx` and `.odt` are read by Jnana itself
  instead of Pandoc. Converting to PDF still needs LibreOffice, and the error now says so.
- **Links that can't open say why.** A link to a bare address (`example.com`) opens, and so does one
  whose address was typed as its text; one with no address at all shows a message. Turning a selected web address into a link uses it as the target.
- **Pasting images.** Right-click → Paste inserts a copied image, Ctrl+V handles images on Linux, and
  copying a JPG from the editor converts it to PNG first.
- **New notes no longer link themselves.** "Untitled" is never a link target, so a new note doesn't pick
  up links from `[[Untitled]]`, play the link animation, or ask to update links when you name it.
- **The audio player matches Jnana.** Notes and canvases use a themed player (15-second skips, speed,
  volume) that looks the same on every platform, instead of each system's built-in controls.
  **Copy timestamp** copies a link to the current moment to paste into the note. Transcribe is now an
  icon; until transcription is set up it is struck through and links to its setting.
- **Audio shows up while editing a note.** The audio player crashed in the live editor on every
  platform, so an attached file or recording looked like it hadn't been added.
- **Video and audio play on Linux.** WebKitGTK can't play media from the app's own URL scheme, so on
  Linux Jnana now serves it from a token-protected server that only this computer can reach.
- **Pasted images, recordings and chat attachments save in installed builds.** The content policy
  blocked Tauri's IPC channel, so uploads failed with "save_asset expects a raw byte body".
- **Imported media lands at the cursor.** The composer toolbar / **+** menu inserted images and embeds
  at the *end* of the note (e.g. below a table); they now insert at the caret, matching the right-click
  import.
- **Table structural edits are undoable and no longer jump the scroll.** Adding/deleting/reordering/
  resizing rows & columns now commits as a **targeted** edit to just that table block, so Ctrl+Z undoes
  it and the surrounding scroll/selection stay put (cell typing still batches until you leave the table).

### Changed
- **Table editing gained drag-reorder, column resize, and better-sized cells.** In the inline grid you
  can now **drag the ⋮⋮ grips to reorder rows/columns**, **drag a column's right edge to resize it**
  (saved with the table), and long/imported cells stay a sensible width instead of stretching the
  table across the screen (widths persist in the ` ```table ` fence as `w=…`).

### Added
- **Export a table to a CSV file you name and place.** The table tools' **Export as CSV** now opens a
  native **Save As** dialog (choose the file name and folder) instead of silently dropping `table.csv`
  in your downloads folder. A **progress bar** shows in the notification tray (bottom-right) while it
  writes, then that toast turns into a **"'name' exported to 'folder'"** confirmation that fades after
  2 s (with a dismiss ×).
- **`has:table` auto-tag.** Notes containing a ` ```table ` block are tagged `has:table`, so you can
  filter the Notes gallery to just your tables (alongside `has:pdf`, `has:webpage`, etc.).
- **Import spreadsheets & data files.** The composer's **Document / File** import now accepts `csv`,
  `xlsx`, and `xls` alongside PDFs and Word docs. A dialog offers two ways to add them: **Insert as
  editable table** — parsed into an editable `table` block (the dialog shows the resulting size, e.g.
  "12 rows × 4 columns", with a heads-up for large tables); `.xlsx`/`.xls` are converted (first sheet)
  via LibreOffice — or **Link as external file**, an "open externally" chip that opens it in your
  default app. Imported rows are all kept as data under an empty header row (no row is sacrificed to
  become the header).
- **Tables.** A CSV-backed ` ```table ` block (first row = header). Insert one by picking a size
  (rows×cols) from the toolbar **▦**, the **+** menu, the `/table` slash command, or the editor's
  right-click menu — then **edit the grid inline in the live editor**: type into cells, Tab/Enter to
  move, paste a range straight from Excel/Google Sheets, add/delete rows+columns, **colour the header**,
  and delete the whole table. A **Settings → Composer** toggle switches between the inline grid and a
  raw CSV fence. Read view always shows a rendered table, and export writes a portable **GFM pipe table**
  ([details](TABLES.md)).
- **Single Enter is a line break.** In read view a lone newline now renders as a line break (like
  Obsidian/Bear) instead of collapsing into a space; fenced/inline code stays literal.
- **Draw & type on PDFs.** The PDF viewer gained a markup toolbar (next to the zoom controls) and an
  intuitive right-click menu with four tools: **Pen** (freehand ink with a colour + size, reusing the
  canvas board's `perfect-freehand` renderer), **Text** (free-positioned text boxes — click, the ＋ Text
  button, or right-click "Add text box here" — dragged to reposition, double-click to edit), **Eraser**
  (removes ink strokes), and the existing **Highlight**. Marks are stored as overlay annotations
  (`pdf_ink` / `pdf_text`, alongside `pdf_highlight`) in PDF-coordinate space, so they stay anchored
  across zoom and page changes; the `.pdf` bytes are never modified.
- **Readable PDF text on any page.** Typed text auto-picks a colour that contrasts the page background
  (sampled from the rendered page under the box), with a right-click **Text colour** override (or "Auto
  (contrast)" to revert).
- **Inline highlight notes.** Clicking a highlight now opens a small note editor **anchored over the
  highlight inside the viewer** (Enter/blur saves, Escape cancels) instead of a centred prompt dialog.
- **Resizable / draggable PDF embeds** in the live editor — a PDF embed now carries the same
  resize handle, drag grip, alignment, and move ▲/▼ chrome as image/video embeds (saved to
  `note_media_layout`); read-mode honours the saved width.
- **Text colour & highlight in the note composers.** Toolbar swatch dropdowns (plus "Text colour" /
  "Highlight" right-click submenus and `/`-menu rows) wrap the selection in a `[c:NAME]…[/c]` (coloured
  text) or `[h:NAME]…[/h]` (translucent highlight) token, rendered in both read- and edit-mode. Each
  dropdown offers the curated palette **and a custom-colour picker**; the two tokens **nest** (a
  highlight inside a text colour, or vice-versa) and render as nested spans. Values are sanitised
  (palette name, `#hex`, or a bare CSS colour word only).
- **"← Back" button on the Desk.** Opening a note for editing from a workspace (or search/home)
  remembers the origin; a back button in the Notes header returns you there in one click instead of
  re-navigating manually.
- **"Open workspaces" in the sidebar.** Visiting a workspace adds it to the sidebar's workspaces
  sub-tree (pinned + open, under a single disclosure chevron on the **Workspaces** nav item); each open
  row has a hover **×** to dismiss it. Closing (the sidebar × or the in-view **✕ Close** button, added
  alongside the existing "← Workspaces" return link) also returns to the all-workspaces view when you're
  currently on that workspace.
- Automatic DB snapshot into `backups/` before any version-bumping migration runs.
- Modal dialogs now trap Tab/Shift+Tab focus and return focus to the previously-focused element on close.
- Markdown export writes YAML frontmatter (title, timestamps, tags, id) so tags/metadata survive.

### Fixed
- **PDF preview/open failed under `tauri dev`.** The narrowed `jnana-asset://` CORS check only accepted
  origins whose host was exactly `localhost`/`*.localhost`, but the dev server's origin carries a port
  (`http://localhost:1420`), so pdf.js's `fetch` for the bytes was denied (`Access-Control-Allow-Origin:
  null`) and PDFs showed "Couldn't preview this PDF". The origin check now strips the port. `<img>`/
  `<video>` were unaffected (they send no `Origin`), and packaged builds were unaffected (no port).
- **PDF thumbnail reloaded on every keystroke.** The first-page render (pdf.js fetch + paint) re-ran
  whenever its editor widget remounted, flashing "Loading…". The rendered page is now cached (data URL,
  keyed by filename) so remounts paint instantly.
- **Right-click menu appeared behind the fullscreen PDF.** The shared context menu (`z-index: 1200`)
  rendered under the fullscreen viewer overlay (`z-index: 9999`); the menu now sits above modal overlays.
- **Editor popups in the docked composer.** The right-click context menu, `/` command menu, and `[[`
  note-picker did not appear when composing a **fresh** note — the dock's CSS `transform` made it the
  containing block for their `position: fixed`, positioning them off-screen. They now render through a
  `document.body` portal, so they anchor to the viewport in every composer. The toolbar colour picker
  also opens **upward** (it sits in the footer at the window's bottom edge) and its custom-colour input
  is styled directly (the previous transparent overlay didn't forward clicks in the webview).
- **Fresh-install database initialization.** A brand-new install failed to create its database because
  the first migration set `PRAGMA journal_mode=WAL` inside a transaction (which SQLite rejects on a
  file database); WAL is now enabled on the connection before migrations run. Existing databases were
  unaffected.
- **Recoverable database-failure startup.** A failed migration or corrupt database no longer hard-crashes
  the app with a raw panic; startup now surfaces a native error dialog that points at the data folder
  (notes + backups) and logs, then exits cleanly.
- Serving a 0-byte asset with a `Range` request no longer underflows the byte-range math (which could
  attempt a ~`u64::MAX` allocation) — empty files fall through to a normal full response.
- `convert_to_pdf` no longer panics on paths with no file name or non-UTF-8 characters; document paths
  are passed to the converter as OS strings instead of unwrapped `&str`.
- `import_media` now sanitizes the source file extension before using it in the stored filename,
  matching `save_asset`/`import_file`.

## [0.1.0] — 2026-07-11

Initial release. See [RELEASE_NOTES.md](RELEASE_NOTES.md) for the full feature list. Highlights:

### Added
- Local-first note storage (SQLite via `rusqlite`) with asset management and consistent-snapshot
  backup/restore.
- Real markdown rendering (`react-markdown` + `remark-gfm`) with app-specific embeds, plus a CodeMirror 6
  live editor with inline rendering, a formatting toolbar, slash commands, and `[[wikilink]]` autocomplete.
- Desk with tabs, split panes, autosave, and layout restored on relaunch.
- Interactive `[[wikilink]]` knowledge graph, including faded pseudo-nodes for unresolved links.
- Workspaces (notes stay global; membership is many-to-many) with per-workspace dashboard, notes, graph,
  canvas, collections, and insights.
- Freeform canvas board with note/media/text/web cards and manual graph-linking.
- Local media/document embeds (images, video, audio, YouTube, PDF, web previews) with persistent
  resize/alignment/drag layout, and a PDF viewer with highlight annotations.
- Optional AI layer: local SQLite vector store with semantic search, grounded chat, quiz/tag/link
  suggestions, and per-workspace scope; OpenAI-compatible or Ollama providers with keys held Rust-side.
- Theme Studio: token-based live theming with built-in presets and persisted custom themes.

### Security
- AI provider keys stored Rust-side (outside the WebView and the DB) and never serialized back to the
  frontend; all provider HTTP proxied through Rust.
- SSRF guard on web-preview fetching (loopback/private/link-local/CGNAT/metadata refused; every redirect
  hop re-validated).
- `jnana-asset://` serving with path-traversal validation; external opens limited to the managed assets
  directory.
- Transactional migrations — each step runs in its own transaction so an interrupted upgrade rolls back
  cleanly.

[Unreleased]: https://github.com/rgbRavi/Jnana---A-Second-brain/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/rgbRavi/Jnana---A-Second-brain/releases/tag/v0.1.0
