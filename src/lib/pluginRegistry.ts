// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { Plug } from 'lucide-react'
import type { Plugin } from '../types'
import type {
  PluginAgentContext, PluginAgentDefinition, PluginAgentOutput, PluginAgentPermission, PluginAgentRun, PluginAgentTool, PluginAiApi,
  PluginRegisterOptions, PluginLogApi,
} from './pluginApi'
import { eventBus, PluginBus } from './eventBus'
import { registerNoteType, unregisterNoteType } from './noteTypes'
import {
  registerWidget,
  unregisterWidget,
  registerCommand,
  unregisterCommand,
  registerSettings,
  unregisterSettings,
  registerBlockPanel,
  unregisterBlockPanel,
  registerFence,
  unregisterFence,
  registerDashboardCard,
  unregisterDashboardCards,
  MAX_DASHBOARD_CARDS,
} from './pluginContributions'
import { registerRailPanel, unregisterRailPanel } from './rightRailPanels'
import {
  clearPluginAppearance,
  getPluginBackground,
  registerPluginTheme,
  setPluginBackground,
  setPluginBackgroundSrc,
} from './pluginThemes'
import { readPluginFile } from '../core/plugins/loader'
import { sanitizeBlocks } from './pluginBlocks'
import { setPluginEnabledState } from './pluginEnabled'
import { clearPluginActivity } from './pluginActivity'
import { chargePluginCall, guard, resetPluginBudget } from '../core/plugins/guard'
import { registerPlaceholder, unregisterPlaceholders, type PluginPlaceholder } from '../core/templates/placeholders'
import { registerPluginTemplate, unregisterPluginTemplates } from '../core/templates/templateStore'
import { toast } from './toast'
import { pluginLog, pluginWrite } from './pluginLog'
import { logEvent, isLogLevelEnabled } from './logger'
import { makePluginStorage } from '../core/plugins/storage'
import { makePluginNotesApi } from '../core/plugins/notesApi'
import { makePluginNet } from '../core/plugins/net'
import { makePluginMediaApi } from '../core/plugins/mediaApi'
import { makePluginAgentParts, type AgentPartsHost } from '../core/plugins/agentParts'
import { createMotionApi, disposeMotion } from './motion/runtime'
import {
  findPluginAction,
  registerPluginAction,
  reportActionFailure,
  unregisterPluginActions,
  type PluginActionSlot,
} from './pluginActions'
import {
  DESTROY_GRACE_MS,
  HEARTBEAT_MS,
  HEARTBEAT_MISSES,
  RENDER_TIMEOUT_MS,
  type HostToWorker,
  type WorkerLike,
  type WorkerToHost,
} from './pluginWorkerProtocol'

/** What the host needs to know about a worker plugin it is adopting. */
export interface WorkerPluginMeta {
  id: string
  name: string
  version: string
  /** Permissions granted at install; gates which RPC namespaces are answered. */
  granted: string[]
}

/**
 * Apply a plugin's backdrop, reading the image out of its own folder when it
 * shipped one. The read is async and the answer may arrive late, so
 * `setPluginBackgroundSrc` re-checks that this is still the background in force.
 */
function applyPluginBackground(pluginId: string, input: unknown): void {
  if (!setPluginBackground(pluginId, input ?? null)) {
    pluginLog('warn', 'Background refused — unknown kind, bad colours or an unusable image path', pluginId)
    return
  }
  const bg = getPluginBackground()
  if (bg?.pluginId !== pluginId || bg.kind !== 'image' || !bg.file) return
  const file = bg.file
  void readPluginFile(pluginId, file)
    .then((src) => setPluginBackgroundSrc(pluginId, file, src))
    .catch((err: unknown) => {
      pluginLog('warn', `Backdrop image "${file}" could not be read: ${err instanceof Error ? err.message : String(err)}`, pluginId)
      // Left with no `src`, so the layer renders nothing rather than a broken
      // image — the rest of the plugin is unaffected.
    })
}

// Core app events that worker plugins are not allowed to emit
const WORKER_BLOCKED_EVENTS = new Set([
  'note:saved', 'note:opened', 'note:deleted',
  'link:created', 'link:removed',
  'annotation:created', 'annotation:updated', 'annotation:deleted',
  // Only `guard` says this: from a worker it would switch off any plugin it names.
  'plugin:runaway',
])


/** `ctx.log` for a main-thread plugin: write-only, charged to its call budget. */
function cardRefused(pluginId: string, id: unknown): void {
  pluginLog('warn', `Dashboard card refused: "${String(id)}" (bad id, or more than ${MAX_DASHBOARD_CARDS} cards)`, pluginId)
}

function makeCtxLog(pluginId: string): PluginLogApi {
  const write = (level: 'debug' | 'info' | 'warn' | 'error') => (message: string, data?: unknown) => {
    if (!chargePluginCall(pluginId)) return
    pluginWrite(pluginId, level, message, data)
  }
  return { debug: write('debug'), info: write('info'), warn: write('warn'), error: write('error') }
}

