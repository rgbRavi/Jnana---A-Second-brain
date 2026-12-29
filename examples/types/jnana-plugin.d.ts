// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

/**
 * Types for writing a Jnana plugin.
 *
 * Everything lives in the ambient `Jnana` namespace, so a plugin source file in
 * the same folder gets completion with no import and no tsconfig:
 *
 *   const plugin: Jnana.Plugin = { id: 'com.you.thing', name: 'Thing', version: '1.0.0',
 *     init(ctx) { ctx.ui.registerCommand({ id: 'thing.hi', label: 'Say hi', run: () => {} }) } }
 *   export default plugin
 *
 * Which members of `ctx` exist depends on the manifest: `notes` needs the `notes`
 * permission, `media` needs `media`, `net` needs `network` plus declared `hosts`,
 * `ai` needs `ai`,
 * and the rendering hooks (`registerNoteType`, `ui.registerWidget`,
 * `ui.registerRailPanel`) exist only on the main-thread runtime — calling them in a
 * `"runtime": "worker"` plugin throws. Everything declarative (`registerSettings`,
 * `registerBlockPanel`, `registerDashboardCard`, `registerFence`) works on both
 * runtimes.
 */
declare namespace Jnana {
  /** A note, as plugins see it. */
  interface Note {
    id: string
    title: string
    content: string
    tags: string[]
    createdAt: number
    updatedAt: number
    /** Set when the note belongs to a plugin-provided type. */
    kind?: string
    folderId?: string | null
    vaultId?: string
  }

  /** Per-plugin key/value storage. Values are JSON-serialized for you, and the
   *  store is scoped to your plugin id — you cannot read another plugin's keys.
   *  Limit: 5 MB per plugin. */
  interface PluginStorage {
    get<T = unknown>(key: string): Promise<T | null>
    set(key: string, value: unknown): Promise<void>
    delete(key: string): Promise<void>
    list(): Promise<Record<string, string>>
  }

  /** Requires the `notes` permission. Every call is scoped to the active vault:
   *  notes elsewhere are invisible, and a write to one is refused. */
  interface PluginNotesApi {
    getAll(): Promise<Note[]>
    getById(id: string): Promise<Note | undefined>
    /** Case-insensitive title/content substring match. */
    search(query: string): Promise<Note[]>
    /** Create a note in the active vault. */
    create(title: string, content?: string): Promise<Note>
    /** Replace a note's body (title, tags and placement are untouched). */
    saveContent(noteId: string, content: string): Promise<void>
  }

  /** One attachment a note embeds. */
  interface NoteMedia {
    kind: 'image' | 'video' | 'audio' | 'pdf' | 'webpage' | 'youtube' | 'document'
    label: string
    /** 'asset' is a file Jnana stores (pass `target` to `media.read`). */
    source: 'asset' | 'url' | 'path'
    target: string
  }

  /** Requires the `media` permission — separate from `notes`, because an
   *  attachment is often a scan, a photo or a recording. Reads are capped at
   *  25 MB per file. */
  interface PluginMediaApi {
    list(noteId: string): Promise<NoteMedia[]>
    read(filename: string): Promise<Uint8Array>
    /** Store bytes as a new asset; embed the returned filename with
     *  `![](jnana-asset://<filename>)`. */
    write(bytes: Uint8Array, extension: string): Promise<string>
  }

  /** One row of a settings pane. */
  interface PluginSettingField {
    key: string
    label: string
    hint?: string
    type: 'toggle' | 'text' | 'select' | 'number'
    default?: string | number | boolean
    /** Required for `select`. */
    options?: { value: string; label: string }[]
    min?: number
    max?: number
    step?: number
  }

  /** A settings pane Jnana renders with its own controls — the way a worker
   *  plugin, which has no UI, gets configured. Values are stored in your own
   *  storage under `__settings`. */
  interface PluginSettingsDefinition {
    fields: PluginSettingField[]
    onChange?: (values: Record<string, unknown>) => void
  }

