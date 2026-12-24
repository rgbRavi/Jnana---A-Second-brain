// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Module store of note templates: built-ins plus rows saved in SQLite. A saved
// row with a built-in's id replaces it.

import { invoke } from '../ipc'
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

/** Built-ins in pack order, then the user's by name. */
export const getTemplates = (): NoteTemplate[] =>
  (snapshot ??= [
    ...BUILTIN_TEMPLATES.map((t) => saved.get(t.id) ?? t),
    ...[...saved.values()].filter((t) => !isBuiltin(t.id)).sort((a, b) => a.name.localeCompare(b.name)),
  ])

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

/** `renames` are [old key, new key]; saved answers move with them. */
export async function saveTemplate(t: NoteTemplate, renames: [string, string][] = []): Promise<NoteTemplate> {
  const id = t.id || 'user:' + crypto.randomUUID()
  const v = validateTemplate({ ...t, id, source: isBuiltin(id) ? 'builtin' : 'user' })
  if (!v.ok) throw new Error(v.errors.join(' '))
  const now = Date.now()
  const created = createdAt.get(id) ?? now
  await invoke('save_note_template', {
    template: { id, definition: JSON.stringify(v.template), createdAt: created, updatedAt: now },
    renames,
  })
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
