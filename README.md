# Jnana — A Second Brain

Jnana is a **local-first desktop knowledge app** for students and researchers — a place to keep
notes, media, and the connections between them, with an **optional, privacy-respecting AI layer**
that works over *your own notes* and can run fully offline.

Built with Tauri v2, React 19, TypeScript, Rust, and SQLite. Your notes and files live on your
machine, in plain SQLite + a local assets folder — not someone else's cloud.

Repository: https://github.com/rgbRavi/Jnana---A-Second-brain

---

## Why Jnana

- **Local-first & private.** Everything is stored on your device (SQLite + an app-managed assets
  folder). It works offline. Nothing is uploaded unless *you* choose a cloud AI provider.
- **Media-native, not just text.** PDFs, local video, audio, images, and YouTube live *inside*
  your notes — draw, type, and highlight on PDFs, with clickable timestamps on audio/video.
- **A real knowledge graph.** Notes link with `[[wikilinks]]` and render as an interactive
  force-directed graph you can explore, search, and connect by hand.
- **AI that's grounded and optional.** The AI features answer *only* from your notes, cite the
  source notes they used, and never invent facts. You bring your own key — or run everything
  locally (Ollama for chat/embeddings, a local Whisper server for transcription). Chat and
  embeddings are configured **independently**, so you can embed locally and chat in the cloud.
- **Yours to take with you.** Export any note (or all of them) to portable Markdown — text, media,
  tags and timestamps (as YAML frontmatter) — or take a full, restorable `.zip` backup of everything.

---

## Features (working today)

### Notes & organization
- Note create / edit / delete with instant (optimistic) updates and SQLite persistence
- **Real markdown rendering** (GFM: headings, bold/italic, lists, blockquotes, code, tables,
  strikethrough, task lists) alongside the app's own embed/wikilink/timestamp/colour tokens
- **Live editor** (Obsidian/Typora-style) — syntax markers hidden while you type; bold appears
  bold, headings are styled, media embeds render inline; raw markdown revealed near the cursor for
  quick edits; used everywhere you write (new note, card edit, and the Desk editor)
- A **formatting toolbar** and **right-click context menu** in the editor — bold/italic/headings/
  lists/quote/code-block/link from the toolbar; formatting, cut/copy/paste/paste-as-plain-text, and
  import-at-cursor from the right-click menu
- **Text colour & highlight** — swatch dropdowns in the toolbar (plus right-click submenus and `/`-menu
  rows), each with the curated palette and a custom-colour picker, tint the selected text or give it a
  translucent highlighter background; stored as portable `[c:red]…[/c]` / `[h:teal]…[/h]` markdown
  tokens that nest, shown styled while editing and reading
