// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Pure helpers for user-authored agent definitions: validation, export/import
// file format, grant fingerprint, and the tool catalogue the editor offers.

import type { AgentDefinition } from './agents'
import { NATIVE_TOOLS } from './tools'
import { createWebToolState, makeWebTools } from './webTools'

export type DefinitionResult = { ok: true; def: AgentDefinition } | { ok: false; errors: string[] }

const WRITE_TOOLS = new Set(['create_note', 'append_to_note', 'set_note_tags', 'link_notes'])
// Named agents never get these in v1 (see backgroundTools.ts).
const UNAVAILABLE = new Set(['append_to_note', 'set_note_tags', 'link_notes'])

export const AGENT_TOOL_CATALOGUE: { name: string; description: string; writes: boolean; available: boolean }[] = [
  ...NATIVE_TOOLS,
  ...makeWebTools(createWebToolState([], 0), 0),
].map((t) => ({
  name: t.def.name,
  description: t.def.description,
  writes: WRITE_TOOLS.has(t.def.name),
  available: !UNAVAILABLE.has(t.def.name),
}))

const isInt = (n: unknown, lo: number, hi: number): n is number => Number.isInteger(n) && (n as number) >= lo && (n as number) <= hi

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
  if (r.output === 'changes' || r.output === 'files') errors.push("Changes and files outputs aren't available yet.")
  else if (r.output !== 'answer' && r.output !== 'notes') errors.push('Output must be "answer" or "notes".')
  if (errors.length) return { ok: false, errors }
  const def: AgentDefinition = {
    id: typeof r.id === 'string' ? r.id : '',
    version: 1,
    source: 'user',
    name,
    icon: typeof r.icon === 'string' && r.icon ? r.icon : 'Bot',
    description: typeof r.description === 'string' ? r.description : '',
    instructions: r.instructions,
    tools: r.tools,
    scope: 'optional',
    output: r.output,
    runs: ['chat', 'background'],
    limits: { maxSteps: lim.maxSteps },
  }
  for (const k of ['maxNotes', 'maxSearches', 'maxReads'] as const) if (lim[k] !== undefined) def.limits[k] = lim[k]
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
  return validateAgentDefinition(raw)
}

/** What a standing approval covers: tools and limits. Editing either voids the grant. */
export const agentFingerprint = (def: AgentDefinition): string =>
  JSON.stringify([[...def.tools].sort(), def.limits.maxSteps, def.limits.maxNotes ?? null, def.limits.maxSearches ?? null, def.limits.maxReads ?? null])