  /** UI you describe and Jnana draws. Used by block panels and fences, so the
   *  same code works in the sandbox and on the main thread. Text only. */
  type PluginBlock =
    | { type: 'heading'; text: string }
    | { type: 'text'; text: string }
    | { type: 'list'; items: string[]; ordered?: boolean }
    | { type: 'table'; headers?: string[]; rows: string[][] }
    | { type: 'button'; label: string; actionId: string }
    | { type: 'divider' }

  /** A right-rail panel you render yourself. Main-thread runtime only. */
  interface PluginRailPanel {
    id: string
    title: string
    Component: () => unknown
  }

  /** A right-rail panel described as blocks. Registering the same id again
   *  replaces its contents — that is how you update it. Both runtimes. */
  interface PluginBlockPanel {
    id: string
    title: string
    blocks: PluginBlock[]
    /** A `button` block was pressed. */
    onAction?: (actionId: string) => void
  }

  /** A Home dashboard card described as blocks. It lands below the user's cards,
   *  and they can move, resize, collapse or hide it. Registering the same id again
   *  replaces its contents. At most 3 per plugin. Both runtimes. */
  interface PluginDashboardCard {
    /** Unique within your plugin. Letters, digits, . : - _ (max 64). */
    id: string
    /** Card header. Trimmed to 40 characters. */
    title: string
    blocks: PluginBlock[]
    /** A `button` block was pressed. */
    onAction?: (actionId: string) => void
  }

  /** A theme you contribute. It shows up in Settings → Appearance next to the
   *  built-in presets; the user picks it, a plugin never applies it. Tokens are
   *  **validated** — colours must be six-digit hex (`#7c6af7`; Jnana derives hover,
   *  soft and label colours from them by channel arithmetic, which needs that
   *  form), lengths `12px`, durations `200ms`, easings a keyword or
   *  `cubic-bezier()` — and anything else is dropped, so a theme cannot carry
   *  `url()` or arbitrary CSS.
   *  Leave tokens out and they come from the matching built-in preset. */
  interface PluginTheme {
    id: string
    name: string
    base: 'dark' | 'light'
    tokens: {
      '--bg'?: string
      '--surface'?: string
      '--surface-2'?: string
      '--surface-3'?: string
      '--border'?: string
      '--border-hover'?: string
      '--accent'?: string
      '--text-1'?: string
      '--text-2'?: string
      '--text-3'?: string
      '--danger'?: string
      '--success'?: string
      '--warning'?: string
      '--star'?: string
      '--radius-sm'?: string
      '--radius-md'?: string
      '--radius-lg'?: string
      '--motion-scale'?: string
      '--motion-duration-fast'?: string
      '--motion-duration-base'?: string
      '--motion-duration-slow'?: string
      '--motion-ease'?: string
      /** `0.2` to `1`: how much of the surface colour glass keeps. */
      '--glass-tint'?: string
    }
  }

  /** A backdrop behind the app, drawn by Jnana from your parameters. Omit
   *  `colors` to follow the active theme — then it re-themes for free.
   *
   *  A user's own wallpaper (Settings → Appearance) takes precedence: if one is
   *  set, yours waits until they remove it. */
  interface PluginBackground {
    kind: 'gradient' | 'aurora' | 'image'
    /** 2–4 CSS colours (hex or rgb()/hsl()). Gradient and aurora only. */
    colors?: string[]
    /** Degrees, 0–360 (default 135). Gradient only. */
    angle?: number
    /** Seconds per drift cycle, 4–240 (default 40). Gradient and aurora only. */
    speed?: number
    /** 0–1 (default 1). */
    opacity?: number
    /** `image` only — a path inside **your own plugin folder**, e.g. `bg/dusk.jpg`
     *  (png, jpg, webp, avif, gif; 8 MB max). There is no URL form: a remote
     *  image would be an outbound request on every paint, and the WebView's CSP
     *  blocks it. Ship the file in your package. */
    file?: string
    /** `image` only: how it fills the window (default `cover`). */
    fit?: 'cover' | 'contain' | 'tile'
    /** `image` only: 0–1 blend toward the theme's background. Defaults to 0.4,
     *  because text over an undimmed photo is a contrast problem. */
    dim?: number
    /** `image` only: blur radius in px, 0–40. */
    blur?: number
  }

