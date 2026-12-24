// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Approving, leaving behind and undoing proposed changes, against a fake database.

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('../../tags', async (orig) => ({ ...(await orig<object>()), inferTags: vi.fn(async () => ['has:link']) }))

import { invoke } from '@tauri-apps/api/core'
import { approveReviewItem, approveReviewItems, type StagedItem } from '../../agentRuns'
import { inferTags } from '../../tags'
import { setEditHold } from '../../../lib/noteEditHolds'
import type { Note } from '../../../types'
import { CHANGE_KIND, EDITING, NOTE_GONE, OUTDATED } from './changeOutput'
import { registerOutput } from './outputRegistry'
import { __resetRunManagerForTests, getRuns, initRunManager, recordChange, undoRunChange } from './runManager'

const CANT_UNDO = "The note changed since, so this can't be undone."

let notes: Note[] = []
let items: StagedItem[] = []
let rows: Record<string, unknown>[] = []
let calls: string[] = []
let fail: Record<string, string> = {}

const note = (id: string, content: string) => ({ id, title: id.toUpperCase(), content, tags: ['mine', 'has:old'], createdAt: 1, updatedAt: 1 }) as Note
const change = (id: string, noteId: string, find: string, replace: string): StagedItem =>
  ({ id, folderId: 'f', kind: CHANGE_KIND, title: noteId, createdAt: 1, payload: JSON.stringify({ noteId, find, replace, reason: 'why', near: near(noteId, find), runId: 'r' }) })
// The words around `find` when it was proposed, as the tool stores them.
const near = (noteId: string, find: string) => {
  const text = notes.find((n) => n.id === noteId)?.content ?? ''
  const at = text.indexOf(find)
  return at < 0 || !find ? undefined : { before: text.slice(0, at).slice(-20), after: text.slice(at + find.length).slice(0, 20) }
}
const content = (id: string) => notes.find((n) => n.id === id)!.content
const changes = () => getRuns()[0].steps[1].changes ?? []
const saves = () => calls.filter((c) => c === 'save_note').length
const flush = () => new Promise((r) => setTimeout(r, 0))

beforeEach(async () => {
  setEditHold('a', 'pane', 'pane', false)
  setEditHold('b', 'pane', 'pane', false)
  notes = [note('a', 'one two three'), note('b', 'alpha')]
  items = []
  rows = [{ id: 'r', agentId: 'x', vaultId: 'v', prompt: 'p', status: 'done', steps: '[{"tool":"t","thought":"","at":1},{"tool":"u","thought":"","at":2}]', transcript: '[]' }]
  calls = []
  fail = {}
  vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
    const a = args as { id: string; note: Note; run: { id: string } }
    calls.push(cmd)
    if (fail[cmd]) throw new Error(fail[cmd])
    if (cmd === 'get_all_notes') return notes.map((n) => ({ ...n }))
    if (cmd === 'save_note') { notes = notes.map((n) => (n.id === a.note.id ? a.note : n)); return a.note }
    if (cmd === 'list_staged_items') return [...items]
    if (cmd === 'delete_staged_item') items = items.filter((i) => i.id !== a.id)
    if (cmd === 'list_agent_runs') return rows
    if (cmd === 'save_agent_run') rows = [a.run]
    return undefined
  })
  __resetRunManagerForTests()
  await initRunManager()
  calls = []
})