/** `ctx.ai` for either runtime, or undefined when the plugin may not have it: plugins
 *  add to the agents only with `ai`, and `jnana.` ids are Jnana's own. */
function makeAgentParts(host: AgentPartsHost, granted: Set<string>) {
  if (host.trusted) return makePluginAgentParts(host)
  if (!granted.has('ai')) return undefined
  if (host.pluginId === 'jnana' || host.pluginId.startsWith('jnana.')) {
    pluginLog('warn', 'ctx.ai refused: ids starting with "jnana." are reserved', host.pluginId)
    return undefined
  }
  return makePluginAgentParts(host)
}

type AiCall = Extract<HostToWorker, { k: 'aiCall' }>
/** What agentParts hands a function: a context's run has no `emit`, `budget` or `pages`. */
type AiRun = Parameters<PluginAgentContext['collect']>[0] & Partial<PluginAgentRun>

/** A worker's own words for what went wrong, safe to show and pass on. */
const workerError = (error: unknown): Error =>
  new Error(typeof error === 'string' && error ? error.slice(0, 1000) : 'unknown error')

function addPlaceholder(pluginId: string, p: PluginPlaceholder): void {
  const refused = registerPlaceholder(pluginId, p)
  if (refused) pluginLog('warn', `Placeholder refused: ${refused}`, pluginId)
}

function addTemplate(pluginId: string, template: unknown): void {
  const refused = registerPluginTemplate(pluginId, template)
  if (refused) pluginLog('warn', `Template refused: ${refused}`, pluginId)
}

class PluginRegistry {
  private plugins = new Map<string, Plugin>()
  private buses = new Map<string, PluginBus>()
  private workers = new Map<string, WorkerLike>()
  // Per-worker shutdown (destroy handshake → terminate → release Blob URLs).
  private workerStops = new Map<string, () => void>()
  // Heartbeat timers, so a wedged worker can be noticed and stopped.
  private workerBeats = new Map<string, ReturnType<typeof setInterval>>()
  // tracks per-worker which events have been forwarded so we can clean up
  private workerForwardCleanups = new Map<string, Array<() => void>>()
  // note types each inline plugin registered, so unregister can tear them down
  private pluginNoteTypes = new Map<string, string[]>()
  // takes back what each plugin added through ctx.ai
  private pluginAgentParts = new Map<string, () => void>()
  // widget / command / panel / fence ids each plugin contributed, for teardown
  private pluginContribs = new Map<
    string,
    { widgets: string[]; commands: string[]; railPanels: string[]; blockPanels: string[]; fences: string[] }
  >()

  /** Register a plugin. Omit `opts` for trusted first-party plugins (full context);
   *  loaded third-party plugins pass `opts.grantedPermissions` so their context is
   *  capability-gated. */
  register(plugin: Plugin, opts?: PluginRegisterOptions): void {
    if (this.plugins.has(plugin.id)) {
      pluginLog('warn', 'Already registered — second registration ignored', plugin.id)
      return
    }

    this._registerInlinePlugin(plugin, opts)

    this.plugins.set(plugin.id, plugin)
    eventBus.emit('plugin:registered', { id: plugin.id })
    pluginLog('info', `Loaded v${plugin.version}`, plugin.id)
  }

  /** Which plugin contributed a note type — so a crashed note-type view can offer
   *  to disable the plugin responsible, rather than just naming the type. */
  pluginIdForNoteType(kind: string): string | undefined {
    for (const [id, kinds] of this.pluginNoteTypes) {
      if (kinds.includes(kind)) return id
    }
    return undefined
  }

  /** Which plugin contributed a widget. */
  pluginIdForWidget(widgetId: string): string | undefined {
    for (const [id, contribs] of this.pluginContribs) {
      if (contribs.widgets.includes(widgetId)) return id
    }
    return undefined
  }

  /** Ids of the command-palette entries a plugin contributed — the Shortcuts list
   *  in Settings → Plugins binds keys to these. */
  commandIdsOf(id: string): string[] {
    return this.pluginContribs.get(id)?.commands ?? []
  }

  /** Ids of the note types a (registered) plugin contributed — drives the manager's
   *  "Provides" line. Empty for a plugin that's unregistered or contributes none. */
  noteTypeIdsOf(id: string): string[] {
    return this.pluginNoteTypes.get(id) ?? []
  }

  isRegistered(id: string): boolean {
    return this.plugins.has(id)
  }

