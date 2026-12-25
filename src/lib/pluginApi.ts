// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import type { PluginPlaceholder } from '../core/templates/placeholders'
import type { NoteTemplate } from '../core/templates/template'
import type { MaybePromise, PreviewSpec, Validated } from '../core/ai/agent/outputRegistry'
import type { ComponentType } from 'react'
import type { Note } from '../types'
import type { NoteMedia } from '../core/markdown/noteMedia'
import type { PluginBlock } from './pluginBlocks'
import type { PluginBackground, PluginTheme } from './pluginThemes'
import type { PluginBus } from './eventBus'
import type { NoteTypeDefinition } from './noteTypes'
import type { PluginWidget, PluginCommand } from './pluginContributions'
import type { MotionApi } from './motion/runtime'
import type { PluginAction } from './pluginActions'

export type { PluginAction, PluginActionSlot, PluginActionTarget } from './pluginActions'

/** One row in a plugin's settings pane. */
export interface PluginSettingField {
  /** Key in the plugin's stored settings object. */
  key: string
  label: string
  hint?: string
  type: 'toggle' | 'text' | 'select' | 'number'
  /** Starting value before the user changes anything. */
  default?: string | number | boolean
  /** Required for `select`. */
  options?: { value: string; label: string }[]
  /** For `number`: the slider's bounds. */
  min?: number
  max?: number
  step?: number
}

/**
 * A settings pane, rendered by Jnana in Settings → Plugins with the app's own
 * controls — so a plugin (including a worker plugin, which has no UI at all) can
 * be configured without inventing its own surface. Values are stored in the
 * plugin's own storage under `__settings`, so the plugin can read them there.
 */
export interface PluginSettingsDefinition {
  fields: PluginSettingField[]
  /** Called with the full settings object whenever the user changes something. */
  onChange?: (values: Record<string, unknown>) => void
}

/** UI a plugin can contribute beyond note types. */
export interface PluginUiApi {
  /** Add a widget panel to the plugin widget tray. Main-thread runtime only. */
  registerWidget: (widget: PluginWidget) => void
  /** Add an entry to the command palette. */
  registerCommand: (command: PluginCommand) => void
  /** Declare a settings pane. Works on both runtimes. */
  registerSettings: (definition: PluginSettingsDefinition) => void
  /**
   * Dock a panel in the app-global right rail — the surface with room to live in,
   * next to Note tools and Links. Main-thread runtime only (it renders React);
   * a worker plugin declares `registerBlockPanel` instead.
   */
  registerRailPanel: (panel: PluginRailPanel) => void
  /**
   * Dock a rail panel described as data. The host renders the blocks with its own
   * controls and calls `onAction` when a button block is pressed. Works on both
   * runtimes — it is how a sandboxed plugin reaches the best surface in the app.
   */
  registerBlockPanel: (panel: PluginBlockPanel) => void
  /**
   * Add a card to the Home dashboard, described as blocks. It lands below the
   * user's existing cards; they can move, resize, collapse or hide it like any
   * other. Registering the same id again replaces its contents — that is how a
   * card updates. At most 3 cards per plugin. Works on both runtimes.
   */
  registerDashboardCard: (card: PluginDashboardCard) => void
  /**
   * Claim a fenced code language, e.g. ```` ```weather ````. When a note renders a
   * fence in that language the host calls `render` with its body and displays the
   * blocks that come back, instead of the code. Works on both runtimes for the
   * same reason as `registerBlockPanel`: the plugin returns data, not DOM.
   */
  registerFence: (fence: PluginFence) => void
  /**
   * Put a button or menu item into Jnana's own UI: the note right-click menu
   * (`note.menu`), the editor pane header (`editor.toolbar`) or the sidebar
   * (`sidebar`). You describe it; Jnana draws it and calls `run` with the note
   * it was used on. At most 3 per slot. Works on both runtimes.
   */
  registerAction: (action: PluginAction) => void
  /**
   * Contribute a theme. It appears in Settings → Appearance next to the built-in
   * presets, and the user picks it like any other — a plugin never changes the
   * look of the app on its own. Tokens are **validated**: each one must parse as
   * a colour, length, duration or easing, and anything else is dropped, so a
   * theme can never smuggle in arbitrary CSS. Works on both runtimes.
   */
  registerTheme: (theme: PluginTheme) => void
  /**
   * Set an animated backdrop behind the app. The plugin supplies parameters and
   * the host draws it; pass `null` to clear. One background at a time — the last
   * plugin to set one wins, and it clears when that plugin unloads. Works on
   * both runtimes.
   */
  setBackground: (background: PluginBackground | null) => void
}

