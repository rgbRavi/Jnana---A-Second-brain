// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// One registry of agent tools. Jnana's own tools are registered below; plugins add theirs later.

import type { AiConfig } from '../../../types'
import type { SavedFile } from '../../apps'
import type { AgentDefinition } from './agents'
import type { AgentTool } from './tools'
import { listLimits, type LimitPart } from './limits'
import { findPermission, ToolInputError } from './permissions'
import type { WebToolState } from './webTools'
import type { StagedNoteTarget } from './stagedNoteTool'
import { BUILTIN_TOOLS } from './builtinTools'
import { setToolLabeler } from './itemOutputs'

/** `confirm`: always ask the user (once only), even where this agent's rows say allow — e.g. replacing a file.
 *  `preview`: what the call would write, shown on the ask card; in memory only, never persisted. */
export interface Target { key: string; label: string; confirm?: boolean; preview?: { text: string; bytes: number } }
export { ToolInputError }
export interface PermissionNeed {
  id: string
  /** resolves what the call acts on; undefined = nothing to check */
  target?: (args: Record<string, unknown>, env: ToolEnv) => Promise<Target | undefined>
}

export interface ToolEnv {
  /** chat = Edit notes (proposal cards); agent = named agent (review folder) */
  mode: 'chat' | 'agent'
  config: AiConfig
  limits?: AgentDefinition['limits']
  /** uses counted per limit id in this run (takeBudget) */
  used?: Map<string, number>
  /** plugins' settings on the agent, keyed by plugin id */
  extras?: AgentDefinition['extras']
  /** absent = no web tools */
  web?: { state: WebToolState; budgetTokens: number }
  /** agent-mode create_note target */
  staged?: StagedNoteTarget
  /** the named agent running these tools */
  agentId?: string
  /** asked before a tool with declared permissions runs; absent = deny */
  permit?: (req: { permissionId: string; target?: Target; action: string; canAlways?: boolean; forceAsk?: boolean }) => Promise<'allow' | 'deny' | 'refuse'>
  /** agent mode: hands a task to another agent (owned by runManager: depth, limit, ask, launch, wait) */
  startAgent?: (agentId: string, prompt: string, wait: boolean) => Promise<string>
  /** why starting `name` is refused right now (depth, start limit); checked before any permission card */
  startAgentBlocked?: (name: string) => string | undefined
  /** the run's stop signal: once aborted, a permissioned tool never acts */
  signal?: AbortSignal
  /** agent mode: the run the tools act for (names its file backups) */
  runId?: string
  /** agent mode: a save_file call wrote a file (recorded on that call's step) */
  onFileSaved?: (f: SavedFile) => void
  /** agent mode: the vault the run belongs to */
  vaultId?: string
  /** agent mode: an output item (agent, skill) was drafted; counted for the finish toast */
  onOutput?: (noteId?: string) => void
}

export const STOPPED = 'The run was stopped.'

export interface ToolPart {
  id: string
  /** model-facing; derived from id when absent */
  name?: string
  label: string
  /** one line for the user (and for AI drafting) */
  summary: string
  /** 'Jnana' or a plugin's name */
  source: string
  core?: boolean
  writes?: boolean
  /** default true; false = listed but can't be switched on for named agents */
  agentUse?: boolean
  unavailableHint?: string
  permissions?: PermissionNeed[]
  /** what the tool does, for a tool the user can edit: a change voids its permission answers */
  revision?: string
  /** ids of the limits (limits.ts) that apply when this tool is on */
  limits?: string[]
  make(env: ToolEnv): AgentTool | null
}

export type RegisteredTool = ToolPart & { name: string }

const registry: RegisteredTool[] = []

export function modelSafeName(id: string, taken: Set<string>): string {
  const base = id.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64)
  let name = base
  for (let n = 2; taken.has(name); n++) name = base.slice(0, 64 - `_${n}`.length) + `_${n}`
  return name
}

export function registerTool(part: ToolPart): () => void {
  if (registry.some((t) => t.id === part.id)) throw new Error(`Tool already registered: ${part.id}`)
  if (part.name && !/^[a-zA-Z0-9_-]{1,64}$/.test(part.name)) throw new Error(`Invalid tool name: ${part.name}`)
  if (part.name && registry.some((t) => t.name === part.name)) throw new Error(`Tool name already registered: ${part.name}`)
  const tool: RegisteredTool = { ...part, name: part.name ?? modelSafeName(part.id, new Set(registry.map((t) => t.name))) }
  registry.push(tool)
  return () => {
    const i = registry.indexOf(tool)
    if (i >= 0) registry.splice(i, 1)
  }
}

export const listTools = (): RegisteredTool[] => [...registry]

export const findTool = (nameOrId: string): RegisteredTool | undefined =>
  registry.find((t) => t.id === nameOrId) ?? registry.find((t) => t.name === nameOrId)

export const toolKey = (t: RegisteredTool): string => (t.id.startsWith('jnana.') ? t.name : t.id)

/** The limits an agent has: max steps, its tools' limits and, with triggers, automatic starts a day. */
export function limitsFor(a: { tools: string[]; triggers?: string[] }): LimitPart[] {
  const ids = new Set(['maxSteps', ...a.tools.flatMap((k) => findTool(k)?.limits ?? []), ...(a.triggers?.length ? ['maxAutoStarts'] : [])])
  return listLimits().filter((l) => ids.has(l.id))
}

function guarded(tool: AgentTool, needs: PermissionNeed[], env: ToolEnv): AgentTool {
  return {
    def: tool.def,
    run: async (args, ctx) => {
      for (const need of needs) {
        let target: Target | undefined
        try {
          target = need.target ? await need.target(args, env) : undefined
        } catch (e) {
          if (e instanceof ToolInputError) return e.message
          throw e
        }
        // `*` is how the any-target answer is stored: as a target it would grant every one.
        if (target?.key === '*') return 'Not allowed: "*" can\'t be used as a target.'
        if (need.target && !target) continue
        const action = findPermission(need.id)?.describe(target?.label) ?? need.id
        const force = target?.confirm ? { forceAsk: true, canAlways: false } : {}
        const verdict = env.permit ? await env.permit({ permissionId: need.id, target, action, ...force }) : 'deny'
        // A refusal never names a resolved target: a canonical path can reveal where a link points.
        if (verdict === 'refuse') return `Not allowed: ${target ? 'that' : action} is outside this agent's permissions.`
        if (verdict !== 'allow') return `The user declined: ${action}.`
      }
      if (env.signal?.aborted) return STOPPED // Stop pressed while a permission was pending
      return tool.run(args, ctx)
    },
  }
}

export function buildTools(selected: string[] | 'all', env: ToolEnv): AgentTool[] {
  const keys = selected === 'all' ? null : new Set(selected)
  const out: AgentTool[] = []
  for (const t of registry) {
    if (keys && !keys.has(toolKey(t))) continue
    const tool = t.make(env)
    if (tool) out.push(t.permissions?.length ? guarded(tool, t.permissions, env) : tool)
  }
  return out
}

export interface CatalogueEntry {
  key: string
  name: string
  label: string
  summary: string
  source: string
  core: boolean
  writes: boolean
  available: boolean
}

export const agentToolCatalogue = (): CatalogueEntry[] =>
  registry.map((t) => ({
    key: toolKey(t),
    name: t.name,
    label: t.label,
    summary: t.summary,
    source: t.source,
    core: !!t.core,
    writes: !!t.writes,
    available: t.agentUse !== false,
  }))

for (const part of BUILTIN_TOOLS) registerTool(part)
setToolLabeler((k) => findTool(k)?.label)