  unregister(id: string): void {
    const plugin = this.plugins.get(id)
    if (!plugin) return

    // Agent parts first: calls in flight are answered, so `destroy()` can still write.
    this.pluginAgentParts.get(id)?.()
    this.pluginAgentParts.delete(id)

    // Clean up inline plugin
    const bus = this.buses.get(id)
    if (bus) {
      try {
        plugin.destroy?.()
      } catch (err) {
        pluginLog('error', `destroy() failed: ${err instanceof Error ? err.message : String(err)}`, id)
      }
      bus.dispose()
      this.buses.delete(id)
    }
    // Remove any note types this plugin registered.
    const kinds = this.pluginNoteTypes.get(id)
    if (kinds) {
      kinds.forEach(unregisterNoteType)
      this.pluginNoteTypes.delete(id)
    }
    // Remove any widgets / commands / settings it contributed.
    const contribs = this.pluginContribs.get(id)
    if (contribs) {
      contribs.widgets.forEach(unregisterWidget)
      contribs.commands.forEach(unregisterCommand)
      contribs.railPanels.forEach(unregisterRailPanel)
      contribs.blockPanels.forEach(unregisterBlockPanel)
      contribs.fences.forEach(unregisterFence)
      this.pluginContribs.delete(id)
    }
    unregisterSettings(id)
    unregisterDashboardCards(id)
    unregisterPluginTemplates(id)
    unregisterPlaceholders(id)
    unregisterPluginActions(id)
    clearPluginAppearance(id)
    disposeMotion(id)
    resetPluginBudget(id)
    clearPluginActivity(id)
    pluginLog('info', 'Unloaded', id)

    // Clean up worker plugin — give it a moment to run destroy() (its state lives
    // in the worker, so terminating first would drop any final save), then kill it
    // whether or not it answered.
    const worker = this.workers.get(id)
    if (worker) {
      const cleanups = this.workerForwardCleanups.get(id) ?? []
      cleanups.forEach((fn) => fn())
      this.workerForwardCleanups.delete(id)
      this.workers.delete(id)
      const beat = this.workerBeats.get(id)
      if (beat) {
        clearInterval(beat)
        this.workerBeats.delete(id)
      }
      const stop = this.workerStops.get(id)
      this.workerStops.delete(id)
      stop?.()
    }

    this.plugins.delete(id)
  }