/** A right-rail panel that draws itself. Main-thread runtime only. */
export interface PluginRailPanel {
  id: string
  /** Panel header and icon tooltip. */
  title: string
  Component: ComponentType
}

/** A right-rail panel described as blocks, rendered by the host. */
export interface PluginBlockPanel {
  id: string
  title: string
  /** Blocks to show now. Registering the same id again replaces them, which is
   *  how a panel updates itself. */
  blocks: PluginBlock[]
  /** A `button` block was pressed. */
  onAction?: (actionId: string) => void
}

/** A Home dashboard card described as blocks, rendered by the host. */
export interface PluginDashboardCard {
  /** Unique within your plugin. Letters, digits, . : - _ (max 64). */
  id: string
  /** Card header. Trimmed to 40 characters. */
  title: string
  /** Blocks to show now. Registering the same id again replaces them. */
  blocks: PluginBlock[]
  /** A `button` block was pressed. */
  onAction?: (actionId: string) => void
}

/** A fenced-code language a plugin renders. */
export interface PluginFence {
  /** The info string it claims, e.g. `weather` for ```` ```weather ````. */
  lang: string
  /** Turn the fence body into blocks. Errors fall back to the plain code block. */
  render: (source: string) => PluginBlock[] | Promise<PluginBlock[]>
}

/**
 * Per-plugin, opaque-JSON key/value storage (backed by the Rust `plugin_kv`
 * table, v17). Scoped to the plugin's id — a plugin can't read another's keys.
 * Values are JSON-serialized for the caller.
 */
export interface PluginStorage {
  /** Read + JSON-parse a key, or `null` when absent. */
  get<T = unknown>(key: string): Promise<T | null>
  /** JSON-serialize + write a key. */
  set(key: string, value: unknown): Promise<void>
  /** Delete a key. */
  delete(key: string): Promise<void>
  /** All keys → raw JSON strings for this plugin. */
  list(): Promise<Record<string, string>>
}

/**
 * Scoped, permissioned access to notes for a plugin.
 *
 * **Everything here is scoped to the active vault** — a vault is how someone keeps
 * separate things separate, so a plugin granted `notes` sees the vault in use, not
 * the whole database. Notes in other vaults are invisible to `getAll`/`search`,
 * `getById` returns `undefined` for them, and `saveContent` refuses.
 */
export interface PluginNotesApi {
  /** Every note in the active vault (trashed notes excluded). */
  getAll(): Promise<Note[]>
  /** One note, or `undefined` if it doesn't exist or is in another vault. */
  getById(id: string): Promise<Note | undefined>
  /** Case-insensitive title/content substring match within the active vault. */
  search(query: string): Promise<Note[]>
  /** Create a note in the active vault and return it as saved. */
  create(title: string, content?: string): Promise<Note>
  /** Replace a note's `content` (preserving title/tags/placement) and persist. */
  saveContent(noteId: string, content: string): Promise<void>
}

/**
 * Permissioned access to the attachments a note embeds — images, PDFs, audio,
 * video. Gated by the `media` permission, which is *separate* from `notes`: an
 * attachment is often a scan, a recording or a photo, so a plugin that reads
 * prose does not get them thrown in.
 *
 * `list` is scoped to the active vault like `ctx.notes`. `read` is capped at
 * 25 MB per file (enforced in Rust, on the file's metadata), so a plugin cannot
 * drag a large video through IPC.
 */
export interface PluginMediaApi {
  /** Every distinct attachment a note embeds, in document order. */
  list(noteId: string): Promise<NoteMedia[]>
  /** An asset's bytes, by the filename `list` reported for `source: 'asset'`. */
  read(filename: string): Promise<Uint8Array>
  /** Store bytes as a new asset and return its filename; embed it with
   *  `![](jnana-asset://<filename>)`. */
  write(bytes: Uint8Array, extension: string): Promise<string>
}

/** One plugin HTTP response, as text. */
export interface PluginNetResponse {
  /** True for a 2xx status. */
  ok: boolean
  status: number
  /** The response body, decoded as UTF-8 text (parse JSON yourself). */
  body: string
}