- A **slash (`/`) command menu** — type `/` for an inline, filterable palette to insert media/embeds/
  divider/link/**table** or apply formatting, all keyboard-driven (Arrow/Enter)
- **Tables** — pick a size (rows×cols) and **edit the grid inline** in the live editor: type into
  cells (Tab/Enter to move), paste from Excel/Sheets, add/delete rows+columns, **drag the grips to
  reorder** rows/columns, **drag a column edge to resize**, colour the header, and delete the table.
  Structural edits are **undoable (Ctrl+Z)**; stored as a plain-text CSV `table` block and exported to
  a portable GFM pipe table. A **Table tools** rail (align, sort, transpose, aggregate footer, …) and
  **Export as CSV** (a Save-As dialog with a progress + confirmation toast) round it out; table notes
  get a filterable `has:table` tag ([details](TABLES.md))
- **Single Enter = line break** — a lone newline renders as a line break in read view (like
  Obsidian/Bear), while code blocks stay literal
- **`[[` autocomplete** — start a wikilink and pick from a live, searchable list of notes; if the
  title doesn't exist yet, choose **Create** to link a new note (materialized on first click)
- **Note embeds** — show a whole note, a section or a single block inside another note with
  `![[Note]]`, `![[Note#Heading]]` or `![[Note#^id]]`; edit it in place, resize it and set embeds side
  by side, and they count as links and backlinks. The `[[` picker lists headings and blocks, and the
  `/` menu has **Embed note**
- **Desk** — a tabbed, splittable editor "desk" under **Notes → Desk** (or
  **Ctrl/⌘+Shift+E**): open notes as tabs, split panes and drag notes between them, edit two notes
  side by side, and autosave as you type. Tabs and the split layout are restored on relaunch, and
  switching tabs keeps your cursor and scroll position. **Ctrl+Tab / Ctrl+Shift+Tab** (or
  Ctrl+PgDn/PgUp) cycle tabs, **Ctrl+Shift+T** reopens a closed tab, **Alt+1…9** jumps to a pane, and
  double-clicking a divider evens the panes out. Narrow panes fold their header and tab actions so
  nothing falls off the edge.
- **Find & replace in a note** — **Ctrl/⌘+F** in the editor (match case, regex, whole word, replace all)
- **Quick Note** — the "Click to take a note" pill on Home and Notes opens a capture sheet;
  **Ctrl/⌘+Enter** saves it. An unsaved draft is kept (even across a restart or crash) until you
  save or discard it
- **Comfortable reading width** — text is capped to a readable column, centred; **⋮ → Full width**
  turns it off. Edit mode shows a word count and when the note was last edited.
- **Right-click menus everywhere** — note cards (bulk actions when several are selected), tabs, the
  file explorer, the graph and its list view, Links-panel rows, wikilinks and images, Trash and
  Workspaces all share one note menu (Open · Open in split · Reveal in file explorer · Rename · Delete,
  plus anything plugins add); **Shift+F10** opens it from the keyboard
- **Peek modal** — clicking a note anywhere else (Home, Search, AI, Canvas, workspaces) opens a
  quick read view; **Edit on Desk ↗** jumps it to the desk. Expand it to fill the content
  area with the ⤢/⤡ toggle.
- **Wikilinks** (`[[Title]]`) that become graph edges, kept in sync efficiently on the Rust side
- **Search, two ways** — a **Keyword** mode (MiniSearch across titles, tags, and content, with
  sensible boosting) and an **AI** mode (ask in plain language; semantic retrieval over the local
  vector store, ranked by meaning). Both also search **text extracted from your PDFs** — type a phrase
  that lives *inside* a PDF and the note surfaces
- **Tags** — your own tags plus automatic ones (`has:image`, `has:pdf`, `long-form`, …)
- **Favourites** for quick access
- **Trash** — deleting a note moves it to the Trash (soft-delete) instead of destroying it; **Restore**
  it, **Delete forever**, or **Empty Trash** from the Trash view, with a configurable auto-purge retention
  (Settings → General)

### Note templates
- **New from template** (command palette, composer, Desk): pick a template, answer a short form, and the
  note is made with its title and headings filled in. `/template` inserts one into the note you're writing
- **Formatting, long text and tables** — write a template's body with the note editor's toolbar (bold, lists, colour,
  tables), and ask for **Long text** (formatted paragraphs and lists) or a **Table** with set columns that you add rows to.
  Answers placed in a table stay in their own cells
- A built-in student pack (Lecture, Assignment, Exam review, Paper, Lab report, Meeting, Draft, Daily, Weekly, Monthly, Concept);
  a workspace made from a workspace template lists its matching templates first
- **AI sections** — write `<<ai: what to write>>` in a template and your AI fills it in when the note is made, from your
  answers and any attached file. The text appears live, with a Stop button; with AI off the section is left marked
- **Agents can write through a template** — pick one in an agent's settings and every note it drafts has that shape
- Create, edit, duplicate, import and export your own (`.template.json`; templates hold no code), turn a
  note into one, or have AI draft it from a description or a few notes. AI never saves on its own
- **Table view** — in Notes, choose View → Table to see every note made from a template with its answers as columns. Sort and
  filter by any answer, list every row of a table answer, save the view, show it on Home, or start a quiz from its notes
- **Today's, this week's and this month's note** — one command (or the button on Home) opens the note, making it from your
  template the first time. Choose the templates in Settings → General
- **Plugins** can add templates and their own `{{placeholders}}`
- Answers are kept with the note as data: edit them later in the Note tools panel, and they're written
  into the YAML frontmatter on export and in the Markdown mirror

### Knowledge graph
- Interactive force-directed graph of your notes and their links
- Focus a node to see just its neighbourhood; search and jump to any node
- **Connect mode** — link two notes by clicking them (adds a durable `[[wikilink]]` to the source)
- **Pseudo-nodes** — unresolved `[[wikilinks]]` appear as faded, dashed nodes; click one to create
  that note (referencing links resolve immediately)
- Edit or delete a note straight from the graph panel

### Workspaces
- **Named groups** that organize notes without separate vaults — a note can live in many workspaces,
  and removing it from one only drops the association (it stays in All Notes)
- Each workspace has an **Overview** (what to pick up next, plus what needs tidying),
  **Notes** (the full filter/sort/view-mode toolbar), a **scoped Graph** (just this workspace's
  notes + the links between them), and **Canvas**
- **Tag chips** filter a workspace's notes by the tags they carry. Template workspaces start empty; tags are how you sub-group
- Templates (Research / Course / Writing / …), per-workspace icon & colour, note-count badges,
  pinned + open workspaces in the sidebar (each workspace reopens on the tab you left it on), and
  quick-note capture straight into the active workspace
- **Pick a workspace to focus on** — the switcher at the top of the sidebar narrows Home, Notes, the
  Graph, search and AI to that workspace (a chip shows where you are; "Show all notes" undoes it).
  Search never hides a match: results outside the workspace still appear under "Outside …". Links
  and opening a note work as always, and deleting the workspace or switching vaults returns you to
  All notes

### Canvas (freeform board)
- A pannable / zoomable **spatial board per workspace** — drop **note cards**, text cards,
  images/media, and **web pages**, and **draw/paint** freehand
- **Connect cards** by dragging between them; a note↔note line can be promoted to a real
  `[[wikilink]]` ("Link in graph") so it shows up in the graph and backlinks
- Multiple named canvases per workspace; stored in the portable [JSON Canvas](https://jsoncanvas.org) shape

### Command palette
- Global **Ctrl/⌘+K** (Ctrl/⌘-` also works) to jump to any note, switch workspaces, or run a
  command (including **Open Desk**). Opens on your recent notes; title matches rank first,
  a typo is forgiven, and when nothing matches you can **create a note** from what you typed
- **Ctrl/⌘+Shift+E** — jump to the Desk from anywhere (toggles back to the gallery
  when you're already there)

### Media
- **PDFs** — embed, page through, zoom/fit, and **mark them up**: freehand **pen**, free-positioned
  **text boxes** (auto-contrasting the page, or your chosen colour), **highlights** (with inline notes),
  and an **eraser**, from a toolbar or right-click menu. Marks are persistent overlay annotations (the
  file itself is untouched). Compact **thumbnail preview** in note cards (click to open the full viewer);
  PDF embeds are resizable/draggable in the editor like images
- **Local video** — imported and streamed through a custom asset protocol (with range/seek support)
- **Audio** — import or **record from your mic**, with a themed player: 15-second skips, speed,
  volume, and **Copy timestamp**
- **Images** — upload + embed, with a lightbox
- **YouTube** — privacy-enhanced (`youtube-nocookie`) embeds
- **Paste or drop anything in** — a screenshot, or a video/audio/PDF/document copied *or dragged* from
  your file manager, lands straight in the editor at the point you dropped it: media becomes an embed,
  and a Word file or spreadsheet gets the same *convert to PDF / extract text / link externally* (or
  *insert as a table*) choice you'd get from the import button. Drop several at once and they import
  in order
- **Web pages** — `![webpage](url)` embeds a link-preview card (title/description/image/favicon,
  fetched + cached on the Rust side) with a best-effort in-app **Live view**
- **Timestamps** — clickable `[V0::HH:MM:SS]` (video) and `[A0::HH:MM:SS]` (audio) markers that
  seek the matching player, indexed in document order. **Copy timestamp** on an audio player copies
  the marker for the current moment, ready to paste into the note
- **Resize & align media** — hover any embedded image, video, audio, or YouTube in the live editor
  to reveal a resize handle (drag to size); align a media line like any other line (Note tools →
  Alignment, or right-click → Align), which justifies the whole row without knocking a side-by-side
  pair apart; sizes persist without touching your markdown
- **Drag to arrange media** — grab a media's grip (⠿) and drag it onto another embed: drop on its
  left/right edge to place them **side by side**, or top/bottom to **stack** them; a guide shows
  where it'll land. ▲/▼ buttons still nudge a block up or down (order lives in markdown; layout
  metadata follows independently)

### Documents
- Import PDFs directly, extract the text of `docx`/`odt` files (built in), or convert `doc`/`docx`/`odt`
  → PDF (needs LibreOffice)
- Import **spreadsheets/data files** (`csv`/`xlsx`/`xls`) either as an **editable table** (parsed into
  a `table` block — the dialog shows the size; `.xlsx`/`.xls` convert via LibreOffice, first sheet) or
  as an **"open externally" chip** that opens the file in your default app (Excel/Numbers/LibreOffice)
- External documents are copied into app storage so links keep working if the original moves

### Voice transcription
- Transcribe any audio clip to searchable, AI-analyzable text — **in the background**, with a
  progress tray in the sidebar. Until it's set up, the player's Transcribe icon is struck through and
  links to the setting
- Choose **cloud** (OpenAI Whisper) or a **local Whisper server** (OpenAI-compatible, e.g.
  faster-whisper — a ready-to-run Docker setup is included in [`whisper-server/`](whisper-server/))

### AI layer (bring-your-own-key, or fully local)
All AI is optional, configured in **Settings → AI setup**, and grounded strictly in your notes.
Keys are stored on the Rust side (never in browser-reachable storage) and requests are proxied
through Rust to only the host you configured.

- **Thread / Day analyzer** — synthesize what you've learned by **topic**, **time window**, or a
  **note + its linked thread**; returns a summary, key concepts, open questions, and weak spots,
  with the exact source notes cited
- **Grounded chat** — ask follow-up questions about the same scope; quick `/today`, `/week`,
  `@NoteTitle` commands to set scope
- **Graded quizzes** — multiple-choice, multi-answer and written questions from a scope, with quiz
  settings (how many, which formats, marks per format, negative marking, all-or-nothing / partial /
  proportional multi-answer scoring, answers shown as you go or after submitting, difficulty). Choice
  questions are marked locally; written ones are marked by the model. Questions you've already been
  asked aren't repeated, and a finished quiz can be **saved as a note** to retake later
- **Tag suggestions** — proposes tags (preferring your existing vocabulary), one click to apply
- **Link suggestions** — finds related notes by semantic similarity and offers a `[[wikilink]]`,
  showing the matching passage as evidence
- **Local vector store** — embeddings live in SQLite; semantic search runs in-process (no vector DB)
- **Hybrid providers** — chat and embeddings are independent: e.g. embed locally with Ollama while
  chatting through a cloud API
- **Workspace scope** — the sidebar workspace switcher also points AI chat at the whole vault or a single workspace
- **Instruction reminders** — your system prompt, chat instructions and project instructions are
  re-sent to the model every few messages (or once a chat gets long), so the AI stays on-instruction
  deep into long conversations. The cadence is configurable in **Settings → How the AI answers →
  Reminders**. (Rules from earlier versions were moved into your instructions automatically.)
- **Index staleness** — flags notes edited since they were last indexed, with a one-click re-index
- **One chat, grounding on demand** — a normal streaming chat, plus **Analyze / Ask / Quiz** over a
  topic, a time range, or any set of notes you tick. A line above the composer always says what Send
  will do; starters on an empty chat set up a quiz on this week's notes, a question over your notes, or
  an analysis of your last saved note
- **Quiz from the web or the AI's own knowledge** — beyond your notes, build a quiz from pasted links, a
  web search (bring your own Ollama/Exa/Brave/Tavily/SearXNG), or the model's knowledge; answers are checked against the sources
  when possible (labelled when not), and you can dispute any question
- **Web access in chat** — Off, **Always search**, or **Let the model decide** (Agent with web tools);
  search goes through your own Ollama / Exa / Brave / Tavily / SearXNG setup, and replies show checked citations or
  just the list of sources
- **Provider presets** — save named setups for Chat, Embedding, Transcription, Deep research and Web
  search (each keeps its own key, stored Rust-side), and switch between them in Settings or from the
  chat composer
- **Your own system prompt** — optional global, per-preset (replaces the global one) and per-conversation
  (added on top) instructions for chat and Agent; Analyze / Ask / Quiz stay grounded and ignore them
- **Shows the model's thinking** — reasoning models stream their thinking into a collapsible block, in chat
  and in Agent mode (where web pages Jnana read up front also show as steps)
  (tell Jnana a model reasons if it doesn't recognise it)
- **Customisable composer** — show, hide and reorder the chat toolbar's controls in **Settings → How the AI answers**
- **Reads as much as your model can** — choose how much note text the AI may read (**Settings →
  How the AI answers**, default 32k tokens). Notes that fit go in whole (PDF text included); long
  notes send the passages that best match your question or topic
- **Sees your images** — with a vision-capable model, images in your notes and pages of scanned PDFs
  are sent too; attach images to a chat by picking, pasting or dragging them in (and tell Jnana a model
  accepts images if it doesn't recognise it)
- **Keeps going in the background** — switch chats or views mid-reply and the answer still lands, with
  a notification; **Retry** keeps every answer as a version you can flip between

### Export
- Export a single note or **all notes** to Markdown; each file carries YAML frontmatter (title, tags,
  workspaces, template answers, created/updated), media references are rewritten to a relative `assets/` folder (copied alongside),
  and tables/embeds export portably (Obsidian/VS Code friendly).
- Markdown export is intentionally scoped to the note text + media. Presentation/metadata that lives
  outside the note — PDF highlights, canvas, media layout — is **not** in the
  Markdown; use **Settings → Import / Export → "Export full vault (.zip)"** for a complete, restorable
  copy of everything.
- **Live Markdown mirror** (Settings → Import / Export → "Mirror to folder…") — every save also updates
  a plain `.md` copy of the note in a folder you pick, laid out as `Vault/Folder/Subfolder/Note.md`
  (renames and moves follow along), so your notes stay readable, searchable and git-able without
  Jnana. One-way: Jnana never reads the folder back.

### Appearance (Theme Studio)
- **Settings → Appearance** — token-level theming, not a "pick one of N themes" dropdown: tune
  individual CSS custom properties (`--accent`, `--surface*`, `--text*`, `--radius-*`, motion) and
  the whole running app repaints live, with **no React re-render** for the repaint itself
- **5 built-in presets** (Midnight, Paper, OLED, High Contrast, Reading) plus a library of your own
  saved custom themes — export/import as JSON, swap dark ⇄ light while keeping your accent/radius
- **Derived accent** (hover/active/soft/softer), a corner-radius slider, and a live **WCAG contrast
  guardrail** (AA/AAA/AA Large/Fail) over the 5 critical text/surface pairs
- Persisted to SQLite (with a localStorage mirror so the right theme applies before first paint —
  no flash of default); density, motion, reading scale and fonts apply app-wide
- Optional **Glass** (Design tab): Off, Floating, Blurlass or Overklass — see-through surfaces whose edges
  bend what is behind them (blur only on macOS and Linux; Blurlass cards are only tinted); off by default for a calm, solid look

### Plugins
- **A real plugin system** — plugins can add **custom note types** (their own view + editor over a
  note, e.g. the built-in **Flashcard deck** with spaced repetition), **UI widgets** (e.g. the
  built-in **Pomodoro** timer in a floating tray), **command-palette commands** with a keyboard
  shortcut you can rebind, **right-rail panels**, and renderers for **fenced code blocks** (a
  ```` ```weather ```` block becomes whatever the plugin makes of it)
- **Buttons where you work** — a plugin can add items to a note's right-click / ⋮ menu, the editor
  pane header, or the end of the sidebar. Jnana draws them (a plugin never touches the page), so this
  works for sandboxed plugins too, and an editor action saves your pending edits before it runs
- **Motion plugins** — with the `motion` permission, a plugin can animate app moments (deleting,
  saving, navigating) on named UI anchors. Every animation is owned by Jnana, so reduced motion, a
  fault limit, unloading the plugin or the **`Ctrl/⌘+Alt+M`** panic chord removes it all at once; an
  animation never delays the action itself. When two plugins want the same moment you pick the winner
  (Appearance → Motion). Installing one offers to back up first, and a launch that didn't close
  cleanly skips motion plugins for that session. Two built-in effects — crumple-to-bin on delete and
  a letter flying to Notes on save — are off by default (Settings → Plugins)
- **Plugins can extend the AI** — with the `ai` permission, a plugin can add tools and agents (and
  their permissions and outputs); drafts its tools hand to Jnana wait for your review (only a
  sandboxed plugin can be held to that), and an agent whose tool isn't available refuses to run and
  names it
  ([sample](examples/sample-agent-plugin/))
- **Make your own agent tools without code** — fill in a form to give agents a new ability: call a web
  service, or run a program you choose. The agent only fills in the blanks and never picks the site or
  the program; each tool asks before it runs unless you allow it for that agent. Keys stay on your
  computer and are left out of backups and exports. AI can draft a tool, and tools can be exported and
  imported
- **Agents can propose edits to your notes** — an agent you allow to can suggest small changes to notes
  you already have, each shown before and after with its reason. Nothing changes until you approve it,
  one at a time or all together; a change that no longer fits is left for you, and an approved one can
  be undone. The built-in **Knowledge rectifier** uses this to check notes you name for mistakes
- **Agents that read and start by themselves** — an agent can read things first, such as the note
  you last had open, before it begins. You can also let it start by itself, for example when you
  finish a quiz; it asks first unless you have set it to run without asking
- **A real sandbox** — a plugin can declare `"runtime": "worker"` and run in a Web Worker with no
  DOM, no file access and no network of its own: every capability is answered by Jnana, and one it
  wasn't granted is refused rather than quietly missing. These carry a **Sandboxed** badge, and you
  can tell Jnana to run nothing else
- **Your own wallpaper** (Settings → Appearance) — pick any image; it is copied into Jnana so
  moving the original can't break it, with dim and blur controls so text stays readable over it
- **Themes are plugins too** — a plugin can declare `"type": "theme"`, ship colour schemes and an
  animated backdrop, and ask for no permissions at all. They are grouped and badged as themes in
  Settings, and a "theme" that also wants your notes gets that pointed out before you install it
- **Permissions you can take back** — `notes`, `media` (a note's attachments), `ai` and `network`
  (host-allowlisted) are granted at install and revocable per plugin afterwards, with a visible
  trail of what each plugin has actually read, written and requested
- **Plugin manager** (Settings → Plugins) — enable/disable, per-plugin storage + "clear data", a live
  Plugin Console, and developer tools (scaffold a new plugin, package, load a local folder, reload)
- **Install from anywhere** — a local `.zip`, an unpacked folder, or a **curated community catalog**
  ([JnanaApp/JnanaPlugins](https://github.com/JnanaApp/JnanaPlugins)); installs show a **permission
  consent** prompt, catalog packages are checksum- and manifest-checked before you are asked, and
  updates surface newer catalog versions. The prompt also notes when a plugin never writes to the
  log, so you know its errors may be hard to trace back to it
- **Plugin logging** — every plugin gets a write-only `ctx.log` (both runtimes, no permission); its
  lines are tagged with its id. Jnana also records each plugin's lifecycle, load time, permission
  denials and failures. Canvas and Quiz log through the same API

### Developer Log
- **Settings → Developer → Developer Log** — one structured log for the app, plugins and Rust: filter
  by level, source, category, plugin, time and keyword (including an operation id), expand entries
  for data and stack traces, pause live updates, copy an entry or a diagnostics summary, export, clear
- Errors and warnings are always recorded and written to a rotating log file; "Developer detail"
  (Debug / Trace) adds IPC calls, routes, events and plugin API calls on demand
- Secrets, note text and your OS user name are redacted before anything is stored, so an export is
  safe to share. Guide: [docs/logging.md](docs/logging.md)

---

## Planned

See [PLAN.md](PLAN.md) for the live roadmap. Highlights:

- **Code syntax highlighting** — fenced code blocks render as plain styled monospace today; a
  highlighter seam (`core/markdown/highlight.ts`) is ready for a lazy-loaded highlighter later
- **Table follow-ons** — the CSV-backed `table` block with an inline grid editor, header colour, and
  GFM export has **shipped** ([details](TABLES.md)); still on the backlog: Tab-to-add-row, per-column
  alignment, convert-a-pasted-pipe-table, move/reorder row+column, and copy-to-clipboard
- **Polish pass** — a shared modal component (design tokens, in-app dialogs, the graph enhancements,
  Theme Studio with its density/motion/reading-scale and font controls, and the markdown renderer
  rewrite have already landed)
- **Later / measure-first** — metadata-only note loading at scale, optional sync/backup, and plugin
  download signature verification (revocable per-plugin permissions and the worker sandbox already
  ship)

---

## Tech stack

| Layer | Choice |
|---|---|
| Desktop shell | Tauri v2 (Rust backend + WebView frontend) |
| Frontend | React 19 + TypeScript, Vite 7 |
| Backend | Rust |
| Database | SQLite via `rusqlite` (WAL, foreign keys, schema migrations) |
| Media | pdfjs-dist (PDF), Plyr / `<video>`/`<audio>`, react-force-graph-2d (graph) |
| Search | MiniSearch (in-memory full-text) |
| AI | OpenAI-compatible APIs or local Ollama (chat + embeddings); OpenAI/local Whisper (transcription) |
| Docs | LibreOffice + Pandoc (conversion / text extraction) |

---

## Getting started

### Platforms
- **Windows 10/11** — tested.
- **Linux** and **macOS 12+** — experimental. Both build in CI and carry the platform fixes (asset
  URLs, recording format, microphone access). Linux has been run under WSL (Ubuntu 24.04) but not on
  real hardware, and needs Ubuntu 22.04 / Debian 12 or newer (glibc 2.35); macOS hasn't been run yet.
  On Linux, video/audio playback uses GStreamer: the `.deb` pulls in the plugins it needs and the
  AppImage bundles them; on Fedora, H.264/AAC also need `gstreamer1-libav` from RPM Fusion. macOS
  builds are unsigned for now, so Gatekeeper asks you to allow them (Settings → Privacy & Security
  → Open Anyway). YouTube may refuse to play embeds there (the app isn't served from an http
  address); a **Watch on YouTube** link under each video opens it in your browser.

### Prerequisites
- Node.js 20.19+ or 22.12+ (required by Vite 7)
- Rust + Cargo
- Microsoft C++ Build Tools (on Windows)
- On Linux: the [Tauri v2 system packages](https://v2.tauri.app/start/prerequisites/#linux)
  (`libwebkit2gtk-4.1-dev` and friends)

Optional, per feature:
- **LibreOffice** — converting documents to PDF and reading `.xlsx`/`.xls`
- **Pandoc** — text from other formats (`rtf`, `epub`, …) attached to AI chats; `docx`/`odt` need nothing
- **Ollama** — local chat and/or embedding models (fully offline AI)
- A **local Whisper server** — offline transcription (see [`whisper-server/`](whisper-server/))

### Run
```bash
git clone https://github.com/rgbRavi/Jnana---A-Second-brain.git
cd Jnana---A-Second-brain
npm install
npm run tauri dev
```

### Other commands
```bash
npm run build    # tsc + vite build
npm test         # frontend unit tests (Vitest)
# Rust:
cd src-tauri && cargo build && cargo test
```

### Updating
Jnana does not yet auto-update. To move to a newer version, download and install the latest release
(or `git pull` and rebuild) — your data is untouched: notes, media, backups and settings live in the
OS app-data folder (`%APPDATA%\jnana` on Windows, `~/.local/share/jnana` on Linux,
`~/Library/Application Support/jnana` on macOS), separate from the app binary. Before a version that
bumps the database schema, Jnana automatically snapshots your database into that folder's `backups/`
(`pre-migration-vN-*.db`) so an upgrade is always reversible; **Settings → Import / Export → Create
Backup** makes a full `.zip` on demand.

---

## Project structure

```text
src/
  core/      app services that call Rust commands (notes, media, ai, export, …)
  hooks/     UI orchestration (useNotes, useGraph, useRag, useComposer, …)
  context/   React contexts (Notes, Transcription)
  lib/       event bus + plugin scaffolding
  types/     shared frontend types
  ui/        components (editor, media, graph, ai, CommandPalette, WebEmbed)
  views/     routed pages (home, notes, search, graph, ai, settings, workspaces/[+canvas])

src-tauri/
  src/commands/  Tauri commands (notes, media, assets, annotations, ai, embeddings, export,
                 workspaces, canvas, web)
  src/db/        SQLite init, schema/migrations, queries

whisper-server/  optional local transcription server (FastAPI + faster-whisper, Docker)
```

## Architecture notes
- Strict layering: `ui → hooks → core → Rust commands → SQLite/assets`; UI never imports `core` directly.
- Cross-module sync runs through an event bus (`note:saved`, `link:created`, `annotation:*`, …).
- Wikilink syncing is a single Rust command (`sync_links`) that diffs inside SQLite.
- Notes render through `react-markdown` + `remark-gfm` + a custom plugin
  (`core/markdown/remarkJnana.ts`) that turns `[[wikilinks]]` and `[V0::…]`/`[A0::…]` timestamps into
  custom AST nodes (and assigns document-order indices to `![video]`/`![audio]` embeds) without
  touching code fences; a `components` map renders those nodes into the existing embed components.
- Theming applies CSS-var overrides straight to `document.documentElement` (`core/themes/apply.ts` →
  `hooks/useTheme.ts`), persisted to SQLite (`themes` table) with a localStorage mirror for a
  flash-free boot; `theme:changed` lets the graph re-theme its accent-derived node colors.
- Local assets are served via a custom `jnana-asset://` protocol; filenames are validated to
  prevent path traversal, and external opens go through a scoped `open_asset` command. On Linux,
  video and audio come from a loopback-only HTTP server with a per-launch token instead
  (`src-tauri/src/media_server.rs`), because WebKitGTK can't play media from a custom protocol.
- AI settings and keys live in a Rust-side config file; provider requests are proxied through Rust
  and constrained to the configured host (chat / embedding / transcription each independent).
- One structured, redacted logging pipeline (`lib/logger.ts`) feeds the rotating log file and the
  in-app Developer Log (Settings → Developer); plugins get a write-only `ctx.log`. See
  [docs/logging.md](docs/logging.md).

More detail: [PROGRESS.md](PROGRESS.md) · [ARCHITECTURE.md](ARCHITECTURE.md) · [PLAN.md](PLAN.md) · [Logging](docs/logging.md)

---

## License

Jnana is free software licensed under the **GNU Affero General Public License,
version 3 (AGPL-3.0)** — see [LICENSE](LICENSE). In short: if you modify Jnana and
distribute it, or run a modified version that users interact with over a network,
you must make your modified source available under the same license. You may use
and sell Jnana commercially — the requirement is that the source stays open, not
that it be free of charge. The in-app **Settings → About** tab shows this notice
and links to the corresponding source.

**Plugins are exempt.** A plugin that interfaces with Jnana solely through its
documented plugin API may be released under any terms you like, including
proprietary and commercial ones — see the [plugin exception](LICENSE-EXCEPTION.md)
(an additional permission under AGPL §7). Forks or modifications of Jnana's own
source do **not** qualify as plugins and remain under the AGPL.

Copyright © 2026 Jnana Project.
