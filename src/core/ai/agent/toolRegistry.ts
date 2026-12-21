// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// One registry of agent tools. Jnana's own tools are registered below; plugins add theirs later.

import type { AiConfig } from '../../../types'
import type { AgentDefinition } from './agents'
import type { AgentTool } from './tools'
import type { WebToolState } from './webTools'
import type { StagedNoteTarget } from './stagedNoteTool'
import { BUILTIN_TOOLS } from './builtinTools'

export interface ToolEnv {
  /** chat = Edit notes (proposal cards); agent = named agent (review folder) */
  mode: 'chat' | 'agent'
  config: AiConfig
  limits?: AgentDefinition['limits']
  /** absent = no web tools */
  web?: { state: WebToolState; budgetTokens: number }
  /** agent-mode create_note target */
  staged?: StagedNoteTarget
}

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

export function buildTools(selected: string[] | 'all', env: ToolEnv): AgentTool[] {
  const keys = selected === 'all' ? null : new Set(selected)
  const out: AgentTool[] = []
  for (const t of registry) {
    if (keys && !keys.has(toolKey(t))) continue
    const tool = t.make(env)
    if (tool) out.push(tool)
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