/**
 * Host-mediated HTTP for a plugin that was granted `network`. Requests go out
 * through Rust and are refused unless the URL's host is one the plugin's manifest
 * declared and the user approved — the permission alone reaches nothing. https
 * only; 30s timeout; 5 MB response ceiling; cookies are never attached.
 */
export interface PluginNetApi {
  request(
    url: string,
    init?: { method?: string; headers?: Record<string, string>; body?: string },
  ): Promise<PluginNetResponse>
}

/**
 * Write-only plugin logging. Lines land in the app log tagged with the plugin's id
 * (Settings → Developer → Developer Log, and the Plugin Console); `warn`/`error`
 * also reach the rotating log file. `data` is structured context — it is redacted
 * (secrets, note bodies) and clipped. Counted against the plugin's call budget, so
 * don't log in a hot loop. Plugins can't read or clear the log.
 */
export interface PluginLogApi {
  debug(message: string, data?: unknown): void
  info(message: string, data?: unknown): void
  warn(message: string, data?: unknown): void
  error(message: string, data?: unknown): void
}

/** What a plugin tool is handed for one call from an agent run. */
export interface PluginAgentRun {
  vaultId: string
  /** Pages the agent read this run; one entry per known address of a page. Absent when the run has no web tools. */
  pages?: { n: number; url: string }[]
  /** Notes in the run's vault. Only with the `notes` permission. */
  notes?: Pick<PluginNotesApi, 'getAll' | 'getById' | 'search'>
  /** Aborted when the user stops the run, the call times out or the plugin is turned off. */
  signal: AbortSignal
  /** This plugin's section of the agent's settings, defaults filled in (a select without one: its first option). */
  settings: Record<string, string | number | boolean>
  /** Limits this tool lists, counted over the whole run. `take` counts one use; false once it is spent. */
  budget: {
    get(limitId: string): Promise<{ used: number; max: number }>
    take(limitId: string): Promise<boolean>
  }
  /** Leave something in the review folder. */
  emit(outputId: string, draft: PluginAgentDraft): Promise<{ title: string }>
}

/** Something an agent can read before it starts. */
export interface PluginAgentContext {
  id: string
  label: string
  summary: string
  /** '' = nothing to add. Has 10 seconds; only the first 16,000 characters are used. Until its promise settles,
   *  also after those 10 seconds, the plugin counts as in use by an agent: its direct writes and
   *  `fireTrigger` are refused. */
  collect(run: Pick<PluginAgentRun, 'vaultId' | 'notes' | 'signal' | 'settings'>): Promise<string> | string
}

export interface PluginAgentDraft {
  title: string
  content?: string
  tags?: string[]
  payload?: unknown
}

export interface PluginAgentTool {
  id: string
  label: string
  summary: string
  description: string
  parameters: Record<string, unknown>
  /** This plugin's own permissions. `targetArg`: the argument naming what the call acts on;
   *  required for a permission with a `targetLabel`. */
  permissions?: { id: string; targetArg?: string }[]
  /** this plugin's local limit ids; the user sets them on agents that use the tool */
  limits?: string[]
  /** Built-in plugins only: the exact model-facing name. */
  name?: string
  run(args: Record<string, unknown>, run: PluginAgentRun): Promise<string> | string
}

export interface PluginAgentPermission {
  id: string
  label: string
  /** Completes "wants to …". `{target}` is replaced by the target. */
  action: string
  /** What a target is, e.g. 'city'. Present = the user can allow single targets. */
  targetLabel?: string
}

export interface PluginAgentOutput {
  id: string
  label: string
  summary: string
  /** lucide name from the agent icon set; unknown names fall back */
  icon?: string
  /** local id of this plugin's tool that makes it */
  tool: string
  /** a note of this kind (null = plain note), or an item only this plugin understands */
  storage: { note: string | null } | 'item'
  validate?(payload: unknown): MaybePromise<Validated>
  preview?(value: unknown): MaybePromise<PreviewSpec>
  /** items only, required: what approving does */
  approve?(value: unknown): MaybePromise<void>
}