describe('approving a change', () => {
  it('saves with fresh tags and time, records it, then deletes the item', async () => {
    items = [change('1', 'a', 'two', '2')]
    expect(await approveReviewItem(items[0])).toBe(true)
    await flush()
    expect(notes[0]).toMatchObject({ content: 'one 2 three', tags: ['has:link', 'mine'] })
    expect(notes[0].updatedAt).toBeGreaterThan(1)
    expect(calls.filter((c) => ['save_note', 'save_agent_run', 'delete_staged_item'].includes(c))).toEqual(['save_note', 'save_agent_run', 'delete_staged_item'])
    expect(changes()).toEqual([{ id: expect.any(String), noteId: 'a', title: 'A', edit: { at: 4, from: 'two', to: '2', near: { before: 'one ', after: ' three' } } }])
    expect(getRuns()[0].steps[0].changes).toBeUndefined()
  })
  it('a failed save records and deletes nothing, and says why', async () => {
    fail.save_note = 'disk full'
    items = [change('1', 'a', 'two', '2')]
    await expect(approveReviewItem(items[0])).rejects.toThrow(`"a" can't be approved: disk full`)
    expect(changes()).toEqual([])
    expect(items).toHaveLength(1)
  })
  it('after a failed delete, approving again only deletes', async () => {
    fail.delete_staged_item = 'locked'
    items = [change('1', 'a', 'two', '2')]
    await expect(approveReviewItem(items[0])).rejects.toThrow(`"a" was approved, but it's still in this list.`)
    delete fail.delete_staged_item
    await approveReviewItem(items[0])
    expect([saves(), changes().length, items.length]).toEqual([1, 1, 0])
  })
  it('the second change to a note sees the first', async () => {
    items = [change('1', 'a', 'two', '2'), change('2', 'a', 'one 2', '1 2')]
    await approveReviewItems('f')
    expect(content('a')).toBe('1 2 three')
    expect(items).toEqual([])
  })
  it('one approve at a time per folder', async () => {
    items = [change('1', 'a', 'two', '2')]
    const both = await Promise.all([approveReviewItem(items[0]), approveReviewItem(items[0])])
    expect(both).toEqual([true, false])
    expect(saves()).toBe(1)
  })

  it.each([
    ['outdated', change('1', 'a', 'nine', '9'), OUTDATED],
    ['missing', change('1', 'gone', 'two', '2'), NOTE_GONE],
    ['held', change('1', 'b', 'alpha', 'beta'), EDITING],
  ])('leaves a change to a %s note', async (_, item, message) => {
    setEditHold('b', 'pane', 'pane', true)
    items = [item]
    await expect(approveReviewItem(item)).rejects.toMatchObject({ message: message })
    setEditHold('b', 'pane', 'pane', false)
    expect([saves(), changes().length, items.length]).toEqual([0, 0, 1])
  })
  it('a note that became a typed note no longer fits', async () => {
    notes[0].kind = 'quiz'
    await expect(approveReviewItem(change('1', 'a', 'two', '2'))).rejects.toThrow(OUTDATED)
    expect(saves()).toBe(0)
  })

  it('starts over when the note changes while tags are worked out, keeping what was typed', async () => {
    vi.mocked(inferTags).mockImplementationOnce(async () => { notes[0] = { ...notes[0], content: 'zero one two three' }; return [] })
    await approveReviewItem(change('1', 'a', 'two', '2'))
    expect(content('a')).toBe('zero one 2 three')
  })
  it('gives up after the second change, and when the note is opened meanwhile', async () => {
    const type = async () => { notes[0] = { ...notes[0], content: notes[0].content + '!' }; return [] }
    vi.mocked(inferTags).mockImplementationOnce(type).mockImplementationOnce(type)
    await expect(approveReviewItem(change('1', 'a', 'two', '2'))).rejects.toThrow(OUTDATED)
    vi.mocked(inferTags).mockImplementationOnce(async () => { setEditHold('a', 'pane', 'pane', true); return [] })
    await expect(approveReviewItem(change('1', 'a', 'two', '2'))).rejects.toThrow(EDITING)
    setEditHold('a', 'pane', 'pane', false)
    expect(saves()).toBe(0)
  })
})

