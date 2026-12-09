# Stuff to polish

Working list of polish items, written so each task can be picked up by an independent Claude
session. Every task lists the files it touches and anything it depends on. Tasks with no
dependency can run in parallel.

Audit date: 2026-11-23 (branch `jnana_v0`, commit `94b992e`). Line numbers are from that commit —
re-check before editing.

---

## A. Right-click menus

### Current state (reference)

Jnana-owned right-click menus all use `ContextMenu` ([src/ui/ContextMenu.tsx](src/ui/ContextMenu.tsx)),
except the canvas, which uses `CanvasContextMenu`. Anywhere not listed below shows the WebView's
native browser menu — nothing in `src/` or `src-tauri/` suppresses it.

| Where | Handler | Items |
|---|---|---|
| Sidebar → open workspace | `Sidebar.tsx:219` | Close workspace |
| File explorer → folder | `FolderTree.tsx:461` | New note here · New canvas here · New sub-folder · Rename · Delete |
| File explorer → note | `FolderTree.tsx:495` | Open · Open in split right/below · Rename · Remove from folder · plugin `note.menu` · Delete note |
| Desk → tab (also Shift+F10 / Menu key) | `TabStrip.tsx:158` | Split above/below/left/right · Close · Close others · Reveal in file explorer · plugin `note.menu` |
| Editor (edit mode) | `LiveEditor.tsx:877` | Formatting ▸ · Text colour ▸ · Highlight ▸ · Import ▸ (if handlers) · Cut/Copy/Paste/Paste plain · Add table |
| Graph canvas → note node | `GraphView.tsx:1263` | Connect to a note · Find path to… · Disconnect all links (if linked) · Delete note |
| Graph canvas → pseudo-node | `GraphView.tsx:1263` | nothing (native menu blocked, no menu shown) |
| Graph canvas → background | `GraphView.tsx:1846` | closes menu / cancels connect, no menu |
| PDF → page area (not read-only) | `PdfViewer.tsx:442` | Add text box here · Add reference here · Pen/Highlighter/Eraser/Select · Delete drawing (on ink) |
| PDF → highlight | `PdfViewer.tsx:692` | Delete highlight |
| PDF → text box | `PdfViewer.tsx:469` | Edit text · Text colour ▸ · Delete |
| Canvas → node | `CanvasBoardCore.tsx:839` | Open note / Open · Color… · Pin/Unpin · z-order ×4 · Remove from canvas |
| Canvas → empty board | `CanvasBoardCore.tsx:839` | Add text box · Paste text box/image/URL · Reset view |
| AI chat → message | `FreeChat.tsx:1272/1351` | Copy message · Edit & retry (user) · Fork from here · Delete from here · Delete message |
| AI chat → composer textarea | `ChatComposer.tsx:663` | Cut · Copy · Paste (text, else image) · Select all · Attach files… · Clear message |
| Chat history drawer → chat | `ChatHistory.tsx:283` | Rename · Info ▸ · Delete |
| Chats view → chat row | `ChatsView.tsx:196` | Rename · Delete (or Delete N selected) |

Menus that open only from a ⋯/toolbar button (no right-click): EditorPane note menu, NoteModal,
WorkspaceSwitcher, FileExplorer switcher, NotesToolbar, GraphMoreMenu, FreeChat chat-title menu,
GraphListView row ⋯.

### A0. Bugs (small, independent — can run in parallel with everything)

- [ ] **A0.1 Empty file-explorer hint lies.** `FolderTree.tsx:539` says "Right-click or ＋ to add a
  folder", but the root/empty area (`.rootDrop` div) has no `onContextMenu`. Either fix the copy or
  do task A7 (which makes the hint true). Coordinate with A7 — don't do both.
- [ ] **A0.2 "Remove from folder" swallows errors.** `FolderTree.tsx:~336` uses
  `.catch(() => {})`. Violates the CLAUDE.md "failed writes must say so" rule → `toast.error` the
  failure.
- [ ] **A0.3 Native menu may offer Back / Reload.** Verify in a **release** build
  (`npm run tauri build`) what the WebView2 default menu shows. A Reload bypasses
  `registerCloseFlush` ([core/closeGuard.ts](src/core/closeGuard.ts)), so debounced saves could be
  lost. If Back/Reload appear, suppress the default menu globally (document-level `contextmenu`
  `preventDefault`, but keep it native for `input`/`textarea`/contenteditable outside CM6 so text
  fields keep Cut/Copy/Paste). Needs the user to test — UI can't be verified headlessly.

### A1. Shared note menu builder — **do this first; A2–A6, A8 depend on it**

- [ ] Extract one `noteMenuItems(note, opts)` (suggested home: next to
  [src/ui/pluginNoteMenu.ts](src/ui/pluginNoteMenu.ts)) that every note surface uses.
- Today three note menus diverge: FolderTree `noteMenu`, TabStrip tab menu, GraphView `menuItems`
  (graph has no **Open**; plugin `note.menu` items appear only in FolderTree + TabStrip).
