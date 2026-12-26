// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Placeholders plugins add. They are called before a note is rendered, with only
// the text after the colon and the time.

import { pluginLog } from '../../lib/pluginLog'
import { toast } from '../../lib/toast'
import { placeholderCalls } from './render'
import { KEY_PATTERN, LIMITS, RESERVED_KEYS, type NoteTemplate } from './template'

export interface PluginPlaceholder {
  name: string // KEY_PATTERN, not in RESERVED_KEYS
  label: string // 1 to 60 characters, shown in the template editor
  run: (text: string, info: { now: number }) => string | Promise<string>
}
/** By `name` or `name:text`. */
export type Resolved = Record<string, string>

const MAX_PER_PLUGIN = 10
const MAX_CALLS = 20
const TIMEOUT_MS = 5000
const MAX_RESULT = 5000

const registered = new Map<string, PluginPlaceholder & { pluginId: string }>()
let snapshot: { name: string; label: string }[] | null = null
const listeners = new Set<() => void>()

function publish() {
  snapshot = null
  listeners.forEach((l) => l())
}

/** Null when stored, or why not. */
export function registerPlaceholder(pluginId: string, p: PluginPlaceholder): string | null {
  const { name, label, run } = (p ?? {}) as PluginPlaceholder
  if (typeof name !== 'string' || !KEY_PATTERN.test(name)) return 'The name must start with a letter and use only a-z, 0-9 and _ (40 at most).'
  if (RESERVED_KEYS.includes(name)) return `"${name}" is reserved.`
  if (typeof label !== 'string' || !label.trim() || label.length > LIMITS.label) return `The label must be 1 to ${LIMITS.label} characters.`
  if (typeof run !== 'function') return 'It has no run function.'
  const taken = registered.get(name)
  if (taken && taken.pluginId !== pluginId) return `Another plugin already has {{${name}}}.`
  if (!taken && [...registered.values()].filter((x) => x.pluginId === pluginId).length >= MAX_PER_PLUGIN) {
    return `A plugin can add ${MAX_PER_PLUGIN} placeholders at most.`
  }
  registered.set(name, { pluginId, name, label: label.trim(), run })
  publish()
  return null
}

export function unregisterPlaceholders(pluginId: string): void {
  for (const [name, p] of registered) if (p.pluginId === pluginId) registered.delete(name)
  publish()
}

/** Stable between changes. */
export const listPlaceholders = (): { name: string; label: string }[] =>
  (snapshot ??= [...registered.values()].map(({ name, label }) => ({ name, label })))

export function subscribePlaceholders(l: () => void): () => void {
  listeners.add(l)
  return () => void listeners.delete(l)
}

async function call(p: PluginPlaceholder & { pluginId: string }, text: string, now: number): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const out: unknown = await Promise.race([
      // A synchronous throw becomes a rejection too.
      new Promise((resolve) => resolve(p.run(text, { now }))),
      new Promise((_, reject) => { timer = setTimeout(reject, TIMEOUT_MS) }),
    ])
    if (typeof out === 'string') return out.slice(0, MAX_RESULT).replace(/\r\n/g, '\n')
  } catch {
    // The error may quote the text, so only the name is logged.
  } finally {
    clearTimeout(timer)
  }
  pluginLog('warn', `Placeholder {{${p.name}}} failed`, p.pluginId)
  return null
}

/** One message for the placeholders that were left as written. */
export function reportUnfilled(failed: string[]): void {
  if (failed.length) toast.error(`A plugin couldn't fill ${failed.map((name) => `{{${name}}}`).join(', ')}, so it was left as written.`)
}

/** Each distinct call of the title and body, once. Never rejects. */
export async function resolvePlaceholders(t: Pick<NoteTemplate, 'fields' | 'title' | 'body'>, now: Date): Promise<{ values: Resolved; failed: string[] }> {
  const fields = new Set(t.fields.map((f) => f.key))
  const values: Resolved = {}
  const failed = new Set<string>()
  const calls = placeholderCalls(`${t.title}\n${t.body}`).filter((c) => !fields.has(c.name) && registered.has(c.name))
  for (const c of calls.slice(MAX_CALLS)) failed.add(c.name)
  await Promise.all(
    calls.slice(0, MAX_CALLS).map(async ({ name, text }) => {
      const out = await call(registered.get(name)!, text, now.getTime())
      if (out === null) failed.add(name)
      else values[text ? `${name}:${text}` : name] = out
    }),
  )
  return { values, failed: [...failed] }
}