  /**
   * Adopt a plugin running in a Web Worker. Unlike the inline path this *is* a
   * boundary: the worker has no DOM and no IPC, so every capability it gets is
   * one the host answers here — and an RPC for a namespace it wasn't granted is
   * refused rather than merely undefined on its context object.
   *
   * `onDispose` releases whatever the spawner holds (Blob URLs), and is run after
   * the worker is gone.
   */
  registerWorker(meta: WorkerPluginMeta, worker: WorkerLike, onDispose?: () => void): void {
    if (this.plugins.has(meta.id)) {
      console.warn(`Plugin "${meta.id}" is already registered`)
      return
    }
    const granted = new Set(meta.granted)
    const storage = makePluginStorage(meta.id)
    const notes = granted.has('notes') ? makePluginNotesApi(meta.id) : null
    const net = granted.has('network') ? makePluginNet(meta.id) : null
    const media = granted.has('media') ? makePluginMediaApi(meta.id) : null
    // Never trusted, and a worker can't register note types.
    const agentParts = makeAgentParts(
      {
        pluginId: meta.id, name: meta.name, trusted: false, sandboxed: true,
        canReadNotes: granted.has('notes'), ownsNoteKind: () => false,
      },
      granted,
    )
    if (!agentParts) granted.delete('ai') // so the worker isn't handed a ctx.ai that does nothing
    // Agent calls the worker hasn't answered. `run` is there only while it may be used.
    const aiCalls = new Map<number, { run?: AiRun; settle(result: { value: unknown } | { error: Error }): void }>()
    let aiSeq = 0
    const cleanups: Array<() => void> = []
    const commandIds: string[] = []
    const panelIds: string[] = []
    const fenceLangs: string[] = []
    // Fence renders the host is waiting on, by request id.
    const renders = new Map<number, (blocks: unknown) => void>()
    let renderSeq = 0
    // Placeholder calls the worker hasn't answered. The resolver has the time limit.
    const placeholderRuns = new Map<number, { resolve: (text: string) => void; reject: (e: Error) => void }>()
    let placeholderSeq = 0
    cleanups.push(() => {
      for (const run of placeholderRuns.values()) run.reject(new Error('The plugin was unloaded.'))
      placeholderRuns.clear()
    })
    const subscribed = new Set<string>()
    let unanswered = 0
    let beats = 0

    const answer = async (id: number, run: () => Promise<unknown>) => {
      try {
        worker.postMessage({ k: 'rpcResult', id, ok: true, value: (await run()) ?? null })
      } catch (err) {
        worker.postMessage({
          k: 'rpcResult',
          id,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }

    // A refused capability is a security-relevant event: always on the record.
    const deny = (why: string): Promise<never> => {
      pluginLog('warn', `Permission denied: ${why}`, meta.id)
      return Promise.reject(new Error(why))
    }

    /** Run one of the worker's agent functions. `ended` fires when the host gives up on it. */
    const callWorker = (fn: AiCall['fn'], partId: string, arg: unknown, ended: AbortSignal, run?: AiRun) =>
      new Promise<unknown>((resolve, reject) => {
        const id = ++aiSeq
        worker.postMessage({
          k: 'aiCall', id, fn, partId, arg,
          run: run && {
            vaultId: run.vaultId, pages: run.pages, notes: !!run.notes,
            settings: Object.keys(run.settings).length ? run.settings : undefined,
          },
        })
        const settle = (result: { value: unknown } | { error: Error }) => {
          aiCalls.delete(id)
          if ('error' in result) reject(result.error)
          else resolve(result.value)
        }
        aiCalls.set(id, { run, settle })
        ended.addEventListener('abort', () => {
          worker.postMessage({ k: 'aiAbort', id })
          // The caller already has its answer. A part's code may still be running, and its
          // direct writes are refused until this settles, so that waits for the worker's reply
          // (or for the plugin to be turned off). Its run is over now either way.
          if (run) aiCalls.set(id, { settle })
          else settle({ error: new Error('ended') })
        })
      })

    /** There is no `ctx.ai` to charge a message that needs it, so that happens here. */
    const denyAi = () => {
      if (chargePluginCall(meta.id)) pluginLog('warn', `Permission denied: "${meta.name}" can't add to the agents.`, meta.id)
    }

    /** Turn a worker's description of an agent part into the object an inline plugin would
     *  pass, and register it. agentParts does every check, and charges the call. */
    const registerAiPart = (m: { part?: unknown; def?: unknown; has?: unknown }) => {
      const api = agentParts?.api
      const def = { ...(m.def as object) } as Record<string, unknown>
      const partId = def.id as string
      if (api && m.part === 'tool') {
        const run: PluginAgentTool['run'] = (args, r) => callWorker('run', partId, args, r.signal, r) as Promise<string>
        api.registerTool({ ...def, run } as PluginAgentTool)
      } else if (api && m.part === 'output') {
        const has = Array.isArray(m.has) ? m.has : []
        const fn = (name: 'validate' | 'preview' | 'approve') =>
          has.includes(name) ? (value: unknown, ended: AbortSignal) => callWorker(name, partId, value, ended) : undefined
        api.registerOutput({
          ...def, validate: fn('validate'), preview: fn('preview'), approve: fn('approve'),
        } as unknown as PluginAgentOutput)
      } else if (api && m.part === 'permission') {
        api.registerPermission(def as unknown as PluginAgentPermission)
      } else if (api && m.part === 'agent') {
        api.registerAgent(def as unknown as PluginAgentDefinition)
      } else if (api && m.part === 'limit') {
        api.registerLimit(def as Parameters<PluginAiApi['registerLimit']>[0])
      } else if (api && m.part === 'context') {
        const collect = Array.isArray(m.has) && m.has.includes('collect')
          ? (r: AiRun) => callWorker('collect', partId, undefined, r.signal, r)
          : undefined
        api.registerContext({ ...def, collect } as unknown as PluginAgentContext)
      } else if (api && m.part === 'trigger') {
        api.registerTrigger(def as Parameters<PluginAiApi['registerTrigger']>[0])
      } else if (api && m.part === 'section') {
        api.registerEditorSection(def as Parameters<PluginAiApi['registerEditorSection']>[0])
      } else if (!api) {
        denyAi()
      } else if (chargePluginCall(meta.id)) {
        pluginLog('warn', 'Refused an agent part of an unknown kind', meta.id)
      }
    }

    /** What a tool or a context may do during its own call; `run` itself charges and checks each one. */
    const callAiRun = (fn: string, [callId, ...args]: unknown[]): Promise<unknown> => {
      const refuse = (why: string) => guard(meta.id, 'reads', () => Promise.reject(new Error(why)))
      const run = aiCalls.get(callId as number)?.run
      if (!run) return refuse('This tool call has already ended.')
      if (fn === 'emit' || fn === 'budget.get' || fn === 'budget.take') {
        if (!run.emit || !run.budget) return refuse("Reading context can't do that.")
        if (fn === 'emit') return run.emit(args[0] as string, args[1] as Parameters<PluginAgentRun['emit']>[1])
        return fn === 'budget.get' ? run.budget.get(args[0] as string) : run.budget.take(args[0] as string)
      }
      if (fn !== 'getAll' && fn !== 'getById' && fn !== 'search') return refuse('Unknown plugin API on run.')
      if (!run.notes) return guard(meta.id, 'reads', () => deny(`"${meta.name}" was not granted the notes permission.`))
      return fn === 'getAll' ? run.notes.getAll() : run.notes[fn](args[0] as string)
    }

    const call = (ns: string, fn: string, args: unknown[]): Promise<unknown> => {
      if (isLogLevelEnabled('trace')) logEvent('trace', 'plugin', `RPC ${ns}.${fn}`, { pluginId: meta.id, event: 'rpc' })
      if (ns === 'storage') {
        if (fn === 'get') return storage.get(args[0] as string)
        if (fn === 'set') return storage.set(args[0] as string, args[1])
        if (fn === 'delete') return storage.delete(args[0] as string)
        if (fn === 'list') return storage.list()
      }
      if (ns === 'notes') {
        if (!notes) {
          return deny(`"${meta.name}" was not granted the notes permission.`)
        }
        if (fn === 'getAll') return notes.getAll()
        if (fn === 'getById') return notes.getById(args[0] as string)
        if (fn === 'search') return notes.search(args[0] as string)
        if (fn === 'create') return notes.create(args[0] as string, args[1] as string | undefined)
        if (fn === 'saveContent') return notes.saveContent(args[0] as string, args[1] as string)
      }
      if (ns === 'media') {
        if (!media) {
          return deny(`"${meta.name}" was not granted access to attachments.`)
        }
        if (fn === 'list') return media.list(args[0] as string)
        if (fn === 'read') return media.read(args[0] as string)
        if (fn === 'write') return media.write(args[0] as Uint8Array, args[1] as string)
      }
      if (ns === 'net') {
        if (!net) {
          return deny(`"${meta.name}" was not granted the network permission.`)
        }
        if (fn === 'request') {
          return net.request(args[0] as string, args[1] as Parameters<typeof net.request>[1])
        }
      }
      if (ns === 'aiRun') return callAiRun(fn, args)
      pluginLog('warn', `Invalid API call: "${ns}.${fn}" does not exist`, meta.id)
      return Promise.reject(new Error(`Unknown plugin API "${ns}.${fn}".`))
    }

    const receive = (m: WorkerToHost) => {
      // Everything a worker can say that costs the host something is charged to
      // its budget. `rpc` is excluded because `guard` charges it on the way
      // through, `aiPart` and `aiFire` because `ctx.ai` does, and the bookkeeping answers
      // (`pong`, `bye`, `renderResult`, `aiResult`) are replies to messages the host
      // itself sent — rate-limiting those would punish a plugin for answering.
      const FREE: WorkerToHost['k'][] = ['rpc', 'aiPart', 'aiFire', 'pong', 'bye', 'renderResult', 'placeholderResult', 'aiResult', 'ready', 'fatal']
      if (!FREE.includes(m.k) && !chargePluginCall(meta.id)) return
      switch (m.k) {
        case 'subscribe': {
          // One forward per event, however often the plugin subscribes — its own
          // handler list lives worker-side.
          if (subscribed.has(m.event)) return
          subscribed.add(m.event)
          const forward = (payload: unknown) => worker.postMessage({ k: 'event', event: m.event, payload })
          eventBus.on(m.event, forward)
          cleanups.push(() => eventBus.off(m.event, forward))
          return
        }
        case 'emit':
          if (WORKER_BLOCKED_EVENTS.has(m.event)) {
            console.warn(`[PluginRegistry] Worker plugin "${meta.id}" blocked from emitting "${m.event}"`)
            pluginLog('warn', `Blocked from emitting core event "${m.event}"`, meta.id)
            return
          }
          eventBus.emit(m.event, m.payload)
          return
        case 'rpc':
          void answer(m.id, () => call(m.ns, m.fn, m.args))
          return
        case 'settings': {
          // A worker has no UI, so its pane is declared as data and rendered by the
          // host; changes travel back over the same channel.
          registerSettings(meta.id, {
            fields: m.fields,
            onChange: (values) => worker.postMessage({ k: 'settingsChanged', values }),
          })
          return
        }
        case 'command': {
          registerCommand({
            id: m.id,
            label: m.label,
            icon: m.icon,
            hint: m.hint,
            hotkey: m.hotkey,
            run: () => worker.postMessage({ k: 'run', commandId: m.id }),
          })
          commandIds.push(m.id)
          return
        }
        case 'panel': {
          // A worker can't render, so its panel is blocks; pressing a button in it
          // comes back here and goes out as an `action`.
          registerBlockPanel(meta.id, {
            id: m.id,
            title: m.title,
            blocks: sanitizeBlocks(m.blocks),
            onAction: (actionId) => worker.postMessage({ k: 'action', panelId: m.id, actionId }),
          })
          if (!panelIds.includes(m.id)) panelIds.push(m.id)
          return
        }
        case 'card': {
          const ok = registerDashboardCard(meta.id, {
            id: m.id,
            title: m.title,
            blocks: sanitizeBlocks(m.blocks),
            onAction: (actionId) => worker.postMessage({ k: 'cardAction', cardId: m.id, actionId }),
          })
          if (!ok) cardRefused(meta.id, m.id)
          return
        }
        case 'template':
          addTemplate(meta.id, m.template)
          return
        case 'placeholder':
          addPlaceholder(meta.id, {
            name: m.name,
            label: m.label,
            run: (text, { now }) =>
              new Promise<string>((resolve, reject) => {
                const id = ++placeholderSeq
                placeholderRuns.set(id, { resolve, reject })
                worker.postMessage({ k: 'runPlaceholder', id, name: m.name, text, now })
              }),
          })
          return
        case 'placeholderResult': {
          const run = placeholderRuns.get(m.id)
          if (!run) return
          placeholderRuns.delete(m.id)
          // The resolver checks that the text is a string.
          if (m.ok) run.resolve(m.text as string)
          else run.reject(new Error(String(m.error)))
          return
        }
        case 'actionFailed': {
          // Only for an action this worker registered, so it can't toast at will.
          const failed = findPluginAction(meta.id, m.actionId)
          if (failed) reportActionFailure(failed, String(m.message))
          return
        }
        case 'uiAction': {
          // Declared as data, drawn by the host; the click goes back as a message.
          registerPluginAction(meta.id, meta.name, {
            id: m.id,
            slot: m.slot as PluginActionSlot,
            label: m.label,
            icon: m.icon,
            run: (target) => worker.postMessage({ k: 'runAction', actionId: m.id, target }),
          })
          return
        }
        case 'fence': {
          // Each fence the user is looking at becomes one `render` round-trip. It
          // is time-boxed: a worker that never answers leaves the plain code block
          // on screen rather than an empty space that never fills.
          const claimed = registerFence(meta.id, {
            lang: m.lang,
            render: (source) =>
              new Promise((resolve, reject) => {
                const id = ++renderSeq
                const timer = setTimeout(() => {
                  renders.delete(id)
                  reject(new Error(`"${meta.name}" took too long to render this block.`))
                }, RENDER_TIMEOUT_MS)
                renders.set(id, (blocks) => {
                  clearTimeout(timer)
                  resolve(sanitizeBlocks(blocks))
                })
                worker.postMessage({ k: 'render', id, lang: m.lang, source })
              }),
          })
          if (!claimed) {
            pluginLog('warn', `Another plugin already renders \`\`\`${m.lang}`, meta.id)
            return
          }
          if (!fenceLangs.includes(m.lang)) fenceLangs.push(m.lang)
          return
        }
        case 'theme': {
          if (!registerPluginTheme(meta.id, m.theme)) {
            pluginLog('warn', 'Theme refused — every token was missing or unparseable', meta.id)
          }
          return
        }
        case 'background': {
          applyPluginBackground(meta.id, m.background ?? null)
          return
        }
        case 'renderResult': {
          const resolve = renders.get(m.id)
          if (!resolve) return
          renders.delete(m.id)
          // A failed render resolves to nothing, which the fence host reads as
          // "fall back to the code block" — same outcome as a timeout.
          resolve(m.ok ? m.blocks : [])
          return
        }
        case 'aiPart':
          registerAiPart(m)
          return
        case 'aiFire':
          if (agentParts) agentParts.api.fireTrigger(m.id, { text: m.text })
          else denyAi()
          return
        case 'aiResult':
          // Unasked for, or already answered: nothing is waiting under that id.
          aiCalls.get(m.id)?.settle(m.ok === true ? { value: m.value } : { error: workerError(m.error) })
          return
        case 'log':
          pluginWrite(meta.id, m.level, m.message, m.data)
          return
        case 'ready':
          pluginLog('info', `Loaded v${meta.version} (worker)`, meta.id)
          return
        case 'fatal':
          pluginLog('error', `Failed to load: ${m.message}`, meta.id)
          this.unregister(meta.id)
          return
        case 'pong':
          unanswered = 0
          return
        case 'bye':
          return
      }
    }

    // Whatever the worker posts, however malformed, must not throw into the app.
    worker.onmessage = (event: { data: WorkerToHost }) => {
      try {
        receive(event.data ?? ({} as WorkerToHost))
      } catch (err) {
        if (chargePluginCall(meta.id)) {
          pluginLog('warn', `Malformed message ignored: ${err instanceof Error ? err.message : 'unknown'}`, meta.id)
        }
      }
    }

    worker.onerror = (err: { message?: string }) => {
      console.error(`[PluginRegistry] Worker plugin "${meta.id}" threw an error:`, err)
      pluginLog('error', `Worker error: ${err.message ?? 'unknown'}`, meta.id)
    }

    this.plugins.set(meta.id, { id: meta.id, name: meta.name, version: meta.version })
    this.workers.set(meta.id, worker)
    this.workerForwardCleanups.set(meta.id, cleanups)
    if (agentParts) {
      this.pluginAgentParts.set(meta.id, () => {
        agentParts.dispose() // answers and aborts every call in flight
        aiCalls.clear()
      })
    }
    this.pluginContribs.set(meta.id, {
      widgets: [],
      commands: commandIds,
      railPanels: [],
      blockPanels: panelIds,
      fences: fenceLangs,
    })
    this.workerStops.set(meta.id, () => {
      let stopped = false
      const kill = () => {
        if (stopped) return
        stopped = true
        worker.onmessage = null
        worker.onerror = null
        worker.terminate()
        onDispose?.()
      }
      // From here the plugin is unregistered: anything it still says is ignored, or
      // a dying worker could register contributions nothing would tear down again.
      worker.onmessage = (event: { data: WorkerToHost }) => {
        const m = event.data
        if (m?.k === 'bye') kill()
        // The one other thing still heard: the bootstrap reporting that destroy() threw.
        else if (m?.k === 'log' && m.level === 'error' && chargePluginCall(meta.id)) {
          pluginLog('error', `destroy() failed: ${String(m.message).slice(0, 1000)}`, meta.id)
        }
      }
      worker.postMessage({ k: 'destroy' })
      setTimeout(kill, DESTROY_GRACE_MS)
    })

    worker.postMessage({ k: 'init', pluginId: meta.id, granted: [...granted] })

    // A worker that stops answering is burning a core with nothing to show for it,
    // and nothing else would ever notice: it makes no calls, so `guard` sees a
    // model citizen. Silence is the only symptom, so that is what we watch.
    const beat = setInterval(() => {
      if (unanswered >= HEARTBEAT_MISSES) {
        clearInterval(beat)
        this.workerBeats.delete(meta.id)
        pluginLog('error', 'Stopped responding — terminated', meta.id)
        this.unregister(meta.id)
        setPluginEnabledState(meta.id, false)
        toast(`Stopped "${meta.name}" — it stopped responding. Re-enable it in Settings → Plugins.`, {
          variant: 'error',
        })
        return
      }
      unanswered += 1
      beats += 1
      worker.postMessage({ k: 'ping', n: beats })
    }, HEARTBEAT_MS)
    this.workerBeats.set(meta.id, beat)

    eventBus.emit('plugin:registered', { id: meta.id })
  }

  get(id: string): Plugin | undefined {
    return this.plugins.get(id)
  }

  getAll(): Plugin[] {
    return Array.from(this.plugins.values())
  }

  /** A plugin that keeps hammering the host past its rate limit is not working —
   *  it is spinning, and while it spins the app stutters. Switch it off (persisted,
   *  so a restart doesn't bring the loop straight back) and say which one it was. */
  handleRunaway(pluginId: string, reason: string): void {
    if (!this.plugins.has(pluginId)) return
    const name = this.plugins.get(pluginId)?.name ?? pluginId
    pluginLog('error', `Disabled: kept exceeding its rate limit (${reason})`, pluginId)
    this.unregister(pluginId)
    setPluginEnabledState(pluginId, false)
    toast.error(`Disabled "${name}" — it was calling Jnana far too fast. Re-enable it in Settings → Plugins.`)
  }

  private _registerInlinePlugin(plugin: Plugin, opts?: PluginRegisterOptions): void {
    const bus = new PluginBus(eventBus)
    const registeredKinds: string[] = []
    // No opts = trusted first-party plugin (full context). A loaded plugin passes
    // opts (even if empty), so its access is gated by the granted permission set.
    const trusted = opts === undefined
    const granted = new Set(opts?.grantedPermissions ?? [])
    const canReadNotes = trusted || granted.has('notes')
    // Network is not part of the trusted grant: a built-in reaches the app's own
    // services directly, and `plugin_fetch` only knows about installed manifests.
    const canUseNetwork = granted.has('network')
    // Attachments are their own grant: a built-in reaching for media does so
    // through core/ directly, and a loaded plugin needs the user to have said yes
    // to `media` specifically — `notes` does not carry it.
    const canUseMedia = trusted || granted.has('media')
    // Motion reaches into the live UI, so it is its own grant — `notes` doesn't
    // imply it, and a built-in gets it because it ships with the app.
    const canAnimate = trusted || granted.has('motion')
    const agentParts = makeAgentParts(
      { pluginId: plugin.id, name: plugin.name, trusted, canReadNotes, ownsNoteKind: (kind) => registeredKinds.includes(kind) },
      granted,
    )
    const contribWidgets: string[] = []
    const contribCommands: string[] = []
    const contribRailPanels: string[] = []
    const contribBlockPanels: string[] = []
    const contribFences: string[] = []
    // A synchronous throw here (e.g. after init already started `every`/`overlay`)
    // must not leave those running forever — the plugin never makes it into
    // `this.plugins` below, so `unregister` would never run to tear them down.
    // Dispose what it made, then rethrow (callers like the loader already catch
    // and log).
    try {
      plugin.init?.({
        pluginId: plugin.id,
        bus,
        storage: makePluginStorage(plugin.id),
        notes: canReadNotes ? makePluginNotesApi(plugin.id) : undefined,
        net: canUseNetwork ? makePluginNet(plugin.id) : undefined,
        media: canUseMedia ? makePluginMediaApi(plugin.id) : undefined,
        motion: canAnimate ? createMotionApi(plugin.id, { builtin: trusted }) : undefined,
        ai: agentParts?.api,
        log: makeCtxLog(plugin.id),
        registerNoteType: (def) => {
          if (!chargePluginCall(plugin.id)) return
          registerNoteType(def)
          registeredKinds.push(def.id)
        },
        registerTemplate: (template) => {
          if (!chargePluginCall(plugin.id)) return
          addTemplate(plugin.id, template)
        },
        registerPlaceholder: (placeholder) => {
          if (!chargePluginCall(plugin.id)) return
          addPlaceholder(plugin.id, placeholder)
        },
        ui: {
          registerWidget: (w) => {
            if (!chargePluginCall(plugin.id)) return
            registerWidget(w)
            contribWidgets.push(w.id)
          },
          registerCommand: (c) => {
            if (!chargePluginCall(plugin.id)) return
            registerCommand(c)
            contribCommands.push(c.id)
          },
          registerSettings: (definition) => {
            if (!chargePluginCall(plugin.id)) return
            registerSettings(plugin.id, definition)
          },
          registerRailPanel: (panel) => {
            if (!chargePluginCall(plugin.id)) return
            // The rail's icon strip is Lucide icons; a plugin bundle has no access
            // to them (only react is shimmed), so every plugin panel wears the plug.
            registerRailPanel({
              id: panel.id,
              title: panel.title,
              icon: Plug,
              order: 200,
              Component: panel.Component,
            })
            contribRailPanels.push(panel.id)
          },
          registerBlockPanel: (panel) => {
            if (!chargePluginCall(plugin.id)) return
            registerBlockPanel(plugin.id, panel)
            if (!contribBlockPanels.includes(panel.id)) contribBlockPanels.push(panel.id)
          },
          registerDashboardCard: (card) => {
            if (!chargePluginCall(plugin.id)) return
            const run = card.onAction
            // A React click handler bypasses error boundaries, so a throw here would
            // reach window.onerror as "Jnana broke". Catch it and blame the plugin.
            const onAction = run
              ? (actionId: string) => {
                  try {
                    run(actionId)
                  } catch (err) {
                    const message = err instanceof Error ? err.message : String(err)
                    pluginLog('error', `Dashboard card "${card.id}" action failed: ${message}`, plugin.id)
                  }
                }
              : undefined
            if (!registerDashboardCard(plugin.id, { ...card, onAction })) cardRefused(plugin.id, card.id)
          },
          registerTheme: (theme) => {
            if (!chargePluginCall(plugin.id)) return
            if (!registerPluginTheme(plugin.id, theme)) {
              pluginLog('warn', 'Theme refused — every token was missing or unparseable', plugin.id)
            }
          },
          setBackground: (background) => {
            if (!chargePluginCall(plugin.id)) return
            applyPluginBackground(plugin.id, background)
          },
          registerFence: (fence) => {
            if (!chargePluginCall(plugin.id)) return
            if (!registerFence(plugin.id, fence)) {
              pluginLog('warn', `Another plugin already renders \`\`\`${fence.lang}`, plugin.id)
              return
            }
            if (!contribFences.includes(fence.lang)) contribFences.push(fence.lang)
          },
          registerAction: (action) => {
            if (!chargePluginCall(plugin.id)) return
            registerPluginAction(plugin.id, plugin.name, action)
          },
        },
      })
    } catch (err) {
      disposeMotion(plugin.id)
      agentParts?.dispose()
      // Never registered, so `unregister` can't reach these later.
      unregisterPluginActions(plugin.id)
      unregisterDashboardCards(plugin.id)
      unregisterPluginTemplates(plugin.id)
      unregisterPlaceholders(plugin.id)
      bus.dispose()
      throw err
    }
    this.buses.set(plugin.id, bus)
    if (agentParts) this.pluginAgentParts.set(plugin.id, agentParts.dispose)
    this.pluginNoteTypes.set(plugin.id, registeredKinds)
    this.pluginContribs.set(plugin.id, {
      widgets: contribWidgets,
      commands: contribCommands,
      railPanels: contribRailPanels,
      blockPanels: contribBlockPanels,
      fences: contribFences,
    })
  }

}

export const pluginRegistry = new PluginRegistry()

// `guard` can't import the registry (it would close an import cycle), so a plugin
// that blows past its rate limit announces itself on the bus and is dealt with here.
eventBus.on('plugin:runaway', (payload: unknown) => {
  const { pluginId, reason } = (payload ?? {}) as { pluginId?: string; reason?: string }
  if (pluginId) pluginRegistry.handleRunaway(pluginId, reason ?? 'rate limit')
})
