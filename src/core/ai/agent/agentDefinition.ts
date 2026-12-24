// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Pure helpers for user-authored agent definitions: validation, export/import
// file format, grant fingerprint.

import type { AgentDefinition } from './agents'
import { findLimit, listLimits } from './limits'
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

const MAX_EXTRAS_CHARS = 8000

/** Plugins' settings with everything that isn't a plain value removed; undefined when nothing is left. */
function cleanExtras(raw: unknown, errors: string[]): AgentDefinition['extras'] {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const out = Object.entries(raw).flatMap(([plugin, values]) => {
    if (!values || typeof values !== 'object' || Array.isArray(values)) return []
    const kept = Object.entries(values).filter(([, v]) => typeof v === 'string' || typeof v === 'boolean' || Number.isFinite(v))
    if (!kept.length) return []
    const clean = Object.fromEntries(kept) as Record<string, string | number | boolean>
    if (JSON.stringify(clean).length > MAX_EXTRAS_CHARS) errors.push(`Settings for ${plugin} are too long.`)
    return [[plugin, clean] as const]
  })
  return out.length ? Object.fromEntries(out) : undefined
}

/** A list of part ids, without duplicates; ids nobody has registered are kept (their plugin may be off). */
function idList(raw: unknown, notAList: string, tooMany: string, errors: string[]): string[] | undefined {
  if (raw === undefined) return undefined
  if (!Array.isArray(raw) || !raw.every((x) => typeof x === 'string')) {
    errors.push(notAList)
    return undefined
  }
  const ids = [...new Set(raw as string[])]
  if (ids.length > 5) errors.push(tooMany)
  return ids.length ? ids : undefined
}

/** Limits newer than the fingerprint's fixed slots: plugin ones and automatic starts. */
const isAddedLimit = (id: string) => id.includes('.') || id === 'maxAutoStarts'

/** For definitions a model wrote: only the user adds context, triggers, plugin settings, a template or these limits. */
export function withoutUserParts(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return raw
  const { context: _c, triggers: _t, extras: _e, template: _p, ...rest } = raw as Record<string, unknown>
  if (rest.limits && typeof rest.limits === 'object') rest.limits = Object.fromEntries(Object.entries(rest.limits).filter(([k]) => !isAddedLimit(k)))
  return rest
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
  for (const p of listLimits()) {
    const v = lim[p.id]
    if (v === undefined && p.id !== 'maxSteps') continue
    if (!isInt(v, p.min, p.max)) errors.push(p.error ?? `${p.label} must be a whole number from ${p.min} to ${p.max}.`)
  }
  if (r.outputs !== undefined) {
    if (!Array.isArray(r.outputs) || !r.outputs.every((o: unknown) => typeof o === 'string')) errors.push('Outputs must be a list of output ids.')
  } else if (r.output === 'changes' || r.output === 'files') errors.push("Changes and files outputs aren't available yet.")
  else if (r.output !== 'answer' && r.output !== 'notes') errors.push('Output must be "answer" or "notes".')
  const context = idList(r.context, 'Context must be a list of context ids.', 'Pick at most 5 things to read first.', errors)
  const triggers = idList(r.triggers, 'Triggers must be a list of trigger ids.', 'Pick at most 5 ways to start.', errors)
  const extras = cleanExtras(r.extras, errors)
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
  for (const { id } of listLimits()) if (lim[id] !== undefined) def.limits[id] = lim[id]
  // A plugin's limit (dotted id) outlives its plugin being off.
  for (const [k, v] of Object.entries(lim)) if (k.includes('.') && !findLimit(k) && Number.isInteger(v)) def.limits[k] = v as number
  if (typeof r.model === 'string' && r.model) def.model = r.model
  if (typeof r.template === 'string' && r.template) def.template = r.template
  if (context) def.context = context
  if (triggers) def.triggers = triggers
  if (extras) def.extras = extras
  return { ok: true, def }
}

export function exportAgentFile(def: AgentDefinition): string {
  const { id: _id, source: _source, template, ...rest } = def
  // A user's own template id means nothing in another library.
  return JSON.stringify(template?.startsWith('user:') ? rest : { ...rest, template }, null, 2)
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

/** The added limits in use, sorted by id. */
const addedLimits = (limits: AgentDefinition['limits']) =>
  Object.entries(limits)
    .filter(([k, v]) => isAddedLimit(k) && v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : 1))

const byKey = <T>(o: Record<string, T>): [string, T][] => Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1))

/** The newer parts that are in use, as one object; nothing when none is, which keeps older fingerprints as they were. */
function addedParts(def: AgentDefinition): object[] {
  const limits = addedLimits(def.limits)
  const parts = {
    ...(limits.length && { limits }),
    ...(def.context?.length && { context: def.context }),
    ...(def.triggers?.length && { triggers: def.triggers }),
    ...(def.extras && Object.keys(def.extras).length && { extras: byKey(def.extras).map(([plugin, values]) => [plugin, byKey(values)]) }),
  }
  return Object.keys(parts).length ? [parts] : []
}

/** What a standing approval covers: tools, limits, context, triggers, plugin settings, and a plugin agent's instructions. Changing any voids the grant. */
// maxAgentStarts, maxFileMB and maxChanges are appended only when set, so grants saved before them keep their fingerprint.
export const agentFingerprint = (def: AgentDefinition): string =>
  JSON.stringify([[...def.tools].sort(), def.limits.maxSteps, def.limits.maxNotes ?? null, def.limits.maxSearches ?? null, def.limits.maxReads ?? null,
    ...(def.limits.maxAgentStarts !== undefined ? [def.limits.maxAgentStarts] : []),
    ...(def.limits.maxFileMB !== undefined ? [{ maxFileMB: def.limits.maxFileMB }] : []),
    ...(def.limits.maxChanges !== undefined ? [{ maxChanges: def.limits.maxChanges }] : []),
    // A plugin update can rewrite its agent without the user seeing it.
    ...(def.source?.startsWith('plugin:') ? [{ instructions: def.instructions }] : []),
    // New parts share one last object, present only when one of them is non-empty.
    ...addedParts(def)])