  /** A fenced code language you render, e.g. `lang: 'weather'` for ```weather.
   *  Return blocks; if you throw, time out (3s) or return nothing, the plain code
   *  block is shown instead. Both runtimes. */
  interface PluginFence {
    lang: string
    render: (source: string) => PluginBlock[] | Promise<PluginBlock[]>
  }

  interface PluginNetResponse {
    ok: boolean
    status: number
    /** The body as text — call JSON.parse yourself. */
    body: string
  }

  /** Requires the `network` permission. Only the hosts your manifest declares in
   *  `"hosts"` can be reached; https only, 30s timeout, 5 MB response ceiling. */
  interface PluginNetApi {
    request(
      url: string,
      init?: { method?: string; headers?: Record<string, string>; body?: string },
    ): Promise<PluginNetResponse>
  }

  /**
   * App events. You cannot emit Jnana's own note/link/annotation events.
   *
   * `emit('toast:info' | 'toast:success' | 'toast:error', 'some text')` shows the
   * user a toast — for a worker plugin, which has no UI of its own, that is the
   * way to say anything at all.
   */
  interface PluginBus {
    on<T = unknown>(event: string, handler: (payload: T) => void): void
    emit<T = unknown>(event: string, payload: T): void
  }

  interface NoteViewProps {
    note: Note
  }

  interface NoteEditorProps {
    note: Note
    /** The note's raw content; you own whatever format you keep in it. */
    value: string
    onChange: (next: string) => void
  }

  /** A note type your plugin provides. Main-thread runtime only. */
  interface NoteTypeDefinition {
    /** Matched against `note.kind`. */
    id: string
    label: string
    /** Read mode. */
    View: (props: NoteViewProps) => unknown
    /** Edit mode. */
    Editor: (props: NoteEditorProps) => unknown
    /** Plain text for search and AI indexing — without this a JSON-content note
     *  indexes as raw JSON. */
    toSearchText?: (note: Note) => string
    /** Markdown for export. */
    toExportMarkdown?: (note: Note) => string
    /** Starting content for a new note of this type. */
    newContent?: () => string
    /** Text carrying this note's `[[wikilinks]]`, for the graph and backlinks.
     *  Omit when your format has none — raw content is never scanned. */
    toLinkText?: (note: { content: string }, titleOf: (id: string) => string | undefined) => string
    /** Rewrite `[[from]]` to `[[to]]` when a linked note is renamed. */
    renameLinks?: (content: string, from: string, to: string) => string
  }

  /** A panel in the plugin widget tray. Main-thread runtime only. */
  interface PluginWidget {
    id: string
    title: string
    Component: () => unknown
  }

  /** An entry in the command palette. Works on both runtimes. */
  interface PluginCommand {
    id: string
    label: string
    /** Emoji or short glyph shown in the palette. */
    icon?: string
    hint?: string
    /** A suggested shortcut, e.g. `mod+shift+k` (`mod` = Ctrl/⌘). The user can
     *  rebind or clear it in Settings → Plugins; Jnana's own bindings win. */
    hotkey?: string
    run: () => void
  }

  /** Where a plugin action appears. */
  type PluginActionSlot = 'note.menu' | 'editor.toolbar' | 'sidebar'
  interface PluginAction {
    /** Unique within your plugin. Letters, digits, . : - _ */
    id: string
    slot: PluginActionSlot
    /** Menu text / button tooltip / sidebar label. Trimmed to 40 characters. */
    label: string
    /** Emoji or 1–2 character glyph (default 🔌). */
    icon?: string
    /** `noteId` is set for note.menu and editor.toolbar. */
    run(target: { noteId?: string }): void
  }

