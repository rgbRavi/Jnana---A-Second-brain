// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Module store of note templates: built-ins plus rows saved in SQLite. A saved
// row with a built-in's id replaces it.

import { invoke } from '../ipc'
import { eventBus } from '../../lib/eventBus'
import { log } from '../../lib/logger'
import { BUILTIN_TEMPLATES } from './builtins'
import { validateTemplate, type NoteTemplate } from './template'

interface TemplateRow { id: string; definition: string; createdAt: number; updatedAt: number }

let saved = new Map<string, NoteTemplate>()
let createdAt = new Map<string, number>()
let snapshot: NoteTemplate[] | null = null
const listeners = new Set<() => void>()

function publish() {
  snapshot = null
  listeners.forEach((l) => l())
}

const isBuiltin = (id: string) => BUILTIN_TEMPLATES.some((t) => t.id === id)

const byName = (a: NoteTemplate, b: NoteTemplate) => a.name.localeCompare(b.name)

/** Built-ins in pack order, then the user's by name, then plugins' by name. */
export const getTemplates = (): NoteTemplate[] =>
  (snapshot ??= [
    ...BUILTIN_TEMPLATES.map((t) => saved.get(t.id) ?? t),
    ...[...saved.values()].filter((t) => !isBuiltin(t.id)).sort(byName),
    ...[...fromPlugins.values()].flatMap((m) => [...m.values()]).sort(byName),
  ])

export const MAX_PLUGIN_TEMPLATES = 20
/** Held in memory only: a plugin registers its templates each time it loads. */
const fromPlugins = new Map<string, Map<string, NoteTemplate>>()

/** Null when stored, or why it was refused. The same id again replaces it. */
export function registerPluginTemplate(pluginId: string, raw: unknown): string | null {
  const id = (raw as { id?: unknown } | null)?.id
  if (typeof id !== 'string' || !/^[\w.:-]{1,64}$/.test(id)) return 'The id must be 1 to 64 letters, digits, _ . : or -.'
  const v = validateTemplate(raw)
  if (!v.ok) return v.errors.join(' ')
  const own = fromPlugins.get(pluginId) ?? new Map<string, NoteTemplate>()
  if (!own.has(id) && own.size >= MAX_PLUGIN_TEMPLATES) return `A plugin can add ${MAX_PLUGIN_TEMPLATES} templates at most.`
  // Set after validating, so no data can claim to come from a plugin.
  own.set(id, { ...v.template, id: `plugin:${pluginId}:${id}`, source: `plugin:${pluginId}` })
  fromPlugins.set(pluginId, own)
  publish()
  return null
}

export function unregisterPluginTemplates(pluginId: string): void {
  if (fromPlugins.delete(pluginId)) publish()
}

export function subscribeTemplates(l: () => void): () => void {
  listeners.add(l)
  return () => void listeners.delete(l)
}

/** A built-in the user has edited. */
export const isChanged = (id: string): boolean => isBuiltin(id) && saved.has(id)

export async function loadTemplates(): Promise<void> {
  const rows = await invoke<TemplateRow[]>('list_note_templates')
  const next = new Map<string, NoteTemplate>()
  createdAt = new Map()
  for (const row of rows) {
    let parsed: unknown
    try { parsed = JSON.parse(row.definition) } catch { parsed = null }
    const v = validateTemplate(parsed)
    if (!v.ok) {
      // Id only: the errors can quote field labels.
      log.warn('Skipped an invalid note template', { id: row.id })
      continue
    }
    next.set(row.id, { ...v.template, id: row.id, source: isBuiltin(row.id) ? 'builtin' : 'user' })
    createdAt.set(row.id, row.createdAt)
  }
  saved = next
  publish()
}

/** Old key to new key, or null when its answers are removed. */
export type AnswerMoves = [string, string | null][]

/**
 * Wraps a write that moves or removes saved answers. Announced before the write,
 * so a view holding answers can stop writing its old copy until `done`.
 */
export async function rewritingAnswers<T>(templateId: string, moves: AnswerMoves, write: () => Promise<T>): Promise<T> {
  let finish!: (ok: boolean) => void
  const done = new Promise<boolean>((resolve) => { finish = resolve })
  eventBus.emit('note:fields-rewriting', { templateId, moves, done })
  let ok = false
  try {
    const result = await write()
    ok = true
    return result
  } finally {
    finish(ok)
  }
}

/** `renames` are [old key, new key]; saved answers move with them. */
export async function saveTemplate(t: NoteTemplate, renames: [string, string][] = []): Promise<NoteTemplate> {
  const id = t.id || 'user:' + crypto.randomUUID()
  if (id.startsWith('plugin:')) throw new Error("A plugin's template can't be changed. Duplicate it first.")
  const v = validateTemplate({ ...t, id, source: isBuiltin(id) ? 'builtin' : 'user' })
  if (!v.ok) throw new Error(v.errors.join(' '))
  const now = Date.now()
  const created = createdAt.get(id) ?? now
  const write = () => invoke('save_note_template', {
    template: { id, definition: JSON.stringify(v.template), createdAt: created, updatedAt: now },
    renames,
  })
  await (renames.length ? rewritingAnswers(id, renames, write) : write())
  createdAt.set(id, created)
  saved.set(id, v.template)
  publish()
  return v.template
}

/** For a built-in this puts the default back. */
export async function deleteTemplate(id: string): Promise<void> {
  await invoke('delete_note_template', { id })
  saved.delete(id)
  createdAt.delete(id)
  publish()
}
