// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// One registry of agent limits. Jnana's own are registered below; plugins add theirs later.
// agentDefinition imports this, so it must not import toolRegistry at runtime.

import type { ToolEnv } from './toolRegistry'

export interface LimitPart {
  id: string
  label: string
  min: number
  max: number
  default: number
  source?: string
  /** the validator's words; default: `<label> must be a whole number from <min> to <max>.` */
  error?: string
  /** short form for the editor's summary line, e.g. n => `${n} searches` */
  format(n: number): string
}

const registry: LimitPart[] = []

export const findLimit = (id: string): LimitPart | undefined => registry.find((l) => l.id === id)

export const listLimits = (): LimitPart[] => [...registry]

export function registerLimit(p: LimitPart): () => void {
  if (findLimit(p.id)) throw new Error(`Limit already registered: ${p.id}`)
  registry.push(p)
  return () => {
    const i = registry.indexOf(p)
    if (i >= 0) registry.splice(i, 1)
  }
}

/** The saved value clamped to the range, else the default; 0 for an unknown id. */
export function limitValue(limits: Record<string, number | undefined> | undefined, id: string): number {
  const p = findLimit(id)
  if (!p) return 0
  const v = limits?.[id]
  return typeof v === 'number' ? Math.min(p.max, Math.max(p.min, v)) : p.default
}

/** Counts one use against the run's limit; false once it is spent. */
export function takeBudget(env: Pick<ToolEnv, 'limits' | 'used'>, id: string): boolean {
  const used = (env.used ??= new Map())
  const n = used.get(id) ?? 0
  if (n >= limitValue(env.limits, id)) return false
  used.set(id, n + 1)
  return true
}

const jnana = (id: string, label: string, min: number, max: number, def: number, format: LimitPart['format'], error?: string) =>
  void registerLimit({ id, label, min, max, default: def, format, error })

// The order here is the order of the editor's sliders and the validator's errors.
jnana('maxSteps', 'Max steps', 1, 100, 20, (n) => `${n} steps`)
jnana('maxNotes', 'Max notes', 1, 50, 12, (n) => `${n} notes`)
jnana('maxSearches', 'Max web searches', 1, 50, 5, (n) => `${n} searches`)
jnana('maxReads', 'Max page reads', 1, 100, 10, (n) => `${n} reads`)
jnana('maxAgentStarts', 'Max agents started', 1, 10, 3, (n) => `${n} agents`)
jnana('maxFileMB', 'Max file size', 1, 50, 5, (n) => `${n} MB files`, 'Max file size must be a whole number from 1 to 50 MB.')
jnana('maxChanges', 'Max changes', 1, 100, 20, (n) => `${n} changes`)
jnana('maxAutoStarts', 'Max automatic starts a day', 1, 50, 5, (n) => `${n} automatic starts a day`)