  interface PluginUiApi {
    /** Main-thread runtime only — throws in a worker plugin. */
    registerWidget(widget: PluginWidget): void
    registerCommand(command: PluginCommand): void
    /** Both runtimes. */
    registerSettings(definition: PluginSettingsDefinition): void
    /** Main-thread runtime only — throws in a worker plugin. */
    registerRailPanel(panel: PluginRailPanel): void
    /** Both runtimes. */
    registerBlockPanel(panel: PluginBlockPanel): void
    /** Both runtimes. At most 3 per plugin. Registering the same id again replaces it. */
    registerDashboardCard(card: PluginDashboardCard): void
    /** Both runtimes. */
    registerFence(fence: PluginFence): void
    /** Both runtimes. At most 3 per slot. Registering the same id again replaces it. */
    registerAction(action: PluginAction): void
    /** Both runtimes. Refused (with a Plugin Console warning) if no token parses. */
    registerTheme(theme: PluginTheme): void
    /** Both runtimes. `null` clears it. One backdrop at a time, app-wide. */
    setBackground(background: PluginBackground | null): void
  }

  interface MotionAnimateOptions {
    /** ms, capped at 10000 */
    duration: number
    delay?: number
    easing?: string
    /** duration × iterations is capped at 10s; Infinity counts as 1 */
    iterations?: number
    /** Only honoured inside your own overlay/clone layers — real UI always springs back. */
    fill?: FillMode
  }

  /** Stable targets. Add-only: Jnana never renames or removes one. `note` takes a note id as key. */
  type MotionAnchor =
    | 'sidebar' | 'sidebar.notes' | 'main' | 'composer' | 'composer.pill' | 'trash'
    | 'note' | 'notes.list' | 'editor' | 'folder' | 'graph' | 'rail'
    | 'rail.links' | 'links.outgoing' | 'links.out'

  /**
   * `ctx.motion` — needs the `motion` permission, main-thread runtime only.
   * Every call costs one unit of your 50/s budget. All methods no-op (null / no-op
   * unsubscribe) under reduced motion, after Ctrl/⌘+Alt+M, or once your handlers
   * have thrown 5 times (only your `listen`/`every`/`idle` handlers count — the host
   * catches those; `ctx.bus.on` handler errors are swallowed by PluginBus itself and
   * don't count here). Everything you create is removed when your plugin unloads.
   * Triggers: `ctx.bus.on(...)` for app events (incl. `note:trashing`,
   * `composer:saving`, `route:changed`), `listen` for DOM events, `every`/`idle` for background.
   */
  interface PluginMotionApi {
    readonly version: number
    reduced(): boolean
    anchor(name: MotionAnchor | string, key?: string): HTMLElement | null
    anchors(name: MotionAnchor | string, key?: string): HTMLElement[]
    overlay(): HTMLElement | null
    /** Copy in its own layer (`clone.parentElement`), removed after 10s. Max 8 live. */
    clone(target: Element): HTMLElement | null
    animate(target: Element, keyframes: Keyframe[] | PropertyIndexedKeyframes, options: MotionAnimateOptions): Animation | null
    listen(anchor: MotionAnchor | string, type: string, handler: (el: HTMLElement, event: Event) => void): () => void
    /** min 250ms */
    every(ms: number, fn: () => void): () => void
    /** `fn` after `ms` with no input; `onWake`: first input after `fn` fired — use it to dismiss an idle effect (runs even under reduced motion). */
    idle(ms: number, fn: () => void, onWake?: () => void): () => void
    /**
     * Claim an app moment — an event such as `note:trashing`, `note:created`,
     * `note:restored`, `note:favourited`, `note:tagged`, `note:moved`,
     * `quiz:completed`, `composer:saving`, `route:changed`, `link:created`, `link:removed`,
     * `vault:switched`, `workspace:scoped`, `pane:opened` (list: lib/motion/moments.ts).
     * Only ONE claimant plays per moment: the user's pick in Settings → Appearance →
     * Motion, else a third-party plugin over a built-in, else plugin-id order.
     * Use this, not `ctx.bus.on`, for anything you animate. Returns an unclaim. (v2)
     */
    on<T = unknown>(moment: string, handler: (payload: T) => void): () => void
  }

