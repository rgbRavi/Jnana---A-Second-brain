// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// The host side of `ctx.ai`: checks what a plugin registers, puts it in the agent
// registries, and runs the plugin's functions under a stop, a timeout and a cap.

import type {
  PluginAgentDefinition, PluginAgentDraft, PluginAgentOutput, PluginAgentPermission, PluginAgentRun, PluginAgentTool, PluginAiApi,
} from '../../lib/pluginApi'
import { noteInVault } from '../../lib/activeVault'
import { pluginLog } from '../../lib/pluginLog'
import { createStagedItem, createStagedNote } from '../agentRuns'
import { validateAgentDefinition } from '../ai/agent/agentDefinition'
import { BUILTIN_AGENTS } from '../ai/agent/agents'
import { registerPluginAgent } from '../ai/agent/agentStore'
import { OUTPUT_CAP, registerOutput, type PreviewSpec, type Validated } from '../ai/agent/outputRegistry'
import { findTool, registerTool, STOPPED, toolKey, type ToolEnv } from '../ai/agent/toolRegistry'
import { registerPermission, ToolInputError } from '../ai/agent/permissions'
import { FatalToolError, type ToolContext } from '../ai/agent/tools'
import { chargePluginCall, guard } from './guard'
import { countAgentCall, countApproval } from './agentCalls'
import { matchNotes } from './notesApi'

export { isInAgentCall } from './agentCalls'

export const RUN_TIMEOUT_MS = 300_000
/** validate / preview / approve */
export const PART_TIMEOUT_MS = 10_000
export const MAX_RESULT_CHARS = 16_000
export const MAX_EMIT_CHARS = 1_000_000
export const MAX_TARGET_CHARS = 200

const MAX_TOOLS = 20
const MAX_OUTPUTS = 10
const MAX_PREVIEW_ROWS = 50
const MAX_PREVIEW_CHARS = 20_000
const LIMIT_REACHED = `Limit reached (${OUTPUT_CAP}). Stop creating these and give your final answer.`
const MAX_PERMISSIONS = 10
const MAX_AGENTS = 10
const DEFAULT_STEPS = 20
const MAX_TITLE_CHARS = 200
const MAX_NAME_CHARS = 40
/** Control characters, line breaks and bidi embeddings/overrides/isolates: with them, what the user
 *  reads isn't what is stored. Right-to-left text itself needs none of these. */
const UNSAFE = /[\u0000-\u001F\u007F-\u009F\u2028\u2029\u202A-\u202E\u2066-\u2069]/
const LOCAL_ID = /^[a-z0-9_-]{1,40}$/
const TURNED_OFF = 'its plugin was turned off.'

export interface AgentPartsHost {
  pluginId: string
  name: string
  /** a built-in: may pass `jnana.` ids and tool names, and has no run timeout */
  trusted: boolean
  /** its functions are the worker transport's: validate, preview and approve also get the
   *  signal that says the host gave up on the call */
  sandboxed?: boolean
  canReadNotes: boolean
  /** note kinds this plugin registered */
  ownsNoteKind(kind: string): boolean
}

/** Why `value` can't be used as `what`, or undefined. `forModel`: never shown to the user. */
const badText = (what: string, value: unknown, max: number, forModel = false): string | undefined =>
  typeof value !== 'string' || !value.trim()
    ? `${what} is missing`
    : value.length > max
      ? `${what} is over ${max} characters`
      : !forModel && UNSAFE.test(value)
        ? `${what} has control characters`
        : undefined

/** A name as compared: case and spacing don't make it another one. */
const plain = (name: string) => name.replace(/\s+/g, ' ').trim().toLowerCase()

