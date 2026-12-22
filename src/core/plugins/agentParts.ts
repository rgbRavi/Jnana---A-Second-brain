// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// The host side of `ctx.ai`: checks what a plugin registers, puts it in the agent
// registries, and runs the plugin's functions under a stop, a timeout and a cap.

import type { PluginAgentPermission, PluginAgentRun, PluginAgentTool, PluginAiApi } from '../../lib/pluginApi'
import { noteInVault } from '../../lib/activeVault'
import { pluginLog } from '../../lib/pluginLog'
import { findTool, registerTool, STOPPED, type ToolEnv } from '../ai/agent/toolRegistry'
import { registerPermission, ToolInputError } from '../ai/agent/permissions'
import type { ToolContext } from '../ai/agent/tools'
import { chargePluginCall, guard } from './guard'
import { countAgentCall } from './agentCalls'
import { matchNotes } from './notesApi'

export { isInAgentCall } from './agentCalls'

export const RUN_TIMEOUT_MS = 300_000
/** validate / preview / approve */
export const PART_TIMEOUT_MS = 10_000
export const MAX_RESULT_CHARS = 16_000
export const MAX_EMIT_CHARS = 1_000_000
export const MAX_TARGET_CHARS = 200

const MAX_TOOLS = 20
const MAX_PERMISSIONS = 10
const LOCAL_ID = /^[a-z0-9_-]{1,40}$/
const TURNED_OFF = 'its plugin was turned off.'

export interface AgentPartsHost {
  pluginId: string
  name: string
  /** a built-in: may pass `jnana.` ids and tool names, and has no run timeout */
  trusted: boolean
  canReadNotes: boolean
  /** note kinds this plugin registered */
  ownsNoteKind(kind: string): boolean
}

/** Why `value` can't be used as `what`, or undefined. */
const badText = (what: string, value: unknown, max: number): string | undefined =>
  typeof value !== 'string' || !value.trim()
    ? `${what} is missing`
    : value.length > max
      ? `${what} is over ${max} characters`
      : undefined

export function makePluginAgentParts(host: AgentPartsHost): { api: PluginAiApi; dispose(): void } {
  const { pluginId } = host
  const gone = new AbortController()
  const toolIds = new Set<string>()
  const permissionIds = new Set<string>()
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
   *  its code is still running, so its direct writes are still unreviewed. */
  function callPlugin<T>(
    fn: () => Promise<T> | T,
    { signal, timeoutMs, countsAsRun = true }: { signal?: AbortSignal; timeoutMs?: number; countsAsRun?: boolean },
  ): Promise<T> {
    if (gone.signal.aborted) return Promise.reject(new Error(TURNED_OFF))
    if (signal?.aborted) return Promise.reject(new Error(STOPPED))
    return new Promise<T>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined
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
      }
      signal?.addEventListener('abort', onStop)
      gone.signal.addEventListener('abort', onGone)
      if (timeoutMs) timer = setTimeout(() => fail('it took too long.'), timeoutMs)
      if (countsAsRun) countAgentCall(pluginId, 1)
      new Promise<T>((r) => r(fn()))
        .finally(() => {
          if (countsAsRun) countAgentCall(pluginId, -1)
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

  function agentRun(env: ToolEnv & { vaultId: string }, ctx: ToolContext): PluginAgentRun {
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
      signal: env.signal ?? new AbortController().signal,
      emit: (outputId) =>
        guard(pluginId, 'writes', () => Promise.reject(new Error(`This tool has no output called "${outputId}".`))),
    }
  }

  async function runTool(tool: PluginAgentTool, args: Record<string, unknown>, env: ToolEnv, ctx: ToolContext): Promise<string> {
    const { vaultId } = env
    if (!vaultId) return 'This tool needs an open vault.'
    try {
      const result = await callPlugin(() => tool.run(args, agentRun({ ...env, vaultId }, ctx)), {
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
      badText('label', tool.label, 40) ?? badText('summary', tool.summary, 120) ?? badText('description', tool.description, 1000)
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
        source: host.name,
        permissions: needs.map(({ id: permissionId, targetArg }) => ({
          id: permissionId,
          // A missing target throws: undefined would skip the check.
          target: targetArg
            ? async (args: Record<string, unknown>) => {
                const raw = args[targetArg]
                const key = typeof raw === 'string' ? raw.trim() : ''
                if (!key) throw new ToolInputError(`${targetArg} is required.`)
                if (key.length > MAX_TARGET_CHARS) throw new ToolInputError(`${targetArg} is too long.`)
                return { key, label: key }
              }
            : undefined,
        })),
        make: (env) =>
          env.mode === 'agent'
            ? { def: { name, description, parameters: own.parameters }, run: (args, ctx) => runTool(own, args, env, ctx) }
            : null,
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
    offs.push(
      registerPermission({
        id,
        label,
        scoped: !!targetLabel,
        targetLabel,
        describe: (target) => `${action.split('{target}').join(target ?? targetLabel ?? '')} (${host.name} plugin)`,
      }),
    )
    permissionIds.add(id)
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
    api: { registerTool: register(addTool), registerPermission: register(addPermission) },
    dispose() {
      gone.abort()
      offs.splice(0).forEach((off) => off())
    },
  }
}