  /**
   * Write-only logging, in both runtimes, no permission needed. Lines show up in
   * Settings → Developer → Developer Log (filter by your plugin id; the tab appears once General → Show developer options is on) and in the
   * Plugin Console; `warn`/`error` are also written to the app's log file.
   * `data` is structured context — secrets and note bodies are redacted, long
   * values clipped, messages capped at 1000 chars. Every call counts against your
   * call budget, so don't log inside a hot loop. You can't read or clear the log.
   *
   *   ctx.log.info('Synced', { items: 12, ms: 340 })
   *   ctx.log.error('Sync failed', { status: res.status })
   */
  interface PluginLogApi {
    debug(message: string, data?: unknown): void
    info(message: string, data?: unknown): void
    warn(message: string, data?: unknown): void
    error(message: string, data?: unknown): void
  }

  // ----- ctx.ai: parts for Jnana's agents -----
  //
  // Ids are local ones matching ^[a-z0-9_-]{1,40}$; Jnana stores them as
  // `<your plugin id>.<id>`. A refused part is logged as a warning, never thrown.
  // Per plugin: 20 tools, 10 outputs, 10 permissions, 10 agents, 10 limits,
  // 10 contexts, 10 triggers and 1 editor section. Text over its limit is
  // refused, not cut. Each part may only name what is already registered, so
  // register permissions and limits, then tools, then outputs, then contexts,
  // triggers and the editor section, then agents.
  //
  // Older versions of Jnana don't have `registerLimit`, `registerContext`,
  // `registerTrigger`, `fireTrigger` or `registerEditorSection`: call them as
  // `ctx.ai?.registerLimit?.(…)`, don't list a part you couldn't register (a tool
  // naming an unknown limit is refused), and read `run.settings?.` and
  // `run.budget?.`.

  type MaybePromise<T> = T | Promise<T>
  /** How an item is shown on the review card: at most 50 rows, 20,000 characters each. */
  type PluginAgentPreview =
    | { type: 'markdown'; text: string }
    | { type: 'fields'; rows: { label: string; value: string }[] }
  type PluginAgentValidated = { ok: true; value: unknown } | { ok: false; error: string }

  /** What a tool is handed for one call from an agent run. */
  interface PluginAgentRun {
    vaultId: string
    /** Pages the agent read this run; one entry per known address of a page. Absent when the run has no web tools. */
    pages?: { n: number; url: string }[]
    /** Notes in the run's vault, not necessarily the one on screen. Only with the `notes` permission. */
    notes?: Pick<PluginNotesApi, 'getAll' | 'getById' | 'search'>
    /** Aborted when the user stops the run, the call times out or your plugin is turned off.
     *  Honour it: in the sandbox, a stopped tool that never answers keeps your direct
     *  writes refused until the plugin is turned off and on. */
    signal: AbortSignal
    /** Your editor section's values on this agent, defaults filled in (a select without one:
     *  its first option); `{}` without a section. */
    settings: Record<string, string | number | boolean>
    /** The limits this tool lists, counted over the whole run. */
    budget: {
      get(limitId: string): Promise<{ used: number; max: number }>
      /** Counts one use; false once the limit is spent. Throws for a limit the tool doesn't list. */
      take(limitId: string): Promise<boolean>
    }
    /** Leave a draft in the review folder. Only for an output this tool makes, at most
     *  1,000,000 characters as JSON. `title` is the one used (a number is added if taken).
     *  While an agent is using your tool, `ctx.notes` and `ctx.media` writes are refused:
     *  nothing is live until the user approves it. */
    emit(outputId: string, draft: PluginAgentDraft): Promise<{ title: string }>
  }

  interface PluginAgentDraft {
    title: string
    /** Note outputs. */
    content?: string
    tags?: string[]
    /** Item outputs: whatever your `validate` and `approve` understand. */
    payload?: unknown
  }

  interface PluginAgentTool {
    id: string
    /** Up to 40 characters. */
    label: string
    /** Up to 120 characters. */
    summary: string
    /** What the model reads. Up to 1,000 characters. */
    description: string
    /** A `type: 'object'` JSON schema, up to 8,000 characters as JSON. */
    parameters: Record<string, unknown>
    /** Your own registered permissions. `targetArg`: the argument naming what the call
     *  acts on, required for a permission with a `targetLabel`. A call without it, over 200
     *  characters, holding control characters, or equal to `*` is refused. */
    permissions?: { id: string; targetArg?: string }[]
    /** Your own local limit ids. The user sets them on agents that use this tool. */
    limits?: string[]
    /** One call may take 5 minutes. A result over 16,000 characters is cut. */
    run(args: Record<string, unknown>, run: PluginAgentRun): MaybePromise<string>
  }