/** A plugin's preview, cut down to what the review card can safely show. */
export function sanitizePreview(raw: unknown): PreviewSpec {
  const r = (raw ?? {}) as { type?: unknown; text?: unknown; rows?: unknown }
  const cut = (v: unknown) => String(v ?? '').slice(0, MAX_PREVIEW_CHARS)
  if (r.type === 'markdown' && typeof r.text === 'string') return { type: 'markdown', text: cut(r.text) }
  const rows = r.type === 'fields' && Array.isArray(r.rows) ? r.rows.slice(0, MAX_PREVIEW_ROWS) : []
  return { type: 'fields', rows: rows.map((row) => ({ label: cut(row?.label), value: cut(row?.value) })) }
}

/** What one call of a tool may still do. */
interface Call {
  toolId: string
  /** drafts this tool has staged in this run, shared by its calls */
  staged: { n: number }
  ended: boolean
  /** why the whole run must stop, once the plugin's function is done */
  fatal?: string
}

export function makePluginAgentParts(host: AgentPartsHost): { api: PluginAiApi; dispose(): void } {
  const { pluginId } = host
  // What the user sees the parts as. A third party can't go by Jnana's name, or swamp a card.
  const shownName =
    host.trusted || (!badText('name', host.name, MAX_NAME_CHARS) && plain(host.name) !== 'jnana') ? host.name : pluginId
  const gone = new AbortController()
  const toolIds = new Set<string>()
  /** id -> does it have targets */
  const permissionIds = new Map<string, boolean>()
  const outputs = new Map<string, { toolId: string; storage: PluginAgentOutput['storage']; check(payload: unknown): Promise<Validated> }>()
  const agentIds = new Set<string>()
  /** this instance's share of the in-flight count */
  let held = 0
  const offs: Array<() => void> = []

  /** The id to store, or undefined when the plugin may not use `id`. */
  const fullId = (id: unknown): string | undefined => {
    if (typeof id !== 'string') return undefined
    if (host.trusted && id.startsWith('jnana.')) return id
    return LOCAL_ID.test(id) ? `${pluginId}.${id}` : undefined
  }

  const refuse = (part: string, why: string) => pluginLog('warn', `Refused ${part}: ${why}`, pluginId)

  /** Run a plugin function against stop, timeout and the plugin being turned off.
   *  It stays counted until the plugin's own promise settles, even if we gave up:
   *  its code is still running, so its direct writes are still unreviewed.
   *  The signal `fn` gets is aborted whenever we give up on it. */
  function callPlugin<T>(
    fn: (ended: AbortSignal) => Promise<T> | T,
    { signal, timeoutMs, countsAsRun = true }: { signal?: AbortSignal; timeoutMs?: number; countsAsRun?: boolean },
  ): Promise<T> {
    if (gone.signal.aborted) return Promise.reject(new Error(TURNED_OFF))
    if (signal?.aborted) return Promise.reject(new Error(STOPPED))
    return new Promise<T>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      const ended = new AbortController()
      const onStop = () => fail(STOPPED)
      const onGone = () => fail(TURNED_OFF)
      const done = () => {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onStop)
        gone.signal.removeEventListener('abort', onGone)
      }
      const fail = (why: string) => {
        done()
        reject(new Error(why))
        ended.abort()
      }
      signal?.addEventListener('abort', onStop)
      gone.signal.addEventListener('abort', onGone)
      if (timeoutMs) timer = setTimeout(() => fail('it took too long.'), timeoutMs)
      if (countsAsRun) {
        held++
        countAgentCall(pluginId, 1)
      }
      new Promise<T>((r) => r(fn(ended.signal)))
        .finally(() => {
          // After dispose the count was already released; a newer instance's isn't ours to lower.
          if (countsAsRun && !gone.signal.aborted) {
            held--
            countAgentCall(pluginId, -1)
          }
        })
        .then(
          (value) => {
            done()
            resolve(value)
          },
          (err) => {
            done()
            reject(err)
          },
        )
    })
  }

  async function emit(env: ToolEnv, call: Call, outputId: string, draft: PluginAgentDraft): Promise<{ title: string }> {
    const live = () => {
      if (call.ended || env.signal?.aborted || gone.signal.aborted) throw new Error('This tool call has already ended.')
    }
    live()
    const id = fullId(outputId)
    const out = id ? outputs.get(id) : undefined
    if (!id || !out || out.toolId !== call.toolId) throw new Error(`This tool has no output called "${outputId}".`)
    // A copy, so what was checked is what gets staged.
    const json = JSON.stringify(draft) ?? 'null'
    if (json.length > MAX_EMIT_CHARS) throw new Error('That draft is too big.')
    const d = (JSON.parse(json) ?? {}) as PluginAgentDraft
    const base = typeof d.title === 'string' ? d.title.trim() : ''
    if (!base) throw new Error('A draft needs a title.')
    if (base.length > MAX_TITLE_CHARS) throw new Error(`A title can be at most ${MAX_TITLE_CHARS} characters.`)
    if (UNSAFE.test(base)) throw new Error('A title cannot contain control characters.')
    const target = env.staged
    if (!target) throw new Error('This run has no review folder.')
    if (call.staged.n >= OUTPUT_CAP) throw new Error(LIMIT_REACHED)
    call.staged.n++ // reserved now, so parallel emits can't pass the cap
    let title = base
    let noteId: string | undefined
    /** Only Jnana's own writes can find the review folder gone; the plugin's wording never ends a run. */
    const store = async <T>(write: () => Promise<T>): Promise<T> => {
      try {
        return await write()
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e)
        if (message.includes('no longer exists')) call.fatal = message
        throw e
      }
    }
    try {
      /** The folder is made on first use, so only once there is something to put in it. */
      const folder = async () => {
        const folderId = await store(target.folder)
        live()
        return folderId
      }
      if (out.storage === 'item') {
        const checked = await out.check(d.payload ?? null)
        if (!checked.ok) throw new Error(checked.error)
        // What `validate` returns is what gets stored.
        if ((JSON.stringify(checked.value) ?? '').length > MAX_EMIT_CHARS) throw new Error('That draft is too big.')
        live()
        const folderId = await folder()
        await store(() => createStagedItem(folderId, id, title, checked.value))
      } else {
        const kind = out.storage.note ?? undefined
        if (kind && !host.ownsNoteKind(kind)) throw new Error(`This plugin has no note type called "${kind}".`)
        const content = String(d.content ?? '')
        const tags = Array.isArray(d.tags) ? d.tags.map(String).filter(Boolean) : []
        const folderId = await folder()
        for (let i = 2; ; i++) {
          try {
            noteId = (await store(() => createStagedNote(folderId, title, content, tags, kind))).id
            break
          } catch (e) {
            // Tauri invoke rejects with a plain string.
            if (i > 5 || !(e instanceof Error ? e.message : String(e)).includes('already exists')) throw e
            title = `${base} (${i})`
          }
        }
      }
    } catch (e) {
      call.staged.n--
      throw new Error(e instanceof Error ? e.message : String(e))
    }
    env.onOutput?.(noteId)
    return { title }
  }

  function agentRun(env: ToolEnv & { vaultId: string }, ctx: ToolContext, call: Call, signal: AbortSignal): PluginAgentRun {
    const inVault = () => ctx.notes.filter((n) => noteInVault(n, env.vaultId))
    const read = <T>(pick: () => T) => guard(pluginId, 'reads', async () => pick())
    return {
      vaultId: env.vaultId,
      pages: env.web ? [...env.web.state.urlN].map(([url, n]) => ({ n, url })) : undefined,
      // Copies: the run's notes are the app's own objects.
      notes: host.canReadNotes
        ? {
            getAll: () => read(() => inVault().map((n) => ({ ...n }))),
            getById: (id) => read(() => {
              const found = inVault().find((n) => n.id === id)
              return found && { ...found }
            }),
            search: (query) => read(() => matchNotes(inVault(), query).map((n) => ({ ...n }))),
          }
        : undefined,
      signal,
      emit: (outputId, draft) => guard(pluginId, 'writes', () => emit(env, call, outputId, draft)),
    }
  }

  async function runTool(
    tool: PluginAgentTool, call: Call, args: Record<string, unknown>, env: ToolEnv, ctx: ToolContext,
  ): Promise<string> {
    const { vaultId } = env
    if (!vaultId) return 'This tool needs an open vault.'
    try {
      const result = await callPlugin((ended) => tool.run(args, agentRun({ ...env, vaultId }, ctx, call, ended)), {
        signal: env.signal,
        timeoutMs: host.trusted ? undefined : RUN_TIMEOUT_MS,
      })
      const text = typeof result === 'string' ? result : (JSON.stringify(result) ?? '')
      return text.length > MAX_RESULT_CHARS ? `${text.slice(0, MAX_RESULT_CHARS)}\n[Result cut: too long]` : text
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (message === STOPPED) return STOPPED
      pluginLog('error', `Agent tool "${tool.id}" failed: ${message}`, pluginId)
      return `Tool failed: ${message}`
    } finally {
      call.ended = true
      // Even if the plugin caught the error: this run has nowhere to put anything.
      if (call.fatal) throw new FatalToolError(call.fatal)
    }
  }

  function addTool(tool: PluginAgentTool): void {
    const part = `tool "${String(tool?.id)}"`
    const id = fullId(tool?.id)
    if (!id) return refuse(part, 'its id must be 1-40 of a-z, 0-9, _ or -')
    if (toolIds.has(id)) return refuse(part, 'already registered')
    if (toolIds.size >= MAX_TOOLS) return refuse(part, `more than ${MAX_TOOLS} tools`)
    if (tool.name !== undefined && !host.trusted) return refuse(part, 'only built-in plugins may set a name')
    const bad =
      badText('label', tool.label, 40) ?? badText('summary', tool.summary, 120) ?? badText('description', tool.description, 1000, true)
    if (bad) return refuse(part, bad)
    if (typeof tool.run !== 'function') return refuse(part, 'run is missing')
    // A copy, so the plugin can't change it after these checks.
    const json = tool.parameters?.type === 'object' ? JSON.stringify(tool.parameters) : undefined
    if (!json || json.length > 8000) return refuse(part, "parameters must be a type 'object' schema of up to 8000 characters")

    const needs: Array<{ id: string; targetArg?: string }> = []
    for (const p of tool.permissions ?? []) {
      const permissionId = fullId(p.id)
      if (!permissionId || !permissionIds.has(permissionId)) {
        return refuse(part, `permission "${String(p.id)}" isn't one this plugin registered`)
      }
      if (p.targetArg && !permissionIds.get(permissionId)) return refuse(part, `permission "${p.id}" has no targets`)
      // Without it the need has no target, and "Always allow" would cover every one.
      if (!p.targetArg && permissionIds.get(permissionId)) return refuse(part, `permission "${p.id}" needs targetArg`)
      needs.push({ id: permissionId, targetArg: p.targetArg })
    }

    const { label, summary, description, run } = tool
    const own: PluginAgentTool = { id: tool.id, label, summary, description, parameters: JSON.parse(json), run: run.bind(tool) }
    let name = ''
    offs.push(
      registerTool({
        id,
        name: tool.name,
        label,
        summary,
        source: shownName,
        permissions: needs.map(({ id: permissionId, targetArg }) => ({
          id: permissionId,
          // A missing target throws: undefined would skip the check.
          target: targetArg
            ? async (args: Record<string, unknown>) => {
                const raw = args[targetArg]
                const key = typeof raw === 'string' ? raw.trim() : ''
                if (!key) throw new ToolInputError(`${targetArg} is required.`)
                if (key.length > MAX_TARGET_CHARS) throw new ToolInputError(`${targetArg} is too long.`)
                if (UNSAFE.test(key)) throw new ToolInputError(`${targetArg} has control characters.`)
                return { key, label: key }
              }
            : undefined,
        })),
        make: (env) => {
          if (env.mode !== 'agent') return null
          const staged = { n: 0 } // per run
          return {
            def: { name, description, parameters: own.parameters },
            run: async (args, ctx) =>
              staged.n >= OUTPUT_CAP ? LIMIT_REACHED : runTool(own, { toolId: id, staged, ended: false }, args, env, ctx),
          }
        },
      }),
    )
    name = findTool(id)!.name
    toolIds.add(id)
  }

  function addPermission(p: PluginAgentPermission): void {
    const part = `permission "${String(p?.id)}"`
    const id = fullId(p?.id)
    if (!id) return refuse(part, 'its id must be 1-40 of a-z, 0-9, _ or -')
    if (permissionIds.has(id)) return refuse(part, 'already registered')
    if (permissionIds.size >= MAX_PERMISSIONS) return refuse(part, `more than ${MAX_PERMISSIONS} permissions`)
    const { label, action, targetLabel } = p
    const bad =
      badText('label', label, 40) ??
      badText('action', action, 120) ??
      (targetLabel === undefined ? undefined : badText('targetLabel', targetLabel, 40))
    if (bad) return refuse(part, bad)
    if (targetLabel !== undefined && !action.includes('{target}')) return refuse(part, 'action must contain {target}')
    offs.push(
      registerPermission({
        id,
        label,
        scoped: !!targetLabel,
        targetLabel,
        source: shownName,
        describe: (target) => `${action.split('{target}').join(target ?? targetLabel ?? '')} (${shownName} plugin)`,
      }),
    )
    permissionIds.set(id, !!targetLabel)
  }

  function addOutput(o: PluginAgentOutput): void {
    const part = `output "${String(o?.id)}"`
    const id = fullId(o?.id)
    if (!id) return refuse(part, 'its id must be 1-40 of a-z, 0-9, _ or -')
    if (outputs.has(id)) return refuse(part, 'already registered')
    if (outputs.size >= MAX_OUTPUTS) return refuse(part, `more than ${MAX_OUTPUTS} outputs`)
    const bad = badText('label', o.label, 40) ?? badText('summary', o.summary, 120)
    if (bad) return refuse(part, bad)
    // A built-in may have named its tool, and then says that name.
    const named = host.trusted ? findTool(o.tool) : undefined
    const toolId = named && toolIds.has(named.id) ? named.id : fullId(o.tool)
    if (!toolId || !toolIds.has(toolId)) return refuse(part, `tool "${String(o.tool)}" isn't one this plugin registered`)
    if ([...outputs.values()].some((other) => other.toolId === toolId)) return refuse(part, 'that tool already has an output')
    const item = o.storage === 'item'
    const kind = (o.storage as { note?: unknown } | undefined)?.note
    if (!item && kind !== null && typeof kind !== 'string') return refuse(part, "storage must be 'item' or { note }")
    if (item && typeof o.approve !== 'function') return refuse(part, 'an item output needs approve')

    const bind = <T>(fn: ((value: unknown, ended?: AbortSignal) => T) | undefined) =>
      fn && ((value: unknown, ended: AbortSignal) => (host.sandboxed ? fn.call(o, value, ended) : fn.call(o, value)))
    const validate = bind(o.validate)
    const preview = bind(o.preview)
    const approve = bind(o.approve)
    const ask = <T>(fn: (ended: AbortSignal) => Promise<T> | T) => callPlugin(fn, { timeoutMs: PART_TIMEOUT_MS })
    const check = async (payload: unknown): Promise<Validated> => {
      if (!validate) return { ok: true, value: payload }
      const r = await ask((ended) => validate(payload, ended))
      return r?.ok === true
        ? { ok: true, value: r.value ?? null }
        : { ok: false, error: String(r?.error ?? 'It is not valid.').slice(0, 300) }
    }
    const storage: PluginAgentOutput['storage'] = item ? 'item' : { note: kind as string | null }
    offs.push(
      registerOutput({
        id,
        label: o.label,
        summary: o.summary,
        icon: typeof o.icon === 'string' ? o.icon : 'Bot',
        tool: toolKey(findTool(toolId)!),
        storage,
        source: shownName,
        ...(item && {
          validate: check,
          preview: async (value: unknown) => sanitizePreview(preview && (await ask((ended) => preview(value, ended)))),
          approve: async (value: unknown) => {
            countApproval(pluginId, 1)
            try {
              await callPlugin((ended) => approve!(value, ended), { timeoutMs: PART_TIMEOUT_MS, countsAsRun: false })
            } finally {
              countApproval(pluginId, -1)
            }
          },
        }),
      }),
    )
    outputs.set(id, { toolId, storage, check })
  }

  function addAgent(agent: PluginAgentDefinition): void {
    const part = `agent "${String(agent?.id)}"`
    const id = fullId(agent?.id)
    if (!id) return refuse(part, 'its id must be 1-40 of a-z, 0-9, _ or -')
    if (agentIds.has(id)) return refuse(part, 'already registered')
    if (agentIds.size >= MAX_AGENTS) return refuse(part, `more than ${MAX_AGENTS} agents`)

    // Its own parts by local id; a name without a dot is Jnana's (a dot would be another plugin's).
    const unknown: string[] = []
    const own = (list: string[], mine: (id: string) => boolean, jnana: (name: string) => boolean) =>
      list.map((entry) => {
        const full = fullId(entry)
        if (full && mine(full)) return full
        if (!jnana(String(entry))) unknown.push(String(entry))
        return entry
      })
    const tools = Array.isArray(agent.tools) ? own(agent.tools, (t) => toolIds.has(t), (t) => !t.includes('.')) : agent.tools
    const wanted = Array.isArray(agent.outputs)
      ? own(agent.outputs, (o) => outputs.has(o), (o) => o.startsWith('jnana.'))
      : agent.outputs
    if (unknown.length) return refuse(part, `not this plugin's or Jnana's: ${unknown.join(', ')}`)

    const { maxSteps = DEFAULT_STEPS, maxNotes, maxSearches, maxReads } = agent.limits ?? {}
    // Name and description are what the user reads; instructions go to the model only.
    if ([agent.name, agent.description].some((text) => typeof text === 'string' && UNSAFE.test(text.trim()))) {
      return refuse(part, 'its name or description has control characters')
    }
    const checked = validateAgentDefinition({
      name: agent.name,
      icon: agent.icon,
      description: agent.description,
      instructions: agent.instructions,
      tools,
      outputs: wanted,
      // With no outputs listed, they are whatever the tools make.
      output: 'answer',
      limits: { maxSteps, maxNotes, maxSearches, maxReads },
    })
    if (!checked.ok) return refuse(part, checked.errors.join(' '))
    const name = plain(checked.def.name)
    if (BUILTIN_AGENTS.some((a) => plain(a.name) === name)) return refuse(part, 'a built-in agent has that name')
    offs.push(registerPluginAgent({ ...checked.def, id, source: `plugin:${pluginId}` }))
    agentIds.add(id)
  }

  /** Every registration is charged; a throw (a clash in the registry) is logged, never passed on. */
  const register =
    <T>(add: (part: T) => void) =>
    (part: T): void => {
      if (gone.signal.aborted || !chargePluginCall(pluginId)) return
      try {
        add(part)
      } catch (err) {
        refuse('a registration', err instanceof Error ? err.message : String(err))
      }
    }

  return {
    api: {
      registerTool: register(addTool),
      registerPermission: register(addPermission),
      registerOutput: register(addOutput),
      registerAgent: register(addAgent),
    },
    dispose() {
      gone.abort()
      for (; held > 0; held--) countAgentCall(pluginId, -1)
      offs.splice(0).forEach((off) => off())
    },
  }
}
