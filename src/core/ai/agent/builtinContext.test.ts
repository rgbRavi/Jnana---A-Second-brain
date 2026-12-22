// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { afterEach, describe, expect, it, vi } from 'vitest'
import './builtinContext'
import { findContext, type ContextRun } from './contextRegistry'
import { clearActiveNote, lastOpenNoteId, noteOpened, setActiveNote, type ActiveNoteState } from '../../../lib/activeNote'
import type { Note } from '../../../types'

const note = (id: string, more: Partial<Note> = {}): Note => ({ id, title: `T ${id}`, content: `body ${id}`, tags: [], createdAt: 1, updatedAt: 1, vaultId: 'A', ...more })
const run = (notes: Note[], vaultId = 'A'): ContextRun => ({ vaultId, agentId: 'x', notes, signal: new AbortController().signal })
const open = (n: Note) => {
  const tok = {}
  setActiveNote({ note: n } as ActiveNoteState, tok)
  return tok
}
const collect = async (id: string, r: ContextRun) => findContext(id)!.collect(r)

afterEach(() => { vi.useRealTimers() })

describe('jnana.openNote', () => {
  it('gives the note last open in the vault, also after its pane closed', async () => {
    const n = note('n1')
    const tok = open(n)
    const text = '# T n1\n(id: n1)\n\nbody n1'
    expect(findContext('jnana.openNote')!.label).toBe('The note you last had open')
    expect(await collect('jnana.openNote', run([n]))).toBe(text)
    clearActiveNote(tok)
    expect(await collect('jnana.openNote', run([n]))).toBe(text)
  })
  it('gives nothing for another vault or a note the run may not see', async () => {
    open(note('n1'))
    expect(await collect('jnana.openNote', run([note('n1')], 'B'))).toBe('')
    expect(await collect('jnana.openNote', run([note('n2')]))).toBe('')
  })
})

describe('last open note', () => {
  it('is the one opened last, not one a background pane publishes again', () => {
    const pane = {}
    setActiveNote({ note: note('desk') } as ActiveNoteState, pane)
    noteOpened(note('popup'))
    noteOpened(note('elsewhere', { vaultId: 'B' }))
    setActiveNote({ note: note('desk', { content: 'typed' }) } as ActiveNoteState, pane, false)
    expect([lastOpenNoteId('A'), lastOpenNoteId('B')]).toEqual(['popup', 'elsewhere'])
    setActiveNote({ note: note('desk') } as ActiveNoteState, pane)
    expect(lastOpenNoteId('A')).toBe('desk')
    clearActiveNote(pane)
  })
})

describe('jnana.openFolder', () => {
  it('lists up to 50 other notes of the same folder', async () => {
    const me = note('me', { folderId: 'f' })
    const others = Array.from({ length: 60 }, (_, i) => note(`s${i}`, { folderId: 'f' }))
    open(me)
    const lines = (await collect('jnana.openFolder', run([me, ...others, note('out', { folderId: 'g' })]))).split('\n')
    expect(findContext('jnana.openFolder')!.label).toBe("Notes in that note's folder")
    expect(findContext('jnana.openFolder')!.summary).toBe('Titles of the notes in the same folder as the note you last had open')
    expect(lines).toHaveLength(50)
    expect(lines[0]).toBe('- "T s0" (id: s0)')
    expect(lines.join()).not.toMatch(/id: me|id: out/)
  })
  it('gives nothing for a note in no folder', async () => {
    const me = note('me')
    open(me)
    expect(await collect('jnana.openFolder', run([me, note('o')]))).toBe('')
  })
})

describe('jnana.today', () => {
  const at = (h: number, day = 22) => new Date(2026, 11, day, h).getTime()
  it('gives the date and the notes changed today, newest first, at most 20', async () => {
    vi.useFakeTimers({ now: at(15) })
    const today = Array.from({ length: 25 }, (_, i) => note(`n${i}`, { updatedAt: at(0) + i }))
    const lines = (await collect('jnana.today', run([note('old', { updatedAt: at(23, 21) }), ...today]))).split('\n')
    expect(findContext('jnana.today')!.label).toBe('Today')
    expect(lines.slice(0, 3)).toEqual(['Today is Tuesday, 22 December 2026.', 'Notes changed today:', '- "T n24" (id: n24)'])
    expect(lines).toHaveLength(22)
  })
  it('leaves the list out when nothing changed', async () => {
    vi.useFakeTimers({ now: at(15) })
    expect(await collect('jnana.today', run([note('old')]))).toBe('Today is Tuesday, 22 December 2026.')
  })
})
