// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Answers kept with a note made from a template.

import { invoke } from '../ipc'
import { eventBus } from '../../lib/eventBus'
import { log } from '../../lib/logger'
import type { Answers } from './template'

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

export const countFieldAnswers = (templateId: string, keys: string[]): Promise<number> =>
  invoke<number>('count_field_answers', { templateId, keys })

export const removeFieldAnswers = (templateId: string, keys: string[]): Promise<void> =>
  invoke('remove_field_answers', { templateId, keys })
