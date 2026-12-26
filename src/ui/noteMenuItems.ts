// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import type { Note } from '../types'
import type { MenuItem } from './ContextMenu'
import { pluginNoteMenuItems } from './pluginNoteMenu'
import { eventBus } from '../lib/eventBus'
import { startAgentFrom } from './agents/startAgentFrom'
import { templateFromNote } from './templates/templateActions'
import { splitWorkingBeside } from '../views/notes/working/useWorkingLayout'

/** Minimal note shape: callers that only know an id (a tab) or hold a graph node can pass it. */
export type NoteMenuTarget = Pick<Note, 'id'> & Partial<Note>

export interface NoteMenuOpts {
  /** Surface-specific items placed first. */
  lead?: MenuItem[]
  /** `false` hides Open. */
  open?: boolean
  /** Overrides the default open (emit `note:navigate`). */
  onOpen?: () => void
  /** `false` hides the two split items. */
  splits?: boolean
  /** `false` hides Reveal in file explorer (the explorer itself). */
  reveal?: boolean
  onRename?: () => void
  onRemoveFromFolder?: () => void
  /** Surface-specific items after the built-ins, before plugin items. */
  extra?: MenuItem[]
  onDelete?: () => void
}

/** The shared note context menu. Order: lead, Open, splits, Reveal, Rename,
 *  Remove from folder, extra, plugin items, Delete. */
export function noteMenuItems(note: NoteMenuTarget, opts: NoteMenuOpts = {}): MenuItem[] {
  const open = () => (opts.onOpen ? opts.onOpen() : eventBus.emit('note:navigate', note))
  const items: MenuItem[] = [...(opts.lead ?? [])]
  if (opts.open !== false) items.push({ label: 'Open', onClick: open })
  if (opts.splits !== false) {
    for (const [label, side] of [
      ['Open in split right', 'right'],
      ['Open in split below', 'below'],
    ] as const) {
      items.push({
        label,
        onClick: () => {
          splitWorkingBeside(note.id, side)
          open()
        },
      })
    }
  }
  if (opts.reveal !== false) {
    items.push({
      label: 'Reveal in file explorer',
      separator: items.length > 0,
      onClick: () => eventBus.emit('explorer:reveal', { noteId: note.id }),
    })
  }
  if (opts.onRename) items.push({ label: 'Rename', separator: items.length > 0, onClick: opts.onRename })
  if (opts.onRemoveFromFolder) items.push({ label: 'Remove from folder', onClick: opts.onRemoveFromFolder })
  if (opts.extra) items.push(...opts.extra)
  // Typed notes hold JSON, not text a template can be made from.
  if (!note.kind) items.push({ label: 'Save as template…', onClick: () => void templateFromNote(note.id) })
  items.push({ label: 'Run an agent…', onClick: () => void startAgentFrom({ kind: 'note', noteId: note.id }) })
  items.push(...pluginNoteMenuItems(note.id))
  if (opts.onDelete) items.push({ label: 'Delete note', danger: true, separator: true, onClick: opts.onDelete })
  return items
}
