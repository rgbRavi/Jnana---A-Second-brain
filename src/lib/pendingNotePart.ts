// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import type { LinkPart } from '../core/markdown/wikilinks'
import type { Note } from '../types'
import { eventBus } from './eventBus'

/** The part of a note a link wants shown when it opens. Set before `note:navigate`
 *  (same pattern as `setNoteMode`); the pane that opens the note takes it once. */
const pending = new Map<string, LinkPart>()

const listeners = new Set<(noteId: string) => void>()

/** Told when a part is set, so a pane already showing that note can scroll now. */
export function subscribePendingPart(listener: (noteId: string) => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function setPendingPart(noteId: string, part: LinkPart): void {
  pending.set(noteId, part)
  for (const l of [...listeners]) l(noteId)
}

export function takePendingPart(noteId: string): LinkPart | undefined {
  const p = pending.get(noteId)
  pending.delete(noteId)
  return p
}

/** Open a note, scrolled to `part` when given. */
export function openNoteAt(note: Note, part?: LinkPart): void {
  if (part) setPendingPart(note.id, part)
  eventBus.emit('note:navigate', note)
}
