// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import MiniSearch, { SearchResult } from 'minisearch'
import type { Note } from '../types'
import { noteSearchText } from '../lib/noteTypes'

type IndexedNote = {
  id: string
  title: string
  content: string
  tags: string
  updatedAt: number
}

// Index the note-type search projection (plain text for typed notes — never their
// JSON) plus any attachment text (PDF contents), so both are findable by keyword.
function toIndexedNote(note: Note, extra = ''): IndexedNote {
  const text = noteSearchText(note) ?? ''
  return {
    id: note.id,
    title: note.title ?? '',
    content: extra ? `${text}\n\n${extra}` : text,
    tags: (note.tags || []).join(' '),
    updatedAt: note.updatedAt,
  }
}

export async function createNoteIndex(notes: Note[], attachmentText?: Map<string, string>) {
  const index = new MiniSearch<IndexedNote>({
    idField: 'id',
    fields: ['title', 'content', 'tags'],
    storeFields: ['title', 'content', 'tags', 'updatedAt'],
  })

  await index.addAllAsync(
    notes.map((n) => toIndexedNote(n, attachmentText?.get(n.id) ?? '')),
    { chunkSize: 200 },
  )
  return index
}

export function searchNotes(query: string, index: MiniSearch<IndexedNote>): SearchResult[] {
  const q = query.trim().toLowerCase()
  if (!q) return []

  const results = index.search(query, {
    boost: { title: 3, tags: 2, content: 1 },
    prefix: true,
    // One edit (a typo) for longer terms; a fraction lets 8+ letter words drift 2 edits ("settings" → "getting").
    fuzzy: (term) => (term.length >= 5 ? 1 : false),
  })

  // Exact title (2) / whole-word title hit (1) first; stable sort keeps score order otherwise.
  const esc = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const whole = new RegExp('(^|[^\\p{L}\\p{N}])' + esc + '($|[^\\p{L}\\p{N}])', 'u')
  const rank = (r: SearchResult) => {
    const t = String(r.title ?? '').toLowerCase().trim()
    return t === q ? 2 : whole.test(t) ? 1 : 0
  }
  return results.map((r) => ({ r, k: rank(r) })).sort((a, b) => b.k - a.k).map((x) => x.r)
}