  interface PluginAgentPermission {
    id: string
    /** Up to 40 characters. */
    label: string
    /** Completes "wants to …", up to 120 characters. `{target}` is replaced by the target. */
    action: string
    /** What a target is, e.g. 'city' (up to 40 characters). Present = the user can allow
     *  single targets, and `action` must contain `{target}`. */
    targetLabel?: string
  }

  /** `validate`, `preview` and `approve` are used by item outputs only, and each may take 10 seconds.
   *  A slower `approve` is reported as "took too long" but may still finish afterwards, so a retry
   *  can apply it twice: make it safe to repeat. A markdown preview shows images and embeds as
   *  text. Draft titles are at most 200 characters. */
  interface PluginAgentOutput {
    id: string
    /** Up to 40 characters. */
    label: string
    /** Up to 120 characters. */
    summary: string
    /** A lucide name from the agent icon set; unknown names fall back. */
    icon?: string
    /** Local id of your tool that makes it; one output per tool. */
    tool: string
    /** A plain note (`{ note: null }`), a note of a kind you registered (main runtime only),
     *  or an item only your plugin understands. */
    storage: { note: string | null } | 'item'
    validate?(payload: unknown): MaybePromise<PluginAgentValidated>
    preview?(value: unknown): MaybePromise<PluginAgentPreview>
    /** Required for items: what approving does. */
    approve?(value: unknown): MaybePromise<void>
  }

  interface PluginAgentDefinition {
    id: string
    /** Up to 60 characters, and not a built-in agent's name. */
    name: string
    icon?: string
    description: string
    instructions: string
    /** Your local tool ids, or Jnana tool names such as 'search_notes'. If one of them
     *  isn't available, the agent refuses to run and names it. */
    tools: string[]
    /** Your local output ids, or 'jnana.note' etc. */
    outputs?: string[]
    /** Also takes your own local limit ids. */
    limits?: { maxSteps?: number; maxNotes?: number; maxSearches?: number; maxReads?: number; [limitId: string]: number | undefined }
    /** What it reads before it starts: your local context ids, or `jnana.openNote`,
     *  `jnana.openFolder`, `jnana.today`. At most 5. */
    context?: string[]
    /** What can start it: your local trigger ids, or `jnana.quizFinished`. At most 5. The user
     *  is still asked before it starts, unless they allowed it to run without asking. */
    triggers?: string[]
  }

  /** Something an agent can read before it starts. What it returns is sent to the user's AI
   *  provider as reference data. */
  interface PluginAgentContext {
    id: string
    /** Up to 40 characters. */
    label: string
    /** Up to 120 characters. */
    summary: string
    /** '' = nothing to add. Has 10 seconds; text past 16,000 characters is cut. Always settle, and
     *  stop on `signal`: until your promise settles, also after the 10 seconds, your plugin counts
     *  as in use by an agent, so its direct writes and `fireTrigger` are refused. */
    collect(run: Pick<PluginAgentRun, 'vaultId' | 'notes' | 'signal' | 'settings'>): MaybePromise<string>
  }