export interface PluginAgentDefinition {
  id: string
  name: string
  icon?: string
  description: string
  instructions: string
  /** this plugin's local tool ids, or Jnana tool names such as 'search_notes' */
  tools: string[]
  /** this plugin's local output ids, or 'jnana.note' etc. */
  outputs?: string[]
  /** also takes this plugin's local limit ids */
  limits?: { maxSteps?: number; maxNotes?: number; maxSearches?: number; maxReads?: number; [limitId: string]: number | undefined }
  /** this plugin's local context ids, or 'jnana.openNote' etc. */
  context?: string[]
  /** this plugin's local trigger ids, or 'jnana.quizFinished' etc. It still asks before it starts. */
  triggers?: string[]
}

/** Add parts to Jnana's agents. A refused part is logged, never thrown. */
export interface PluginAiApi {
  registerTool(tool: PluginAgentTool): void
  registerPermission(p: PluginAgentPermission): void
  registerOutput(output: PluginAgentOutput): void
  /** A number the user sets per agent. Register it before the tools that list it. */
  registerLimit(l: { id: string; label: string; min: number; max: number; default: number; unit?: string }): void
  registerContext(c: PluginAgentContext): void
  /** Something that can start an agent. The label completes "Coach can start now: …". */
  registerTrigger(t: { id: string; label: string; summary: string }): void
  /** Say that one of this plugin's triggers happened. Ignored while an agent is using this plugin, also while a
   *  `collect` or tool call that ran out of time hasn't settled. Fired from `init` it may be too early for the
   *  user's agents to be loaded, and is then dropped. */
  fireTrigger(id: string, payload?: { text?: string }): void
  /** This plugin's settings on an agent, read back as `run.settings`. One section per plugin. */
  registerEditorSection(s: { title: string; fields: PluginSettingField[] }): void
  /** Register its other parts first. */
  registerAgent(agent: PluginAgentDefinition): void
}

/**
 * The sandboxed context handed to an inline plugin's `init(ctx)`. Everything a
 * first-party plugin needs without reaching into `core/` directly: the event bus,
 * scoped storage, a scoped notes API, and note-type registration.
 */
/** A note template from a plugin. `id` is 1 to 64 letters, digits, `_ . : -`. */
export type PluginTemplate = Pick<NoteTemplate, 'name' | 'fields' | 'title' | 'body'> &
  Partial<Pick<NoteTemplate, 'icon' | 'description' | 'workspaceKinds'>> & { id: string }

export interface PluginContext {
  /** The plugin's own id (its storage/query scope). */
  pluginId: string
  /** Sandboxed event bus (can't emit core note/link/annotation events). */
  bus: PluginBus
  /** Per-plugin persistent storage. */
  storage: PluginStorage
  /** Scoped notes read + content-write API. Present only when the `notes`
   *  permission was granted (always present for trusted first-party plugins). */
  notes?: PluginNotesApi
  /** Host-mediated HTTP. Present only when the `network` permission was granted;
   *  each request is additionally checked against the manifest's declared hosts. */
  net?: PluginNetApi
  /** Note attachments. Present only when the `media` permission was granted. */
  media?: PluginMediaApi
  /** Animate anything in the app: anchors, overlays, clones, DOM/idle/interval
   *  triggers. Present only with the `motion` permission (always for trusted
   *  first-party plugins); never in the worker runtime — it has no DOM. Everything
   *  made through it is torn down when the plugin unloads. */
  motion?: MotionApi
  /** Agents, their tools and permissions. Present only with the `ai` permission (always
   *  for trusted first-party plugins). */
  ai?: PluginAiApi
  /** Write-only logging (always present; no permission needed). */
  log: PluginLogApi
  /** Register a custom note type (custom view + editor over a note). */
  registerNoteType: (def: NoteTypeDefinition) => void
  /** Offer a note template beside the built-ins: data only, 20 at most. The same
   *  id again replaces it, and it goes when the plugin is unloaded. Both runtimes. */
  registerTemplate: (template: PluginTemplate) => void
  /** Fill `{{name}}` / `{{name:text}}` when a note is made. `run` gets only that text
   *  and the time, has 5 seconds, and its result is text, never template syntax.
   *  10 per plugin. Both runtimes. */
  registerPlaceholder: (placeholder: PluginPlaceholder) => void
  /** Contribute UI (widgets, commands). */
  ui: PluginUiApi
}

/** Options passed when registering a (non-trusted) loaded plugin. */
export interface PluginRegisterOptions {
  /** Permissions the user granted at install time; gates the context's `notes`. */
  grantedPermissions?: string[]
}