- Core items: Open · Open in split right · Open in split below · Reveal in file explorer
  (`explorer:reveal` event) · Rename · Remove from folder · plugin items (`pluginNoteMenuItems`) ·
  Delete note. Surface-specific extras passed via `opts` (e.g. graph's Connect / Find path, tab's
  Close / Close others, card's Pin / Favourite).
- Migrate FolderTree, TabStrip and GraphView onto it in the same task so behaviour is the
  reference for the rest.
- Open notes only via `openNoteInWorking` / `note:navigate` (see [src/views/notes/CLAUDE.md](src/views/notes/CLAUDE.md)).

### A2. Note cards (`NoteItem`) — highest value · depends on A1

- [ ] Right-click on [src/ui/editor/NoteItem.tsx](src/ui/editor/NoteItem.tsx). Used in Notes grid
  (`views/notes/Notes.tsx:382`), Workspace notes (`views/workspaces/WorkspaceNotes.tsx:176`) and the
  graph focus panel (`GraphView.tsx:2167`).
- Mirror the card's existing buttons: Pin to workspace · Favourite · Add to workspace · Edit in
  Desk · Delete (respect `removeTitle`, it differs per host) — plus A1's core items.
- With multi-select active in Notes view ([views/notes/selection.ts](src/views/notes/selection.ts)),
  the menu should act on the whole selection (like ChatsView's "Delete N selected").

### A3. Reading-mode note body · depends on A1 for the wikilink items

- [ ] Right-click inside [src/ui/editor/NoteRenderer.tsx](src/ui/editor/NoteRenderer.tsx) read mode
  (react-markdown + `remarkJnana`).
- On a `[[wikilink]]`: Open · Open in split · Create note (if unresolved — reuse the
  `wikilink:create` path).
- On an image: Open in lightbox ([ImageLightbox.tsx](src/ui/media/ImageLightbox.tsx)) · Copy image.
- Anywhere: Copy (selection) · Edit note.

### A4. Editor (edit mode) — make the existing menu context-aware · depends on A1

- [ ] `LiveEditor.tsx` `buildMenuItems(hasSelection)` ignores what's under the cursor. Add a
  top section when the click lands on a wikilink (Open · Open in split · Create note), an image
  embed (Open in lightbox · Copy image) or another embed. Keep the generic items below.
- Remember: `media_key = ${url}#${ordinal}` must be computed identically everywhere; editor popups
  portal to `<body>`.

### A5. Right-rail Links panel rows · depends on A1

- [ ] [src/ui/rail/LinksPanel.tsx](src/ui/rail/LinksPanel.tsx) backlink / outgoing / media rows:
  Open · Open in split · Reveal in file explorer. Rail buttons use `onMouseDown → preventDefault`
  to keep editor focus — keep that for the menu trigger too.

### A6. Home dashboard + Workspace Overview note cards · depends on A1

- [ ] [views/home/dashboard/sections.tsx](src/views/home/dashboard/sections.tsx) (resume, learn,
  favourites cards) and [views/workspaces/WorkspaceOverview.tsx](src/views/workspaces/WorkspaceOverview.tsx):
  Open · Open on Desk · Open in split · Unfavourite (favourites section).

### A7. File explorer empty area — independent

- [ ] `onContextMenu` on the `.rootDrop` div in `FolderTree.tsx` → New folder · New note · New
  canvas (all at root). Fixes A0.1's hint. Must not fire when the right-click hit a folder/note row
  (those already `preventDefault` — check `e.defaultPrevented` or stop propagation).

### A8. Graph list rows + pseudo-nodes · depends on A1

- [ ] [GraphListView.tsx](src/ui/graph/GraphListView.tsx) rows: add `onContextMenu` calling the
  existing `onMenu(id, x, y)` (⋯ button and Menu key already do).
- [ ] Pseudo-nodes (`GraphView.tsx:1263` returns early on `node.isPseudo`): show **Create note**
  → existing `createFromPseudo`. Only where `canCreateHere` is true (vault graph, not workspace).

### A9. Independent, no shared builder needed

- [ ] **Trash rows** ([views/trash/TrashView.tsx](src/views/trash/TrashView.tsx)): Restore · Delete
  forever (keep the existing `showConfirmDialog`). With a selection: Restore N · Delete N forever.
- [ ] **Workspaces list cards** ([views/workspaces/Workspaces.tsx](src/views/workspaces/Workspaces.tsx)):
  Edit · Archive / Restore · Delete — same handlers as the hover buttons.

### Leave the native menu here (decided — don't add Jnana menus)

- Text inputs (title, tags, search, settings fields) — native Cut/Copy/Paste is right.
- Selected text inside AI replies — message menu covers the row; native Copy covers selections.
- Command palette results — keyboard surface.

### Conventions for every A-task

- Use `ContextMenu` from `src/ui/ContextMenu.tsx` (portaled, viewport-clamped, keyboard model).
- Add the keyboard twin: Shift+F10 / `ContextMenu` key on the focused element (see TabStrip,
  GraphListView for the pattern).
- Destructive items: `danger: true`, confirm via `showConfirmDialog` where the action is
  irreversible; failed writes → `toast.error` and return before updating local state.
- Run `npx tsc --noEmit` and `npm test`; ask the user to verify in `npm run tauri dev`.

### Suggested parallel split

- Session 1: A1 → then A2 (same files overlap least if done in sequence).
- Session 2: A0.1/A7 + A0.2 (FolderTree only — but **coordinate with A1**, which also edits
  FolderTree; run after A1 lands or rebase).
- Session 3: A9 (Trash + Workspaces) — fully independent.
- Session 4: A0.3 (release-build check) — independent, needs the user.
- After A1 lands: A3, A4, A5, A6, A8 in parallel (each touches different files).

---

## B. AI Rules (Capabilities → Rules + Settings → How the AI answers → Rules)

### Current state (reference)

- UI: `RulesBody` / `RulesPicker` ([src/ui/ai/RulesPicker.tsx](src/ui/ai/RulesPicker.tsx)), shown in the
  composer's Capabilities menu (`ChatComposer.tsx` `CapabilitiesContent`) and as a pill in
  [views/ai/ProjectsView.tsx](src/views/ai/ProjectsView.tsx). Settings in
  [ui/settings/AdvancedAiPanel.tsx](src/ui/settings/AdvancedAiPanel.tsx) ("Rules" section).
- Core: [core/aiRules.ts](src/core/aiRules.ts) (CRUD, `ensureDefaultRules`, `resolveEffectiveRules`,
  `buildRulesSystem`), [core/ai/ruleEngine.ts](src/core/ai/ruleEngine.ts) (`shouldRefresh`,
  `selectRules`, defaults: `counters`, `everyNTurns: 4`, `tokenThreshold: 3000`),
  `ruleDecide` / `ruleSelect` / `ruleDrift` / `ruleJudge` / `ruleMetrics`.
- Send path: `FreeChat.send` (~line 686) — effective rules = session ∪ project; block goes in the
  system prompt, and is re-sent before the newest user turn when `decideRefresh` fires.
- Scopes: per-conversation ticks (`ai.free.ruleIds`, reset to `[]` on new chat) + project rules
  (`ai_project_rules`). Rules themselves are vault-wide rows (`ai_rules`).
- Spec / plans: `docs/superpowers/specs/2026-07-28-adaptive-rules-design.md`,
  `docs/superpowers/plans/2026-07-28-adaptive-rules*.md`.

### B0. Product question — decide before B2 and B6 (needs the user)

My take (2026-11-23): the **problem is real** (instruction decay in long chats, worse on small /
local models) and **tail re-injection is the right fix**. The doubtful part is Rules as a
**separate user-facing concept**:

- Users now have six "how the AI behaves" layers: global system prompt, chat system prompt,
  conversation instructions, response style, skills, Rules. The only real difference between a
  Rule and an instruction is the reminder mechanism — an implementation detail, not a user concept.
- Phase 2 machinery (drift detection, LLM violation judge, RAG top-K) was built before Phase-1 beta
  data, and the default cadence is broken (B1), so no A/B result so far is meaningful.
- The benefit is invisible when it works — hard for users to trust or understand.

Options:
1. **Fold in (recommended):** keep the refresh engine, apply it automatically to global / project /
   conversation instructions; retire Rules as a separate list.
2. **Make Rules the single "always follow" layer:** merge the global/chat system prompts into it.
3. **Keep as is:** do B1–B3 (they make it usable), then B4–B8.

In all options: keep the counters cadence; hide drift / violation / top-K behind
General → Show developer options until beta data shows they help.

### B1. Bug — default cadence re-sends every turn · independent, do first

- [ ] `FreeChat.send` always passes `lastInjectedTurn: 0`, and `shouldRefresh` checks
  `turnIndex - lastInjectedTurn >= everyNTurns || approxTokens >= tokenThreshold`. Both are
  monotonic, so after turn 4 (or ~3000 tokens) the default **"Every few messages or in long chats"
  refreshes on every message** — effectively "Before every message". Inflates tokens and makes the
  strategy A/B meaningless.
- Fix: persist the real last-injected turn per conversation (alongside `ai.free.ruleAnchor`) and
  reset the token counter from that point — or, minimal: `turnIndex % everyNTurns === 0` and count
  tokens since the last injection. Remove the misleading `ponytail:` comment ("steady cadence").
- Add a test in `ruleEngine.test.ts` / `ruleDecide.test.ts`: with N=4, turns 1–12 refresh exactly
  at 4, 8, 12.
- Files: `src/ui/ai/FreeChat.tsx`, `src/core/ai/ruleEngine.ts`, `src/core/ai/ruleDecide.ts` + tests.

### B2. Rules don't persist across new chats · depends on B0 decision

- [ ] New chat does `setRuleIds([])` (`FreeChat.tsx:336`), so even the three seeded defaults are off
  until ticked — in every chat. Settings copy calls them "standing instructions".
- Fix: a per-rule "Use in every chat" flag (new column → migration, see
  `src-tauri/src/db/CLAUDE.md`), or seed new chats with default-on rules.

### B3. Project-inherited rules invisible in chat · independent

- [ ] `RulesBody` only gets the session's `selectedIds`. In a project chat, project rules are active
  but render unticked, and unticking does nothing (union). Capabilities badge counts session only,
  while the ModeLine (`aiLayers.ts`) does include project rules — they disagree.
- Fix: pass project rule ids into `RulesBody`; render them ticked + disabled with a "from project"
  hint; badge = effective count.
- Files: `RulesPicker.tsx`, `ChatComposer.tsx`, `FreeChat.tsx` (already has `ruleCatalog.project`).

### B4. Delete is one click, global, no undo · independent

- [ ] Trash icon sits beside the checkbox; rules are vault-wide, so deleting from one chat removes
  it from every chat and project. Add `showConfirmDialog` (say it affects all chats/projects) or an
  undo toast.

### B5. Rules can't be edited · independent

- [ ] No way to change text or the critical flag after creation (delete + re-add loses project
  links). `name` = first 30 chars of text, never shown or editable, but the ModeLine displays it —
  long rules appear truncated there. Add inline edit (text + critical); show the full text or a
  real name in the ModeLine.

### B6. "Critical" star is meaningless by default · depends on B0

- [ ] Critical only matters under `selection: 'rag-topK'` (experimental). Under the default
  "all enabled", the star does nothing. Hide it unless top-K is on, or explain it in the tooltip.

### B7. New rule isn't switched on · independent (tiny)

- [ ] `addRule` in `RulesBody` doesn't call `onSelectedIds`. Typing a rule in a chat and pressing
  Enter looks like it's active but isn't. Auto-tick the new rule.

### B8. Small polish · independent

- [ ] `ensureDefaultRules(...).catch(() => setRules([]))` shows "No rules yet." on a DB error —
  `toast.error` + an error state instead.
- [ ] `RulesPicker` pill (Projects view): hand-rolled popup with inline styles + fixed z-index, no
  Esc (use `useEscapeKey`); reuse `ComposerMenu` or a CSS module.
- [ ] Rule rows use native checkboxes + inline styles → CSS module, token-styled.
- [ ] Settings "Rules" section: drift mode/threshold, violation model/interval, top-K are a lot for
  a student-first audience (`PRODUCT.md`) — gate behind Show developer options.

### Suggested parallel split

- Session A: B1 (engine + FreeChat send path) — do first, fully independent of UI.
- Session B: B3 + B7 (RulesBody/ChatComposer) — small, same files.
- Session C: B4 + B5 + B8 (RulesPicker UI polish) — coordinate with Session B (same file) or run
  after it.
- B0 needs the user; B2 and B6 wait on it.

---

## C. Sidebar

### Current state (reference)

- [src/ui/Sidebar.tsx](src/ui/Sidebar.tsx) + [Sidebar.module.css](src/ui/Sidebar.module.css),
  [WorkspaceSwitcher.tsx](src/ui/WorkspaceSwitcher.tsx), prefs in
  [hooks/useSidebarPrefs.ts](src/hooks/useSidebarPrefs.ts), auto-hide via
  [hooks/useHoverReveal.ts](src/hooks/useHoverReveal.ts). Tests: `Sidebar.test.tsx` (auto-hide,
  open-workspace visibility only).
- Three modes: expanded (`--sidebar-width`), collapsed icon rail (`--sidebar-collapsed-width`,
  60px), auto-hide (rests as the rail, widens over the page on hover).
- Transcription jobs come from [context/TranscriptionContext.tsx](src/context/TranscriptionContext.tsx);
  done/error jobs auto-remove after `DONE_TTL` / `ERROR_TTL`.
- No other section of this file touches these files — C can run in parallel with A and B.

### C1. Transcription footer — bugs · independent, do first (one session, same files)

- [ ] **C1.1 Tray unreadable when collapsed.** `.transcribeTray` is `left:0; right:0` inside the
  sidebar, so in the 60px rail it's ~44px wide. Open it to the side of the rail (or portal it to
  `<body>` like `ContextMenu`) with a real min-width.
- [ ] **C1.2 Empty button in the collapsed rail.** Collapsed hides the label and chevron; the dot
  only renders while a job is `running`. With only done/error jobs left, the rail shows a bordered
  empty box. Show a status glyph (✓ / ⚠) and make a failed job visible (warning colour/dot).
- [ ] **C1.3 Auto-hide collapses under an open tray.** `useHoverReveal(!!wsMenu)` holds the sidebar
  open only for the workspace right-click menu. Hold it for `trayOpen` too
  (`useHoverReveal(!!wsMenu || trayOpen)`).
- [ ] **C1.4 Label says "Transcribing" when nothing is running.** Reflect state: "Transcribing (n)"
  / "n done" / "n failed" / "Transcriptions".
- [ ] Add `aria-expanded={trayOpen}` and `type="button"` to the toggle; replace
  `transition: … all` with the actual properties.
- [ ] Test in `Sidebar.test.tsx`: collapsed + only an error job → toggle has visible content and an
  accessible name.

### C2. Collapsed-rail information loss · independent

- [ ] **C2.1 Desk count disappears.** `.workingBadge` lives inside `.label`
  (hidden when collapsed). Show a small count/dot on the icon in the rail.
- [ ] **C2.2 Open workspaces look identical.** Without `w.icon` they all fall back to `<Folder>`.
  Tint with `workspaceColor(w)` (already used by `WorkspaceSwitcher`) or add a colour dot.

### C3. Two "workspace" concepts — product question (needs the user)

- [ ] The switcher at the top ("All notes" ▾) sets the app-wide **scope** and never navigates; the
  "Workspaces" item + open-workspace rows **navigate** to workspace pages. Users will read both as
  the same thing, and "All notes" sits right beside the "Notes" item.
- Options: relabel the switcher ("Showing: All notes" / "Focus: …"), move it out of the nav list
  (e.g. under the logo or into the page header), or merge scope with opening a workspace.

### C4. Plugin sidebar actions look like nav · independent

- [ ] `sidebarActions` render with the same `itemClass` as routes, directly after "AI", no
  separator. They run an action rather than navigate — add a divider / small "Plugins" group label.

### C5. Small polish · independent

- [ ] Persist `notesExpanded` / `wsExpanded` (plain `useState` → reset on reload) in
  `useSidebarPrefs` (module store + localStorage pattern).
- [ ] Tokens: `.sidebarNavItem:hover`, `.wsDisclosure:hover`, `.openWsClose:hover` use
  `rgba(var(--wash-rgb), …)` → use `--surface-hover` (CLAUDE.md: hover fills = semantic token).
  `.workingBadge` hardcodes `border-radius: 12px` → radius token.
- [ ] Dead CSS: `.quickNoteItem.active` never applies (Quick Note is a button with no active state).
- [ ] A11y: `<nav aria-label="Main">`; the sidebar's `<h1>Jnana</h1>` repeats on every page next to
  each view's own `<h1>` → make it a non-heading element (keep the visual).

### Suggested parallel split

- Session A: C1 (all transcription items + test).
- Session B: C2 + C4 + C5 — same file as C1 (`Sidebar.tsx`); run after C1 lands or rebase.
- C3 needs the user first.
- Verify visually in `npm run tauri dev` in all three modes (expanded / collapsed / auto-hide).

---

## D. Desk (Notes → Desk — the desk)

### Current state (reference)

- Files: [views/notes/working/](src/views/notes/working/) — `WorkingNotes.tsx` (desk, Ctrl+W / Ctrl+\),
  `EditorGroup.tsx` (pane), `SplitContainer.tsx` (dividers), `TabStrip.tsx` (tabs + tab menu),
  `EditorPane.tsx` (title, header actions, autosave, ⋮ menu), `layout.ts` (pure tree, tested),
  `useWorkingLayout.ts` (store, localStorage `jnana.working.layout.v2`). Rules:
  [src/views/notes/CLAUDE.md](src/views/notes/CLAUDE.md). Editor: [ui/editor/LiveEditor.tsx](src/ui/editor/LiveEditor.tsx).
- Only the active tab of a group mounts an `EditorPane` (one live CM6 per pane). A note opens
  once (`openNote`). Split moves the active note into the new pane.
- **(live)** = confirmed in the running app on 2026-11-24 (1536×794 window, three-column split ≈
  317px panes) via the WebView2 debug port; others are from code reading.
- To see the live UI: start with
  `$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9222"; npm run tauri dev`
  and drive it over CDP (screenshots, `Runtime.evaluate`). Restart without it afterwards.

### D1. Narrow-pane layout — bugs · independent, do first

- [ ] **D1.1 ⋮ "More options" unreachable (live).** `.headerActions` is `flex-shrink: 0` (~260px:
  Tags & tools text button, read toggle, plugin buttons, 120px status pill, ⋮). In a ~317px pane
  the ⋮ button renders outside the pane (pane right edge x=537, button at x=572) — Delete / Export /
  Favourite / Convert to canvas can't be reached.
- [ ] **D1.2 Title collapses to 0px (live).** `.titleInput` is `flex:1; min-width:0` at 1.75rem;
  measured width 0 in both narrow panes; status shows "Sa". Even at ~636px it clips mid-glyph
  ("Outline of the Sn") with no ellipsis.
- Fix both: container query on `.pane` (`container-type: inline-size`) — below ~520px turn
  "Tags & tools" into an icon, shrink the status pill to a dot, smaller title; below ~360px move the
  title onto its own row. Add `text-overflow: ellipsis` on the title.
- [ ] **D1.3 Media frames overflow (live).** `ResizableMediaFrame` keeps its stored pixel width
  (412px) inside a 222px editor → whole note scrolls sideways, text clipped. `max-width: 100%`
  (keep aspect ratio) on the frame/wrapper.
- [ ] **D1.4 Tab strip squeezed (live).** Four action buttons per strip (+, split right, split down,
  close pane) leave ~1.5 tabs visible plus a tiny horizontal scrollbar with arrow buttons. In narrow
  panes fold the actions into one ⋯ button; hide scrollbar arrow buttons.
- Files: `EditorPane.module.css`, `EditorPane.tsx`, `WorkingNotes.module.css`, `TabStrip.tsx`,
  `ui/editor/ResizableMediaFrame.module.css`. Verify live at 3 columns.

### D2. Tab switch loses cursor + scroll (live) · independent — top daily-friction item

- [ ] Switching tabs unmounts `EditorPane` (and its CM6 view); nothing restores selection or scroll.
  Live: scrolled "Outline of the Snap" to 1500px → switched away and back → `scrollTop` 0.
- Fix: module-level `Map<noteId, {anchor, head, scrollTop}>` (same pattern as `modeByNote`), saved
  on unmount, restored after the view mounts (selection via `EditorSelection`, then
  `scrollDOM.scrollTop`). Also focus the editor after a tab switch (no `autoFocus` today).
- Files: `EditorPane.tsx`, `LiveEditor.tsx` (expose an initial-state / restore hook via the handle).

### D3. No find / replace in a note · independent

- [ ] `@codemirror/search` isn't a dependency → no Ctrl+F in the editor. WebView2's own find (if any)
  misses off-screen text because CM6 virtualizes lines. Add `search()` + `searchKeymap`, style the
  panel with tokens (`--surface`, `--border-control`, `--accent`). It's a new dependency, but the
  official CM6 package from the same family already in use.

### D4. No max line width (live) · independent

- [ ] Editor and reading view run full pane width — ~1440px / ~180 chars per line on a normal
  window. No cap in `EditorPane.module.css` / `LiveEditor.module.css`, no setting. Cap the text
  column at ~70–80ch, centred (`.cm-content` + `.readBody`); optional "Full width" toggle (module
  store + localStorage).

### D5. Live preview inconsistencies (live) · independent

- [ ] Edit mode styles headings / bold / italic but shows raw `---` and raw `- ` list markers
  (`LiveEditor` decorations have no HorizontalRule / ListMark handling). Decorate: rule → thin
  line widget when the cursor is off the line; list mark → bullet glyph.
- [ ] Edit (sans) → Reading (serif, `--font-reading`) swaps the whole typography. Intended, but with
  the item above fixed the jump is smaller; consider matching heading scale/spacing between the two.

### D6. Header + chrome polish · independent

- [ ] **(live)** "Saved" status pill is a fixed 120px with right-aligned text → big gap after the
  read toggle (icon ends x=1279, text starts ≈1350). Left-align or shrink to content.
- [ ] **(live)** Editor scrollbar shows ▲/▼ arrow buttons → `::-webkit-scrollbar-button { display: none }`
  (globally if the token scrollbars are meant to be arrowless).
- [ ] Last-edited time only shows in reading mode; no word count (students writing assignments
  want it). Optional: small status line in edit mode.
- [ ] Read/Edit mode per note (`modeByNote`) is in-memory only — lost on restart while tabs/splits
  are restored. Persist with the layout.

### D7. Tabs · independent (TabStrip — coordinate with D1.4 and section A's tab-menu work)

- [ ] New/activated tab isn't scrolled into view (`.tabs` overflows-x, no `scrollIntoView`).
- [ ] Mouse wheel doesn't scroll the strip — reuse `views/home/dashboard/useWheelHorizontal.ts`.
- [ ] **(live)** Tabs are indistinguishable: no note-kind icon (canvas / quiz / flashcards / media);
  near-duplicate titles side by side ("Test Audio transcription" / "Test audio transcription");
  several "Untitled" tabs. Add the kind icon; fall back to the first content line for untitled.
- [ ] Tab label shows the *saved* title → lags ~800ms behind typing. Read the pane's draft title.
- [ ] Missing shortcuts: next/prev tab (Ctrl+Tab / Ctrl+PgUp/PgDn), reopen closed tab
  (Ctrl+Shift+T), focus pane N. Show existing shortcuts (Ctrl+W, Ctrl+\, Ctrl+Shift+\) in tooltips.
- [ ] Wording/icon: toolbar "Split down" vs menu "Split below" — pick one. "Close pane" uses
  `PanelRightClose` even for a bottom pane.
- [ ] **(live)** Tab menu on a pane's only tab: Split above/below/left/right are enabled but no-ops
  (`splitBeside` returns unchanged). Disable them like "Close others".

### D8. Splits · independent

- [ ] No way to reset sizes — double-click a divider → equalize siblings.
- [ ] `MIN_FRACTION = 0.12` is relative, not a pixel floor → nested splits get unusably small.
  Add a px minimum (e.g. 260px) alongside the fraction.
- [ ] Product question (needs the user): a note opens only once (`openNote` v1 rule) — can't view
  two parts of one long note side by side.

### D9. Autosave correctness · independent (small)

- [ ] `flushSave` writes `t.trim()` / `c.trim()` but compares the *untrimmed* draft to the trimmed
  saved note (also in the debounce effect). A draft ending in whitespace/newline never compares
  equal → the unmount / tab-switch / close flush writes again: bumps `updatedAt` (reorders "recent"),
  emits `note:saved`, triggers link resync and mirror writes. Compare with the same trim.
- [ ] `fetchFavourites()` loads the whole favourites list on every pane mount (every tab switch).
  Check the one note, or read from a shared store.
- Files: `EditorPane.tsx`. Add a test: draft `"abc\n"` saved once, then unmount → no second `update`.

### D10. Related dev-tooling note (not the Desk)

- [ ] Opening `localhost:1420` in a normal browser crashes every page: `LiveEditor.tsx:391` and
  `ChatComposer.tsx:472` call `getCurrentWebview()` in an effect, which throws synchronously outside
  Tauri ("reading 'metadata'"). Guard with `'__TAURI_INTERNALS__' in window` like
  `core/closeGuard.ts:47`. Only matters if browser-mode UI testing is wanted (optionally with
  `@tauri-apps/api/mocks` `mockIPC` for fake data).
- [ ] Optional: `npm run tauri:debug` script (tiny Node launcher, cross-platform) that sets
  `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222` for live UI review.

### Suggested parallel split

- Session A: D1 (narrow panes) — CSS-heavy, verify live at 3 columns.
- Session B: D2 + D9 (EditorPane state + autosave) — same file; do together.
- Session C: D3 + D5 (LiveEditor: search + decorations) — same file.
- Session D: D7 + D8 (TabStrip / SplitContainer) — after D1.4 lands (same TabStrip file), and
  coordinate with section A's tab-menu changes (A1 migrates the tab menu).
- D4, D6, D10 are small — fold into whichever session touches the file. D8's product question
  needs the user.

---

## E. Command palette (Search · Ctrl+`)

### Current state (reference)

- [src/ui/CommandPalette.tsx](src/ui/CommandPalette.tsx) + [CommandPalette.module.css](src/ui/CommandPalette.module.css),
  mounted once in `AppLayout`; opened by Ctrl/⌘+`, the sidebar's Search, or `openCommandPalette()`
  (`palette:open`). Search is the palette — there is no `/search` route.
- Keyword search: MiniSearch in [core/search.ts](src/core/search.ts) (`boost: title 3, tags 2,
  content 1`, `prefix: true`, `fuzzy: 0.2`), index built only while open, over note text +
  attachment/PDF text; searches **all vaults**, split into in-scope / "Outside <workspace>".
- Groups when typing: Notes (8) · Outside (8) · AI ("Search by meaning", when AI on + indexed) ·
  Commands (substring filter) · Settings (`searchSettings`, 6) · Workspaces (6).
- Snippets: [lib/searchSnippet.ts](src/lib/searchSnippet.ts) (`plainText`, `snippetAround`, `splitHighlight`).
- **(live)** = confirmed in the running app on 2026-11-24 via the WebView2 debug port.

### E1. Search quality (live) · independent, do first

- [ ] **E1.1 Fuzzy too loose + mis-ranked.** "test" highlighted "Con**tents**" and "**best**"; a
  fuzzy body hit ("Untitled") ranked above notes with "test" in the title ("Flash card test",
  "Test audio transcription"); "theme" / "dark" each matched 5 unrelated notes.
  Fix in `core/search.ts`: fuzzy only for terms ≥5 chars (MiniSearch `fuzzy: (term) => …`), and
  rank exact title / exact-term matches first (re-sort or a combined score with an exact-title bonus).
- [ ] **E1.2 Raw markdown in snippets.** "New test" shows "```table ,,, ,,, ,,,". `plainText`
  doesn't strip code/table fences or CSV table blocks. Strip fences + table syntax; skip
  blocks with no words.
- Add tests in the existing `core/search` / `lib/searchSnippet` test files: "test" must not return a
  note whose only match is "best"; exact-title match outranks a body-only match; fenced table
  never appears in a snippet.

### E2. Empty + no-result states (live) · independent

- [ ] **E2.1 No-match state.** "zzqxv" shows only "Search by meaning" — no "No notes match" text
  (the empty message never shows while AI is ready, because `flat` isn't empty). Show an explicit
  "No notes match" line, keep the meaning option below it.
- [ ] **E2.2 Create from query.** Add "Create note "<query>"" (title = query) as an action when
  there's a query — first row when there are no note matches.
- [ ] **E2.3 Recent notes on open.** Empty query shows only commands. Show ~5 recently opened /
  updated notes (active vault) above Commands — the most common reason to open the palette.
- [ ] **E2.4 Result cap.** Notes stop at 8 (and 8 outside) with no "N more". Add a "See all N in
  Notes" row that opens the Notes gallery filtered by the query (filtering lives in
  `views/notes/filterNotes.ts`).

### E3. Result identity (live) · independent

- [ ] Several identical "Untitled" rows; every note uses the same 📄 → show the note-kind icon
  (canvas / quiz / flashcards / media — via `getNoteType`) and the first content line for untitled.
- [ ] Palette searches all vaults, but results carry no vault label, and opening one silently
  switches the whole app's vault (`openNoteInWorking(id, vaultId)`). Add a vault badge on
  other-vault results + a toast "Switched to <vault>" when it happens.

### E4. Visual consistency (live) · independent

- [ ] Commands use coloured OS emoji (🏠 ✏️ 🤖 📁 ⚙️) while the app uses monochrome Lucide icons;
  all plugin note types share the same green 🧩 (Flashcard deck / Canvas / Quiz / Checklist
  indistinguishable). Use Lucide icons for built-in commands; let note types supply their icon.
- [ ] "Create" hint repeats the "New …" label — drop it or show a shortcut instead. Shortcut hint
  notation is mixed ("Ctrl+⇧+E") — use one style.
- [ ] Results scrollbar shows ▲/▼ arrow buttons (same as D6 — fix globally once).
- [ ] Group heading "AI" + row hint "AI" repeat each other.

### E5. Keyboard + a11y · independent

- [ ] **Shortcut.** Ctrl+` is unusual and hard on layouts where backtick is a dead key (German,
  French, Nordic). Add Ctrl/⌘+K (standard; free — CM6 only binds `Shift-Mod-k`), keep Ctrl+` as an
  alias. Update `PALETTE_SHORTCUT`, the sidebar tooltip, onboarding copy (CLAUDE.md: copy naming a
  keybinding must be checked against source) and `settingsIndex` if listed.
- [ ] Esc is handled only in the input's `onKeyDown` → no effect if focus left the input. Use
  `useEscapeKey` (respects stacked dialogs).
- [ ] A11y: dialog lacks `aria-modal="true"`; results aren't a `listbox` with `option`s and the input
  has no `aria-activedescendant` / `aria-controls`, so screen readers don't announce the active row.
- [ ] Command filter is plain substring — "prefs" doesn't find Settings. Add keywords/synonyms per
  command (e.g. Settings: "preferences options config").

### E6. Error handling · independent (small)

- [ ] "New <plugin type>" commands (`listNoteTypes()` → `create(...)`) have no try/catch — a failed
  create leaves the palette open with no message and an unhandled rejection. `toast.error` and
  return (CLAUDE.md: failed writes must say so).

### E7. Product question (needs the user)

- [ ] The Graph view has its own "Jump to a note…" box — a second search with different behaviour.
  Decide: keep (graph-local filter), or route it through the palette's search.

### Suggested parallel split

- Session A: E1 (`core/search.ts`, `lib/searchSnippet.ts` + tests) — no UI files.
- Session B: E2 + E3 + E6 (`CommandPalette.tsx` result building).
- Session C: E4 + E5 (`CommandPalette.tsx` / CSS / shortcut copy) — same file as Session B; run
  after it or rebase.
- E7 needs the user.

---

## F. Brand mark — logo, app icon, favicon

### Current state (reference)

- **App icon = Tauri's default logo** (yellow/teal) — `src-tauri/icons/*` unchanged since the
  scaffold commit. It's what shows in the taskbar, Start menu, title bar and installer.
- **Favicon = Vite's logo** — `index.html` → `/vite.svg` (`public/vite.svg`).
- **Sidebar mark = generic brain outline** — inline SVG in `Sidebar.tsx` (`.logoMark`), close to
  Lucide's `Brain`; reads as one more nav icon. Wordmark "Jnana" + mono tagline "SECOND BRAIN".
- Exploration done 2026-11-24 in the live app (DOM swap over the WebView2 debug port, no code
  changed). Final-round screenshots + the script that made them are in
  [docs/brand/logo-exploration/](docs/brand/logo-exploration/) (`sheet.png` = all sizes + taskbars,
  `large.png` = P1/P2/P3 big, `sidebar-P*-expanded|collapsed.png`, `refine2.mjs`). To re-run the
  script: start the app with the debug port (see section D), `node docs/brand/logo-exploration/refine2.mjs`
  — it writes into a `shots-refined-2/` subfolder next to itself.

### Decision so far

- **Mark: ज्ञ (jña — from *jñāna*, knowledge) in a rounded tile.** Rejected: brain (generic),
  diya/lamp (B1/B2 — kept as fallback), node-"J" (reads as a molecule/share icon).
- **Sidebar: P3 "soft" — chosen by the user** (`docs/brand/logo-exploration/sidebar-P3-soft-expanded.png`):
  accent-tinted tile (fill accent @18%, accent hairline @50%), glyph in the accent colour, so it
  follows the theme.

Reference preview SVG (24×24; glyph is **live text in Nirmala UI — preview only**, see F1). The
transform is the ink-fitted placement measured in the app (glyph ink = 60% of tile height,
centred, +0.2 optical nudge down):

```svg
<svg viewBox="0 0 24 24">
  <rect x="1" y="1" width="22" height="22" rx="6" fill="currentColor" opacity=".18"/>
  <rect x="1.5" y="1.5" width="21" height="21" rx="5.6" fill="none" stroke="currentColor" opacity=".5"/>
  <text transform="translate(6.175 16.811) scale(0.0809)" font-size="200" font-weight="700"
        font-family="Nirmala UI" fill="currentColor">ज्ञ</text>
</svg>
```

### F1. Make the glyph a real path · do first (blocks F2–F4)

- [ ] Replace the live `<text>` with an outlined `<path>`. **Don't trace Nirmala UI** (Microsoft,
  not licensed for that). Use an OFL font — **Noto Sans Devanagari Bold** (or Mukta / Hind, both
  OFL) — or redraw. Re-fit by ink: glyph height 60% of the tile, centred, nudge +0.2 down.