  /** Requires the `ai` permission. Plugin ids starting `jnana.` are refused it.
   *  A refused registration is logged. In the sandbox its id can't be reused until the plugin
   *  reloads: a corrected part registered under it would still run the first functions.
   *  Text the user reads may not hold control characters or line breaks. A plugin name over 40
   *  characters, or "Jnana", is shown as the plugin id. */
  interface PluginAiApi {
    registerTool(tool: PluginAgentTool): void
    registerPermission(p: PluginAgentPermission): void
    registerOutput(output: PluginAgentOutput): void
    /** A number the user sets per agent: whole numbers, 0 to 10,000, `min <= default <= max`.
     *  `label` up to 40 characters, `unit` up to 20. Register it before the tools that list it. */
    registerLimit(l: { id: string; label: string; min: number; max: number; default: number; unit?: string }): void
    registerContext(c: PluginAgentContext): void
    /** Something that can start an agent. `label` (up to 40 characters) completes
     *  "Coach can start now: …"; `summary` is up to 120. Users turn it on for their own agents;
     *  an agent of yours may list it too. */
    registerTrigger(t: { id: string; label: string; summary: string }): void
    /** Say that one of your triggers happened. `text` is sent to the user's AI provider as
     *  reference data, cut at 16,000 characters. Ignored while an agent is using your plugin, also
     *  while a `collect` or tool call that ran out of time hasn't settled. Fired from `init` it may
     *  be too early for the user's agents to be loaded, and is then dropped. */
    fireTrigger(id: string, payload?: { text?: string }): void
    /** Your own settings on an agent, read back as `run.settings`. One section per plugin, 1 to 12
     *  fields; `title` up to 40 characters. The values are saved with the agent and **exported
     *  with it, so never ask for a key or password here**. */
    registerEditorSection(s: { title: string; fields: PluginSettingField[] }): void
    /** Register its other parts first. */
    registerAgent(agent: PluginAgentDefinition): void
  }

  interface PluginTemplateField {
    /** Starts with a letter; a-z, 0-9 and _ (40 at most). Written `{{key}}`. */
    key: string
    label: string
    type: 'text' | 'longtext' | 'number' | 'date' | 'choice' | 'note' | 'file' | 'table'
    required: boolean
    /** `choice` only. */
    options?: string[]
    /** Text, long text, number, date ('today' or YYYY-MM-DD), choice. */
    default?: string
    /** `table` only. */
    columns?: string[]
  }

  interface PluginTemplate {
    /** 1 to 64 letters, digits, `_ . : -`. */
    id: string
    name: string
    icon?: string
    description?: string
    fields: PluginTemplateField[]
    title: string
    /** Markdown with `{{key}}` placeholders. */
    body: string
    workspaceKinds?: ('research' | 'course' | 'writing' | 'kb' | 'personal')[]
  }

  interface PluginPlaceholder {
    /** Starts with a letter; a-z, 0-9 and _. A template field with the same name wins. */
    name: string
    /** 1 to 60 characters, shown in the template editor. */
    label: string
    /** Gets only the text after the colon and the time. 5 seconds, 5,000 characters. */
    run(text: string, info: { now: number }): string | Promise<string>
  }

  /** What your `init(ctx)` receives. */
  interface PluginContext {
    /** Your own id — the scope of your storage. */
    pluginId: string
    bus: PluginBus
    storage: PluginStorage
    /** Present only with the `notes` permission. */
    notes?: PluginNotesApi
    /** Present only with the `media` permission. */
    media?: PluginMediaApi
    /** Present only with the `network` permission. */
    net?: PluginNetApi
    /** Present only with the `motion` permission, main-thread runtime only. */
    motion?: PluginMotionApi
    /** Agents, their tools and permissions. Present only with the "ai" permission.
     *  Call it as `ctx.ai?.`: older versions of Jnana don't have it. */
    ai?: PluginAiApi
    /** Write-only logging (debug/info/warn/error), both runtimes. */
    log: PluginLogApi
    /** Main-thread runtime only — throws in a worker plugin. */
    registerNoteType(def: NoteTypeDefinition): void
    /** A note template offered beside the built-ins: data only, 20 at most. The same
     *  id again replaces it. Both runtimes. Call it as `ctx.registerTemplate?.()`:
     *  older versions of Jnana don't have it. */
    registerTemplate(template: PluginTemplate): void
    /** Fill `{{name}}` / `{{name:text}}` when a note is made (10 at most). Both
     *  runtimes. Call it as `ctx.registerPlaceholder?.()`. */
    registerPlaceholder(placeholder: PluginPlaceholder): void
    ui: PluginUiApi
  }

  /** What your entry module must `export default`. `id` must match your manifest. */
  interface Plugin {
    id: string
    name: string
    version: string
    init?: (ctx: PluginContext) => void | Promise<void>
    /** Called before your plugin is unloaded — your last chance to save. */
    destroy?: () => void
  }
}
