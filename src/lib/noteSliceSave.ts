// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// The one write path for edits made through a note embed (section / block).

import { getNotesApi } from './notesBridge'
import { findSlice, replaceSlice } from '../core/markdown/noteSlices'
import type { LinkPart } from '../core/markdown/wikilinks'

type SaveResult = 'saved' | 'not-found' | 'no-note'

/** Replace the slice's text in the note's CURRENT content. Throws if the write fails. */
export async function saveNoteSlice(
  noteId: string,
  part: LinkPart | undefined,
  newText: string,
): Promise<SaveResult> {
  const api = getNotesApi()
  const note = api?.notes.find((n) => n.id === noteId)
  if (!api || !note) return 'no-note'
  if (note.kind) return 'not-found' // typed notes hold JSON, not markdown
  const next = replaceSlice(note.content, part, newText)
  if (next === null) return 'not-found'
  if (next === note.content) return 'saved'
  await api.update(noteId, note.title, next)
  return 'saved'
}

const TASK = /^(\s*(?:[-*+]|\d+[.)])\s+)\[( |x|X)\]/

/** Flip the taskIndex-th (0-based) checkbox inside the slice. */
export async function toggleTask(
  noteId: string,
  part: LinkPart | undefined,
  taskIndex: number,
): Promise<SaveResult> {
  const note = getNotesApi()?.notes.find((n) => n.id === noteId)
  if (!note) return 'no-note'
  if (note.kind) return 'not-found'
  const slice = findSlice(note.content, part)
  if (!slice) return 'not-found'
  let seen = -1
  let hit = false
  let fenced = false
  const text = note.content.slice(slice.editFrom, slice.editTo).split('\n').map((line) => {
    // Tasks inside code fences are text, not checkboxes.
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced
    const m = fenced ? null : TASK.exec(line)
    if (!m || ++seen !== taskIndex) return line
    hit = true
    return m[1] + (m[2] === ' ' ? '[x]' : '[ ]') + line.slice(m[0].length)
  }).join('\n')
  if (!hit) return 'not-found'
  return saveNoteSlice(noteId, part, text)
}
