// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Answers kept with a note made from a template.

import { invoke } from '../ipc'
import { eventBus } from '../../lib/eventBus'
import { log } from '../../lib/logger'
import { serializeCsv } from '../table'
import { isHiddenKey } from './periodic'
import { isBlank, isTable, tableGrid } from './tableAnswer'
import { getTemplates, rewritingAnswers } from './templateStore'
import { RESERVED_KEYS, type Answers } from './template'

export interface NoteFields { noteId: string; templateId: string; answers: Answers }

/** Unreadable answers count as none, so nothing is written over them by mistake. */
function readable(row: NoteFields): boolean {
  const ok = !!row.answers && typeof row.answers === 'object' && !Array.isArray(row.answers)
  if (!ok) log.warn("Couldn't read a note's template answers", { noteId: row.noteId })
  return ok
}

export async function getNoteFields(noteId: string): Promise<NoteFields | null> {
  const row = await invoke<NoteFields | null>('get_note_fields', { noteId })
  return row && readable(row) ? row : null
}

export async function listNoteFields(): Promise<NoteFields[]> {
  return (await invoke<NoteFields[]>('list_note_fields')).filter(readable)
}

export async function setNoteFields(f: NoteFields): Promise<void> {
  await invoke('set_note_fields', { noteId: f.noteId, templateId: f.templateId, answers: f.answers })
  eventBus.emit('note:fields-changed', { noteId: f.noteId })
}

export type ExportFields = { template?: string; values: [string, string | number][] }

export const referencesNotes = (rows: NoteFields[]): boolean =>
  rows.some((r) => Object.values(r.answers).some((v) => typeof v === 'object' && !!v && 'noteId' in v))

/** For frontmatter. A note answer is `[[current title]]`, a file its name; the template name is left out once deleted. */
export function exportFields(f: NoteFields, titleOf: (id: string) => string | undefined): ExportFields {
  const values = Object.entries(f.answers).flatMap(([key, v]): [string, string | number][] => {
    // Keys come from the database: only plain ones may become YAML keys.
    if (!/^\w+$/.test(key) || isHiddenKey(key) || RESERVED_KEYS.includes(key)) return []
    if (typeof v === 'string' || typeof v === 'number') return [[key, v]]
    if (isTable(v)) return isBlank(v) ? [] : [[key, serializeCsv(tableGrid(v))]]
    if (v && 'noteId' in v) return [[key, `[[${titleOf(v.noteId) ?? v.title}]]`]]
    return v && 'name' in v ? [[key, v.name]] : []
  })
  return { template: getTemplates().find((t) => t.id === f.templateId)?.name, values }
}

export const countFieldAnswers = (templateId: string, keys: string[]): Promise<number> =>
  invoke<number>('count_field_answers', { templateId, keys })

export const removeFieldAnswers = (templateId: string, keys: string[]): Promise<void> =>
  rewritingAnswers(templateId, keys.map((k) => [k, null]), () => invoke('remove_field_answers', { templateId, keys }))