- [ ] Check it at 16px against the preview (`docs/brand/logo-exploration/sheet.png`) — the stem + hook must
  stay distinct.

### F2. Sidebar mark (P3 soft) · after F1

- [ ] Swap the inline brain SVG in `Sidebar.tsx` for the P3 tile (`currentColor`, colour from
  `--accent`), ~26px. Keep `aria-hidden`; the wordmark carries the name.
- [ ] **Watch-out (seen in the screenshots):** the soft outlined tile shares the shape language of
  the two header buttons right next to it (auto-hide / collapse — also outlined rounded squares),
  so in the collapsed rail it can read as a third button. Cheap ways to keep P3 but separate it:
  drop the hairline (fill only), use a larger radius than the buttons, or give the buttons a
  borderless/ghost style. Decide by screenshot, expanded + collapsed.
- [ ] Tagline "SECOND BRAIN": keep (lower contrast) or drop — user's call.

### F3. App icon + installer · after F1 (decision needed)

- [ ] **Pick the app-icon variant.** P3 soft washes out on a light Windows taskbar (16–18% tint on
  `#f3f3f3` — see `docs/brand/logo-exploration/sheet.png`, last column). Recommended: **P1 solid** for the
  app icon only — violet tile `#7c6af7` (DESIGN.md default accent), white glyph — while the sidebar
  stays P3. Alternative: a P3 tile on a dark plate so it holds on light taskbars.
