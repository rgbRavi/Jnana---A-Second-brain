// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Module store of agents: built-ins plus user agents persisted in SQLite, and
// their standing-approval grants. agents.ts's agentById reads from here.

import { invoke } from '../../ipc'
import { log } from '../../../lib/logger'
import { BUILTIN_AGENTS, type AgentDefinition } from './agents'
import { validateAgentDefinition } from './agentDefinition'
import { limitValue, listLimits } from './limits'
import { RUN_WITHOUT_ASKING, decide, pruneStalePermissions, forgetAgentPermissions, loadPermissions, setPermissionRows, permissionFingerprint } from './agentPermissions'

interface AgentRow { id: string; definition: string; createdAt: number; updatedAt: number }

let userAgents: AgentDefinition[] = []
let pluginAgents: AgentDefinition[] = []
let rowTimes = new Map<string, { createdAt: number; updatedAt: number }>()
// Lazy: agents.ts <-> agentStore.ts import each other, so BUILTIN_AGENTS is not safe at module eval.
let snapshot: AgentDefinition[] | null = null
const listeners = new Set<() => void>()

function publish() {
  snapshot = null
  listeners.forEach((l) => l())
}

const byName = (agents: AgentDefinition[]) => [...agents].sort((a, b) => a.name.localeCompare(b.name))
// This order is what `@Name` follows: built-in, then the user's, then a plugin's.
export const getAgents = (): AgentDefinition[] => (snapshot ??= [...BUILTIN_AGENTS, ...byName(userAgents), ...byName(pluginAgents)])
export function subscribeAgents(l: () => void): () => void {
  listeners.add(l)
  return () => void listeners.delete(l)
}

/** When a user agent was created / last saved; built-ins have none. */
export const agentTimes = (id: string) => rowTimes.get(id)

/** An agent a plugin ships: listed while the plugin runs, never saved. */
export function registerPluginAgent(def: AgentDefinition): () => void {
  pluginAgents = [...pluginAgents, def]
  publish()
  return () => {
    pluginAgents = pluginAgents.filter((a) => a !== def)
    publish()
  }
}

/** A plugin may have narrowed its limit's range since the agent was saved; that must not fail the agent. */
function clampPluginLimits(raw: unknown) {
  const limits = (raw as { limits?: Record<string, number> } | null)?.limits
  if (!limits) return
  for (const { id } of listLimits()) if (id.includes('.') && Number.isInteger(limits[id])) limits[id] = limitValue(limits, id)
}

export async function loadAgents(): Promise<void> {
  const [rows] = await Promise.all([invoke<AgentRow[]>('list_agents'), loadPermissions()])
  const next: AgentDefinition[] = []
  rowTimes = new Map()
  for (const row of rows) {
    let parsed: unknown
    try { parsed = JSON.parse(row.definition) } catch { parsed = null }
    clampPluginLimits(parsed)
    const v = validateAgentDefinition(parsed)
    if (!v.ok) {
      log.warn('Skipped an invalid agent definition', { id: row.id, errors: v.errors })
      continue
    }
    next.push({ ...v.def, id: row.id })
    rowTimes.set(row.id, { createdAt: row.createdAt, updatedAt: row.updatedAt })
  }
  userAgents = next
  publish()
}

export async function saveUserAgent(def: AgentDefinition): Promise<AgentDefinition> {
  if (BUILTIN_AGENTS.some((a) => a.id === def.id)) throw new Error("Built-in agents can't be edited. Duplicate it first.")
  if (pluginAgents.some((a) => a.id === def.id)) throw new Error("Plugin agents can't be edited. Duplicate it first.")
  const saved: AgentDefinition = { ...def, id: def.id || 'user:' + crypto.randomUUID(), source: 'user', version: 1 }
  const now = Date.now()
  const createdAt = rowTimes.get(saved.id)?.createdAt ?? now
  await invoke('save_agent', { agent: { id: saved.id, definition: JSON.stringify(saved), createdAt, updatedAt: now } })
  await pruneStalePermissions(saved)
  rowTimes.set(saved.id, { createdAt, updatedAt: now })
  userAgents = [...userAgents.filter((a) => a.id !== saved.id), saved]
  publish()
  return saved
}

export async function deleteUserAgent(id: string): Promise<void> {
  await invoke('delete_agent', { id })
  userAgents = userAgents.filter((a) => a.id !== id)
  rowTimes.delete(id)
  forgetAgentPermissions(id)
  publish()
}

export async function duplicateAgent(id: string): Promise<AgentDefinition> {
  const src = getAgents().find((a) => a.id === id)
  if (!src) throw new Error('Agent not found.')
  return saveUserAgent({ ...src, id: '', source: 'user', name: `${src.name} (copy)` })
}

export const isGranted = (def: AgentDefinition): boolean => decide(def, RUN_WITHOUT_ASKING) === 'allow'

export async function setGranted(def: AgentDefinition, on: boolean): Promise<void> {
  await setPermissionRows(def.id, RUN_WITHOUT_ASKING, on
    ? [{ target: '*', label: '', decision: 'allow', fingerprint: permissionFingerprint(def, RUN_WITHOUT_ASKING) }]
    : [])
  publish() // new snapshot so useAgents consumers re-read isGranted
}
