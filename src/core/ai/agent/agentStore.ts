// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Module store of agents: built-ins plus user agents persisted in SQLite, and
// their standing-approval grants. agents.ts's agentById reads from here.

import { invoke } from '../../ipc'
import { log } from '../../../lib/logger'
import { BUILTIN_AGENTS, type AgentDefinition } from './agents'
import { agentFingerprint, validateAgentDefinition } from './agentDefinition'

interface AgentRow { id: string; definition: string; createdAt: number; updatedAt: number }
interface GrantRow { agentId: string; fingerprint: string; grantedAt: number }

let userAgents: AgentDefinition[] = []
let rowTimes = new Map<string, { createdAt: number; updatedAt: number }>()
let grants = new Map<string, string>() // agentId -> fingerprint
// Lazy: agents.ts <-> agentStore.ts import each other, so BUILTIN_AGENTS is not safe at module eval.
let snapshot: AgentDefinition[] | null = null
const listeners = new Set<() => void>()

function publish() {
  const sorted = [...userAgents].sort((a, b) => a.name.localeCompare(b.name))
  snapshot = [...BUILTIN_AGENTS, ...sorted]
  listeners.forEach((l) => l())
}

export const getAgents = (): AgentDefinition[] => (snapshot ??= [...BUILTIN_AGENTS, ...userAgents])
export function subscribeAgents(l: () => void): () => void {
  listeners.add(l)
  return () => void listeners.delete(l)
}

/** When a user agent was created / last saved; built-ins have none. */
export const agentTimes = (id: string) => rowTimes.get(id)

export async function loadAgents(): Promise<void> {
  const [rows, gs] = await Promise.all([invoke<AgentRow[]>('list_agents'), invoke<GrantRow[]>('list_agent_grants')])
  const next: AgentDefinition[] = []
  rowTimes = new Map()
  for (const row of rows) {
    let parsed: unknown
    try { parsed = JSON.parse(row.definition) } catch { parsed = null }
    const v = validateAgentDefinition(parsed)
    if (!v.ok) {
      log.warn('Skipped an invalid agent definition', { id: row.id, errors: v.errors })
      continue
    }
    next.push({ ...v.def, id: row.id })
    rowTimes.set(row.id, { createdAt: row.createdAt, updatedAt: row.updatedAt })
  }
  userAgents = next
  grants = new Map(gs.map((g) => [g.agentId, g.fingerprint]))
  publish()
}

export async function saveUserAgent(def: AgentDefinition): Promise<AgentDefinition> {
  if (BUILTIN_AGENTS.some((a) => a.id === def.id)) throw new Error("Built-in agents can't be edited. Duplicate it first.")
  const saved: AgentDefinition = { ...def, id: def.id || 'user:' + crypto.randomUUID(), source: 'user', version: 1 }
  const now = Date.now()
  const createdAt = rowTimes.get(saved.id)?.createdAt ?? now
  await invoke('save_agent', { agent: { id: saved.id, definition: JSON.stringify(saved), createdAt, updatedAt: now } })
  const g = grants.get(saved.id)
  if (g !== undefined && g !== agentFingerprint(saved)) {
    await invoke('clear_agent_grant', { agentId: saved.id })
    grants.delete(saved.id)
  }
  rowTimes.set(saved.id, { createdAt, updatedAt: now })
  userAgents = [...userAgents.filter((a) => a.id !== saved.id), saved]
  publish()
  return saved
}

export async function deleteUserAgent(id: string): Promise<void> {
  await invoke('delete_agent', { id })
  userAgents = userAgents.filter((a) => a.id !== id)
  rowTimes.delete(id)
  grants.delete(id)
  publish()
}

export async function duplicateAgent(id: string): Promise<AgentDefinition> {
  const src = getAgents().find((a) => a.id === id)
  if (!src) throw new Error('Agent not found.')
  return saveUserAgent({ ...src, id: '', source: 'user', name: `${src.name} (copy)` })
}

export const isGranted = (def: AgentDefinition): boolean => grants.get(def.id) === agentFingerprint(def)

export async function setGranted(def: AgentDefinition, on: boolean): Promise<void> {
  if (on) {
    const fingerprint = agentFingerprint(def)
    await invoke('set_agent_grant', { agentId: def.id, fingerprint })
    grants.set(def.id, fingerprint)
  } else {
    await invoke('clear_agent_grant', { agentId: def.id })
    grants.delete(def.id)
  }
  publish() // new snapshot so useAgents consumers re-read isGranted
}