- [ ] Export a 1024×1024 PNG (or SVG) source, then `npx tauri icon <source>` — regenerates every
  size in `src-tauri/icons/` (Windows .ico, macOS .icns, Linux PNGs, Store logos).
- [ ] Verify: Windows taskbar (light + dark), title bar, installer; CI builds macOS/Linux bundles
  from the same set.

### F4. Favicon · after F1

- [ ] Replace `public/vite.svg` with the tile SVG (e.g. `public/jnana.svg`) and point
  `index.html`'s `<link rel="icon">` at it. Fixed colours (favicon can't read theme tokens).

### F5. Optional

- [ ] Add the mark to Settings → About next to the version/licence block.
- [ ] Document the mark in DESIGN.md (construction: tile radius 6/24, glyph 60% height, colours,
  minimum size 16px, don't recolour outside accent/violet+white).

### Suggested order

F1 → then F2, F3, F4 in parallel (different files: `Sidebar.tsx` / `src-tauri/icons` /
`public` + `index.html`). F3's variant choice needs the user before export.

---

## G. Home dashboard (live re-check)

### Current state (reference)

- [views/home/dashboard/Dashboard.tsx](src/views/home/dashboard/Dashboard.tsx) builds the visible
  layout from `prefs.active.grid` (hidden filtered out, collapsed shrunk to `COLLAPSED_H`), and
  hands it to the hand-rolled [DashboardGrid.tsx](src/views/home/dashboard/components/DashboardGrid.tsx)
  (`GRID_COLS = 12`, `ROW_HEIGHT = 20`, absolute positions, `compact()` exported). Prefs:
  [useDashboardPrefs.ts](src/views/home/dashboard/useDashboardPrefs.ts) (localStorage
  `jnana.dashboard.prefs`). Sections: [sections.tsx](src/views/home/dashboard/sections.tsx).
- Auto-hidden cards: `backgroundTasks` when idle; `continueLearning` ("Also in progress") when
  ≤1 in-progress note.
- All findings below seen live on 2026-11-24 (1536×794 window, default layout, dark theme).

### G1. Cards overlap — bug · independent, do first (one line)

- [ ] Stored grid is invalid: `continueLearning` y4–12 overlaps `quickActions` y0–6 and
  `graphSnapshot` y6–21. Live: Quick actions (y 232–402) partly covered by "Also in progress"
  (from y 352), itself under Knowledge Graph.
- Root cause: `Dashboard.tsx` never runs `compact()` on the visible layout. When an auto-hidden
  card is hidden, `onLayoutChange` saves new positions for the others but keeps the hidden card's
  stale y ("hidden — keep its stored position"); when it reappears it lands on top of them.
- Fix: `const layout = compact(prefs.active.grid.filter(...).map(...))` (import `compact` from
  `DashboardGrid`). Add a test: hide a card, move another into its rows, unhide → no `collides()`.
- Self-heals existing saved layouts on next render (compaction pushes the overlapper down).

### G2. Card content clipped + nested scrollbars · after G1

- [ ] Body content vs visible height (px): Quick actions 211/121 (tile labels "New note…" cut),
  Favourites 273/151 (second row cut mid-card), Activity 155/91 (heatmap bottom row cut),
  Recent imports 686/151, Tidy up 134/121, Knowledge Graph 396/391 ("Open Full Graph →" clipped).
  Every card scrolls internally, each with ▲/▼ scrollbar arrows (same as D6).
- Fix options: (a) per-section `minH` in the defaults so content fits at the default size;
  (b) auto-fit height — measure the body once and grow `h` to content (cap it, then "Show all");
  (c) lists show N items + "Show all" instead of an inner scroller. Prefer (a)+(c).

### G3. Unbalanced columns · re-check after G1/G2

- [ ] Left column ends ~halfway down while the right keeps going → large empty area. May resolve
  once G1 compaction + G2 heights land; otherwise rebalance the default layout (`defaultGrid()`).

### G4. Knowledge Graph card · independent

- [ ] Tallest card (h15) shows the least: mostly dark empty space, tiny faint nodes. Either shrink
  its default height, zoom-to-fit the preview, or drop the preview and keep the four stat tiles +
  "Open Full Graph".

### G5. "Untitled" everywhere · shared fix with D7 / E3

- [ ] Hero "Pick up where you left off — **Untitled** · 100% read" and Recent imports "Untitled"
  rows say nothing. Use the same fallback as D7/E3 (first content line / filename for imports).
  Consider whether a 100%-read note should be the "pick up" suggestion at all.

### G6. Quick Note composer — Windows hint · independent (tiny)

- [ ] `NoteCreator.tsx:302` hardcodes "⌘ enter to save" — wrong on Windows/Linux. Use
  `formatChord('mod+enter')` (`lib/pluginHotkeys.ts`, already used in `WorkingNotes.tsx`).
  Grep for other hardcoded "⌘" in UI copy while there.

### Suggested order

G1 first (one-line root-cause fix + test), then G2 → re-check G3 live. G4, G5, G6 independent.

---

## H. Onboarding (first-run tour)

### Current state (reference)

- Flow: [ui/onboarding/OnboardingOverlay.tsx](src/ui/onboarding/OnboardingOverlay.tsx), copy as data
  in [OnboardingContent.tsx](src/ui/onboarding/OnboardingContent.tsx), art in `OnboardingArt.tsx`,
  deck builder [core/onboarding/steps.ts](src/core/onboarding/steps.ts) (comfort = depth, role =
  optional cards), state [hooks/useOnboarding.ts](src/hooks/useOnboarding.ts) (localStorage
  `jnana.onboarding.v1`; role + comfort only — no other settings touched).
- Replay: Settings → General → Welcome tour → "Replay the tour" (`replayOnboarding`); Developer
  panel has "Replay onboarding" + "Always show onboarding on launch".
- CLAUDE.md: track position by `StepId`, never index; copy naming a keybinding/menu path must be
  checked against source.
- Walked live on 2026-11-24 as student + power user (11 cards); user's state restored after.

### H1. Copy that's wrong · independent, small

- [ ] **"Capture anything"** says the composer "saves as you go" — false: `NoteCreator` saves only
  on "That's my note" / Ctrl+Enter (autosave exists only on the Desk). Fix the copy (or, if
  wanted, add draft autosave to the composer — separate task).
- [ ] **"The rest of the workshop"** says "Ctrl/⌘-`" — show the platform's chord via
  `formatChord` (`lib/pluginHotkeys.ts`). Keep in sync with E5 if the palette gains Ctrl+K.
- Both live in `OnboardingContent.tsx` (copy only, no flow change).

### H2. Doesn't match PRODUCT.md — product decision (needs the user)

- [ ] PRODUCT.md: first run asks **who you are** (student / researcher / casual /
  prefer-not-to-say) **and what you want Jnana to look like** (default, max-power, minimalist,
  casual, fun, wonky), then **adapts the interface** ("Ask, then adapt" is design principle #1).
  Built: roles student / researcher / professional / personal / exploring; no appearance
  question; answers only filter tour cards ("Nothing is locked in").
- Options: (a) update PRODUCT.md to describe what's built; (b) build adaptation — e.g. a
  role-based default dashboard layout (`useDashboardPrefs` presets), an appearance question that
  picks a theme preset + density. Decide before H5.

### H3. Card layout (live) · independent

- [ ] Card is a fixed `height: min(560px, 100%)` (`Onboarding.module.css:22`): text at the top, art
  pinned to the bottom, ~150–250px of empty space between on every card. Size to content (keep a
  max), or place the art beside / above the title.
- [ ] Progress dots: 6px, low contrast, no "3 of 11". Add a small text counter (or larger dots).
  The deck length changes mid-flow (10 → 11 dots after the comfort answer) — fine, but the counter
  makes it legible.
- [ ] "Skip onboarding" still shows on the finish card beside "Start using Jnana" — hide it there.
  Consider "Skip tour" as the label.

### H4. Finish card → a first action · independent (after H1)

- [ ] "Start with one note… link the first idea with `[[`" is advice, and "Start using Jnana" only
  closes. Add an action button that does it: **"Write my first note"** (closes the tour, opens the
  composer via `openComposer`). Optional secondary actions filtered by answers: power users →
  "Import my notes" (Settings → Backup & export); students → "Set up AI" / try a quiz.

### H5. Works well — keep

- Art is coherent and on-brand (outline style, accent highlights); copy is calm and specific
  (matches PRODUCT.md voice); Back/Next + deck logic work; replay is easy to find.

### Suggested order

H1 + H3 + H4 in one session (`OnboardingContent.tsx`, `OnboardingOverlay.tsx`, CSS). H2 needs the
user first.

---

## I. Quick Note composer ("Click to take a note")

### Current state (reference)

- [ui/editor/NoteCreator.tsx](src/ui/editor/NoteCreator.tsx) + `NoteCreator.module.css`, mounted once
  in `AppLayout`, shown on Home & Notes. Pill → bottom sheet (expanded) → fullscreen. Opened by the
  pill, sidebar "Quick Note", `openComposer()`.
- Draft (title / content / tags / favourite) lives in `useViewState` (`notes.composer.*`) —
  **in-memory only**; survives view switches, not a restart. Saves only on "That's my note" /
  Ctrl+Enter (`handleSave`). No autosave, no `registerCloseFlush`.
- Checked live 2026-11-24 (opened and collapsed only; nothing typed or saved).

### I1. Draft lost on window close — data-loss bug · independent, do first

- [ ] Closing the window (or a crash / reload) silently drops an unsaved composer draft: it's only
  in the in-memory view store, and the composer never registers with `registerCloseFlush`
  (`core/closeGuard.ts` exists for exactly this — CLAUDE.md "Debounced saves must flush on window
  close"). Also contradicts the tour copy "saves as you go" (H1).
- Fix (pick one): (a) persist the draft to localStorage on change (module store + localStorage
  pattern, like `useComposerOptions`) and restore on boot; (b) `registerCloseFlush` → save the
  draft as a real note on close. (a) is safer (no surprise notes) — then "saves as you go" can stay.
- Test: draft set → simulate reload of the store → draft restored.

### I2. Failed save leaves the composer stuck · independent

- [ ] `handleSave` collapses the sheet, then awaits `onCreate` / `flushPendingMedia` / `onUpdate`
  with **no try/catch**. If any throws: `saving` never resets → "Saving…" + disabled toolbar for
  the rest of the session; unhandled rejection; no toast from the composer. If `onCreate`
  succeeded but a later step failed, the draft isn't cleared → pressing save again **creates a
  duplicate note**.
- Fix: try/finally around the save (always `setSaving(false)`); on failure `toast.error`, reopen
  the sheet with the draft; once `onCreate` returned an id, keep it so a retry updates that note
  instead of creating a second one (CLAUDE.md: failed writes must say so).
- [ ] Ctrl+Enter path skips the `isRecording` guard the button has (button is disabled while
  recording) → saving mid-recording. Apply the same guard in `handleKeyDown`.

### I3. Body text is monospace by accident (live) · independent, tiny

- [ ] Composer body `.cm-content` computes to `monospace` (placeholder too): `.bodyEditor
  :global(.cm-scroller)` sets size/line-height but no `font-family`, so CodeMirror's default
  `monospace` wins. Desk sets `var(--font-body)`. Add `font-family: var(--font-body)` →
  the same note looks the same in both editors.

### I4. Layout of the expanded sheet (live) · independent

- [ ] Body gets ~150px of a ~490px sheet: 70px header holding only the ☆, 90px title row at
  28.8px, 90px tags + two unlabeled icon buttons, then the body. For a *quick* note the body
  should dominate: smaller title (~1.25rem), move ☆ into the footer next to save, drop the empty
  header row (keep maximize/collapse top-right).
- [ ] The two buttons under "Add tags…" (sparkle / link) are icon-only — meaning only via tooltip
  ("Suggest tags" / "Suggest links"). Add short labels or merge into one "Suggest" menu.
- [ ] The collapsed pill floats over page content with no reserved space (live: covers "Notes
  without tags" on Home). Add bottom padding = pill height to the Home / Notes scroll containers.
- [ ] Pill always says "Click to take a note" even when a draft is waiting — show "Continue
  draft…" (or a dot) when title/content is non-empty.
- [ ] The ✕ is labelled "Collapse" but reads as discard; there's no actual "Discard draft" anywhere
  (only select-all + delete). Add "Discard draft" (with confirm if non-empty) to the footer or a ⋯.
- [ ] Hint "⌘ enter to save" on Windows → `formatChord('mod+enter')` (same item as G6 — do once).

### I5. Small

- [ ] Dock className renders a literal `undefined` class when collapsed (`Styles[state]` has no
  `.collapsed` rule) — `${Styles[state] ?? ''}`.

### Suggested order

I1 + I2 together (`NoteCreator.tsx` save/draft path, tests) → I3 + I4 + I5 (CSS/markup). G6 and
H1's composer copy depend on I1's decision.

---

## J. Light theme pass

### Current state (reference)

- Previewed the **Paper** preset (`id: 'light'`) live on 2026-11-24 by applying its CSS vars via
  `applyVars(themeFromPreset('light'))` + `theme:changed` — not persisted; restored after.
  Views: Home, Desk (+ tab menu, right rail), command palette, Graph, AI, Workspaces,
  Settings → Appearance, Trash.
- Static grep: **no** raw `rgba(255,255,255,…)` washes left in `src/**/*.css` (outside main.css) —
  the token pass held. Overall the light theme is clean and readable.

### J1. Dashboard cards cast a shadow at rest · independent, tiny

- [ ] `Dashboard.module.css:418` `.card { box-shadow: var(--shadow-md) }`. DESIGN.md: "A card at
  rest casts no shadow" (separation = tone + 1px border; shadows only for floating surfaces).
  Invisible on dark, clearly visible on light. Remove (keep the moving-card shadow at :204).

### J2. Knowledge Graph preview barely visible · independent (pairs with G4)

- [ ] On Paper the dashboard graph preview's nodes/links are faint grey on near-white (links use
  `--text-3` at 16% alpha — `GraphPreviewCard.tsx:20`). Also weak on dark. Raise link alpha /
  use `--text-2` for nodes, or fold into G4's redesign of that card.

### J3. Dead stylesheet · independent, tiny

- [ ] `src/themes/default.css` ("add these blocks") isn't imported anywhere; it carries a
  `.composer-save { color: #fff }` that would break the `--on-accent` rule if it were. Delete the
  file.

### J4. Shared with other sections (fix once, note here for verification)

- Scrollbar ▲/▼ arrow buttons also show on light (D6 / E4 / G2).
- Emoji icons in the palette and the Workspaces list (📁 ✍️ next to a colour dot) look heavier on
  light; same fix as E4 (Lucide icons).

### J5. Not yet checked

- [ ] Other light-family presets: **Reading** (sepia), **Rosé Dawn**, **Solarized**, plus
  **High Contrast**. Same method — preview script in the session that did this pass; re-create
  with `applyVars` + `themeFromPreset(id)` over the debug port.

### Suggested order

J1 + J3 in one tiny session; J2 with G4; J5 when convenient.
