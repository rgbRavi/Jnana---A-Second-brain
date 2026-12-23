// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Per-agent permission decisions. A row only counts while its fingerprint matches the
// agent's current definition, so editing what an agent can do quietly voids old answers.

import { invoke } from '../../ipc'
import type { AgentDefinition } from './agents'
import { agentFingerprint } from './agentDefinition'
import { findTool } from './toolRegistry'
import { findPermission } from './permissions'

export type Decision = 'ask' | 'allow' | 'refuse'
export interface PermissionRow { target: string; label: string; decision: Decision; fingerprint: string }
interface WireRow extends PermissionRow { agentId: string; permissionId: string }

export const RUN_WITHOUT_ASKING = 'jnana.runWithoutAsking'

const rows = new Map<string, PermissionRow[]>() // `${agentId}\u0000${permissionId}`
const listeners = new Set<() => void>()
const key = (agentId: string, permissionId: string) => `${agentId}\u0000${permissionId}`
const notify = () => listeners.forEach((l) => l())

export async function loadPermissions(): Promise<void> {
  const all = await invoke<WireRow[]>('list_agent_permissions')
  rows.clear()
  for (const r of all) {
    const k = key(r.agentId, r.permissionId)
    rows.set(k, [...(rows.get(k) ?? []), { target: r.target, label: r.label, decision: r.decision, fingerprint: r.fingerprint }])
  }
  notify()
}

/** All stored rows for one permission, stale ones included. */
export const permissionRows = (agentId: string, permissionId: string): PermissionRow[] =>
  rows.get(key(agentId, permissionId)) ?? []

/** A plugin's permission that isn't registered has no action text, so its stored answers can't be judged. */
const unjudged = (permissionId: string) => !permissionId.startsWith('jnana.') && !findPermission(permissionId)

/** Run-without-asking covers tools and limits; any other permission covers the tools that need it,
 *  plus what a plugin update could rewrite unseen: its agent's instructions and its permission's action.
 *  Neither applies to a user's or built-in agent on a `jnana.` permission, whose fingerprint must not change. */
export function permissionFingerprint(def: AgentDefinition, permissionId: string): string {
  if (permissionId === RUN_WITHOUT_ASKING) return agentFingerprint(def)
  const covered = def.tools.filter((t) => findTool(t)?.permissions?.some((p) => p.id === permissionId)).sort()
  const tools = covered.join(',')
  // A form-made tool can be edited without the agent changing.
  const revisions = covered.map((t) => findTool(t)?.revision).filter(Boolean)
  const rewritable = [
    ...(def.source?.startsWith('plugin:') ? [{ instructions: def.instructions }] : []),
    ...(permissionId.startsWith('jnana.') ? [] : [{ action: findPermission(permissionId)?.describe() }]),
    ...(revisions.length ? [{ revisions }] : []),
  ]
  return rewritable.length ? JSON.stringify([tools, ...rewritable]) : tools
}

export function decide(
  def: AgentDefinition,
  permissionId: string,
  target?: string,
  matches: (target: string, entry: string) => boolean = (a, b) => a === b,
): Decision {
  if (unjudged(permissionId)) return 'ask'
  const fp = permissionFingerprint(def, permissionId)
  const live = permissionRows(def.id, permissionId).filter((r) => r.fingerprint === fp)
  const all = live.find((r) => r.target === '*')?.decision ?? 'ask'
  if (target === undefined) return all
  // The most specific entry wins: `C:/Work/Secrets: ask` beats `C:/Work: allow` for a file in Secrets.
  const named = live.filter((r) => r.target !== '*' && matches(target, r.target))
  return named.sort((a, b) => b.target.length - a.target.length)[0]?.decision ?? all
}

export async function setPermissionRows(agentId: string, permissionId: string, next: PermissionRow[]): Promise<void> {
  await invoke('set_agent_permissions', { agentId, permissionId, rows: next })
  if (next.length) rows.set(key(agentId, permissionId), next)
  else rows.delete(key(agentId, permissionId))
  notify()
}

/** After an edit, drop rows whose fingerprint no longer matches, so changing back can't revive them. */
export async function pruneStalePermissions(def: AgentDefinition): Promise<void> {
  const prefix = def.id + '\u0000'
  for (const k of [...rows.keys()].filter((k) => k.startsWith(prefix))) {
    const permissionId = k.slice(prefix.length)
    if (unjudged(permissionId)) continue // its plugin may only be off, or not loaded yet
    const all = rows.get(k) ?? []
    const fp = permissionFingerprint(def, permissionId)
    const live = all.filter((r) => r.fingerprint === fp)
    if (live.length !== all.length) await setPermissionRows(def.id, permissionId, live)
  }
}

/** Drop a deleted agent's rows from memory (Rust already deleted them). */
export function forgetAgentPermissions(agentId: string): void {
  for (const k of [...rows.keys()]) if (k.startsWith(agentId + '\u0000')) rows.delete(k)
  notify()
}

/** A permission's tool was changed: drop every agent's answers about it. */
export async function dropPermission(permissionId: string): Promise<void> {
  for (const k of [...rows.keys()]) {
    const [agentId, id] = k.split('\u0000')
    if (id === permissionId) await setPermissionRows(agentId, id, [])
  }
}

/** Drop a deleted tool's rows from memory (Rust already deleted them). */
export function forgetPermission(permissionId: string): void {
  for (const k of [...rows.keys()]) if (k.endsWith('\u0000' + permissionId)) rows.delete(k)
  notify()
}

/** Uninstall: drop every answer about this plugin's agents and permissions, so a reinstall starts at Ask. */
export async function forgetPluginPermissions(pluginId: string): Promise<void> {
  // `<pluginId>.<localId>`, and a local id has no dots: `com.acme` never takes `com.acme.tools`'s rows.
  const prefix = pluginId + '.'
  const theirs = (id: string) => !prefix.startsWith('jnana.') && id.startsWith(prefix) && !id.slice(prefix.length).includes('.')
  await loadPermissions() // nothing may have loaded them yet
  for (const k of [...rows.keys()]) {
    const [agentId, permissionId] = k.split('\u0000')
    if (theirs(agentId) || theirs(permissionId)) await setPermissionRows(agentId, permissionId, [])
  }
}

export function subscribePermissions(l: () => void): () => void {
  listeners.add(l)
  return () => void listeners.delete(l)
}