describe('approving a folder', () => {
  it('applies the rest, leaves the outdated one and does not go on', async () => {
    items = [change('1', 'a', 'one', '1'), change('2', 'a', 'two', '2'), change('3', 'a', 'nine', '9'), change('4', 'a', 'three', '3'), change('5', 'b', 'alpha', 'beta')]
    const then = vi.fn()
    await expect(approveReviewItems('f', then)).rejects.toMatchObject({ message: `1 change was left: ${OUTDATED} Skip it, or approve again.` })
    expect([content('a'), content('b'), changes().length]).toEqual(['1 2 3', 'beta', 4])
    expect(items.map((i) => i.id)).toEqual(['3'])
    expect(then).not.toHaveBeenCalled()
  })
  it.each([
    [[change('1', 'a', 'x', 'y'), change('2', 'gone', 'x', 'y'), change('3', 'b', 'alpha', 'z')], "3 changes were left: 2 no longer fit, 1 is in a note you're editing. Skip them, or approve again."],
    [[change('1', 'a', 'x', 'y'), change('3', 'b', 'alpha', 'z'), change('4', 'b', 'al', 'z')], "3 changes were left: 1 no longer fits, 2 are in notes you're editing. Skip them, or approve again."],
    [[change('1', 'a', 'x', 'y'), change('2', 'gone', 'x', 'y')], '2 changes were left: they no longer fit. Skip them, or approve again.'],
    [[change('3', 'b', 'alpha', 'z'), change('4', 'b', 'al', 'z')], "2 changes were left: they are in notes you're editing. Skip them, or approve again."],
  ])('counts what was left %#', async (left, message) => {
    setEditHold('b', 'pane', 'pane', true)
    items = left
    await expect(approveReviewItems('f')).rejects.toMatchObject({ message: message })
    setEditHold('b', 'pane', 'pane', false)
  })
  it('any other failure still stops at once', async () => {
    const off = registerOutput({
      id: 'test.broken', label: 'B', summary: '', icon: 'Bot', tool: 'b', storage: 'item',
      validate: (value) => ({ ok: true, value }), approve: async () => { throw new Error('it took too long.') },
    })
    items = [{ ...change('0', 'a', 'x', 'y'), id: '0' }, { ...change('1', 'a', 'x', 'y'), kind: 'test.broken', title: 'Digest' }, change('2', 'a', 'two', '2')]
    await expect(approveReviewItems('f')).rejects.toThrow(`"Digest" can't be approved: it took too long.`)
    off()
    expect(saves()).toBe(0)
  })
})

describe('undo', () => {
  const approve = async (...list: StagedItem[]) => {
    items = list
    await approveReviewItems('f')
    return changes().map((c) => c.id)
  }

  it('puts the text back once, and the mark survives a reload', async () => {
    const [id] = await approve(change('1', 'a', 'two', '2'))
    await undoRunChange('r', id)
    await undoRunChange('r', id)
    await flush()
    expect(content('a')).toBe('one two three')
    expect([saves(), changes()[0].undone]).toEqual([2, true])
    __resetRunManagerForTests()
    await initRunManager()
    expect(changes()[0].undone).toBe(true)
  })
  it.each([[[0, 1, 2]], [[2, 1, 0]], [[1, 2, 0]]])('undoes several changes to one note in order %j', async (order) => {
    const ids = await approve(change('1', 'a', 'one', 'a longer one'), change('2', 'a', '', 'first'), change('3', 'a', '', 'second'))
    for (const i of order) await undoRunChange('r', ids[i])
    expect(content('a')).toBe('one two three')
  })
  it('refuses a changed, held or deleted note and marks nothing', async () => {
    const [id] = await approve(change('1', 'a', 'two', '2'))
    setEditHold('a', 'pane', 'pane', true)
    await expect(undoRunChange('r', id)).rejects.toThrow(EDITING)
    setEditHold('a', 'pane', 'pane', false)
    notes[0].content = 'rewritten'
    await expect(undoRunChange('r', id)).rejects.toThrow(CANT_UNDO)
    notes = []
    await expect(undoRunChange('r', id)).rejects.toThrow(NOTE_GONE)
    expect(changes()[0].undone).toBeUndefined()
  })
  it('a failed save marks nothing', async () => {
    const [id] = await approve(change('1', 'a', 'two', '2'))
    fail.save_note = 'disk full'
    await expect(undoRunChange('r', id)).rejects.toThrow('disk full')
    expect(changes()[0].undone).toBeUndefined()
  })
  it('recording for a run that is gone or has no step does nothing', () => {
    recordChange('nope', { id: 'c', noteId: 'a', title: 'A', edit: { at: 0, from: '', to: 'x' } })
    expect(changes()).toEqual([])
  })
})
