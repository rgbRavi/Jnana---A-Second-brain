// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Pure helpers for user-authored agent definitions: validation, export/import
// file format, grant fingerprint.

import type { AgentDefinition } from './agents'
import { findOutput, listOutputs } from './outputRegistry'

export type DefinitionResult = { ok: true; def: AgentDefinition } | { ok: false; errors: string[] }

const isInt = (n: unknown, lo: number, hi: number): n is number => Number.isInteger(n) && (n as number) >= lo && (n as number) <= hi

/** Keeps outputs and tools in step. No `outputs` (legacy agent): outputs are whatever its tools already make, and the
 *  tools stay as they are — loading must never grant a tool. Otherwise outputs win: a registered output tool not in
 *  outputs is dropped, a listed output's missing tool is appended. */
export function normaliseOutputs(raw: { outputs?: unknown; tools: string[] }): { outputs: string[]; tools: string[] } {
  if (!Array.isArray(raw.outputs)) return { outputs: listOutputs().filter((o) => raw.tools.includes(o.tool)).map((o) => o.id), tools: raw.tools }
  const outputs = [...new Set(raw.outputs as string[])]
  const outTools = new Set(listOutputs().map((o) => o.tool))
  const wanted = outputs.map((id) => findOutput(id)?.tool).filter((t): t is string => !!t)
  const tools = raw.tools.filter((t) => !outTools.has(t) || wanted.includes(t))
  for (const t of wanted) if (!tools.includes(t)) tools.push(t)
  return { outputs, tools }
}

export function validateAgentDefinition(raw: unknown): DefinitionResult {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, any>
  const errors: string[] = []
  const name = typeof r.name === 'string' ? r.name.trim() : ''
  if (!name) errors.push('Name is required.')
  else if (name.length > 60) errors.push('Name must be 60 characters or fewer.')
  if (typeof r.instructions !== 'string' || !r.instructions.trim()) errors.push('Instructions are required.')
  if (!Array.isArray(r.tools) || !r.tools.every((t: unknown) => typeof t === 'string')) errors.push('Tools must be a list of tool names.')
  const lim = r.limits && typeof r.limits === 'object' ? r.limits : {}
  if (!isInt(lim.maxSteps, 1, 100)) errors.push('Max steps must be a whole number from 1 to 100.')
  if (lim.maxNotes !== undefined && !isInt(lim.maxNotes, 1, 50)) errors.push('Max notes must be a whole number from 1 to 50.')
  if (lim.maxSearches !== undefined && !isInt(lim.maxSearches, 1, 50)) errors.push('Max web searches must be a whole number from 1 to 50.')
  if (lim.maxReads !== undefined && !isInt(lim.maxReads, 1, 100)) errors.push('Max page reads must be a whole number from 1 to 100.')
  if (lim.maxAgentStarts !== undefined && !isInt(lim.maxAgentStarts, 1, 10)) errors.push('Max agents started must be a whole number from 1 to 10.')
  if (lim.maxFileMB !== undefined && !isInt(lim.maxFileMB, 1, 50)) errors.push('Max file size must be a whole number from 1 to 50 MB.')
  if (r.outputs !== undefined) {
    if (!Array.isArray(r.outputs) || !r.outputs.every((o: unknown) => typeof o === 'string')) errors.push('Outputs must be a list of output ids.')
  } else if (r.output === 'changes' || r.output === 'files') errors.push("Changes and files outputs aren't available yet.")
  else if (r.output !== 'answer' && r.output !== 'notes') errors.push('Output must be "answer" or "notes".')
  if (errors.length) return { ok: false, errors }
  const norm = normaliseOutputs({ outputs: r.outputs, tools: r.tools })
  const def: AgentDefinition = {
    id: typeof r.id === 'string' ? r.id : '',
    version: 1,
    source: 'user',
    name,
    icon: typeof r.icon === 'string' && r.icon ? r.icon : 'Bot',
    description: typeof r.description === 'string' ? r.description : '',
    instructions: r.instructions,
    tools: norm.tools,
    scope: 'optional',
    outputs: norm.outputs,
    runs: ['chat', 'background'],
    limits: { maxSteps: lim.maxSteps },
  }
  for (const k of ['maxNotes', 'maxSearches', 'maxReads', 'maxAgentStarts', 'maxFileMB'] as const) if (lim[k] !== undefined) def.limits[k] = lim[k]
  if (typeof r.model === 'string' && r.model) def.model = r.model
  if (typeof r.template === 'string' && r.template) def.template = r.template
  return { ok: true, def }
}

export function exportAgentFile(def: AgentDefinition): string {
  const { id: _id, source: _source, ...rest } = def
  return JSON.stringify(rest, null, 2)
}

export function parseAgentFile(text: string): DefinitionResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, errors: ["This file isn't an agent definition (not valid JSON)."] }
  }
  const r = validateAgentDefinition(raw)
  // An import always makes a new agent: a file naming an id must never overwrite (or take the permissions of) an existing one.
  return r.ok ? { ok: true, def: { ...r.def, id: '' } } : r
}

/** What a standing approval covers: tools and limits, and a plugin agent's instructions. Changing any voids the grant. */
// maxAgentStarts and maxFileMB are appended only when set, so grants saved before them keep their fingerprint.
export const agentFingerprint = (def: AgentDefinition): string =>
  JSON.stringify([[...def.tools].sort(), def.limits.maxSteps, def.limits.maxNotes ?? null, def.limits.maxSearches ?? null, def.limits.maxReads ?? null,
    ...(def.limits.maxAgentStarts !== undefined ? [def.limits.maxAgentStarts] : []),
    ...(def.limits.maxFileMB !== undefined ? [{ maxFileMB: def.limits.maxFileMB }] : []),
    // A plugin update can rewrite its agent without the user seeing it.
    ...(def.source?.startsWith('plugin:') ? [{ instructions: def.instructions }] : [])])
