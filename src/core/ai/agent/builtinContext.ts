// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Jnana's own context parts. Importing this module registers them.

import { lastOpenNoteId } from '../../../lib/activeNote'
import { noteSearchText } from '../../../lib/noteTypes'
import type { Note } from '../../../types'
import { registerContext, type ContextRun } from './contextRegistry'

const lastOpen = (run: ContextRun): Note | undefined => {
  const id = lastOpenNoteId(run.vaultId)
  return run.notes.find((n) => n.id === id)
}

const line = (n: Note) => `- "${n.title}" (id: ${n.id})`

registerContext({
  id: 'jnana.openNote', label: 'The note you last had open', summary: 'The full text of that note',
  collect: (run) => {
    const n = lastOpen(run)
    return n ? `# ${n.title}\n(id: ${n.id})\n\n${noteSearchText(n)}` : ''
  },
})

registerContext({
  id: 'jnana.openFolder', label: "Notes in that note's folder", summary: 'Titles of the notes in the same folder as the note you last had open',
  collect: (run) => {
    const open = lastOpen(run)
    if (!open?.folderId) return ''
    return run.notes.filter((n) => n.folderId === open.folderId && n.id !== open.id).slice(0, 50).map(line).join('\n')
  },
})

registerContext({
  id: 'jnana.today', label: 'Today', summary: "The date and the titles of today's changed notes",
  collect: (run) => {
    const now = new Date()
    const part = (o: Intl.DateTimeFormatOptions) => now.toLocaleDateString('en-GB', o)
    const date = `Today is ${part({ weekday: 'long' })}, ${now.getDate()} ${part({ month: 'long' })} ${now.getFullYear()}.`
    const midnight = new Date(now).setHours(0, 0, 0, 0)
    const changed = run.notes.filter((n) => n.updatedAt >= midnight).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 20)
    return changed.length ? [date, 'Notes changed today:', ...changed.map(line)].join('\n') : date
  },
})
