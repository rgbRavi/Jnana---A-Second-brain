// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { Note, Folder } from '../types'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('./tags', async (orig) => ({ ...(await orig<typeof import('./tags')>()), inferTags: vi.fn(async () => ['has:link']) }))

import { invoke } from '@tauri-apps/api/core'
import { eventBus } from '../lib/eventBus'
import {
  approveReviewFolder, createReviewFolder, createStagedNote, createStagedItem, deleteStagedItem, discardStagedNote, discardReviewFolder,
  listAgentRuns, saveAgentRun, approveReviewItems, reviewSummary, isReviewFolder, reviewDaysLeft, titleClashes, runReviewSweep,
} from './agentRuns'
import { toast } from '../lib/toast'
import type { AgentRun } from './ai/agent/agents'
import { registerOutput } from './ai/agent/outputRegistry'

const mock = vi.mocked(invoke)
const note = (id: string, title: string, vaultId = 'v1') => ({ id, title, vaultId, tags: [] }) as unknown as Note
const DAY = 86_400_000
const wireRun = {
  id: 'r', agentId: 'a', vaultId: 'v', prompt: 'p', status: 'done', steps: '[]', transcript: '[]',
  answer: '', error: null, reviewFolderId: null, stepCount: 0, noteCount: 0, createdAt: 1, updatedAt: 1,
}

beforeEach(() => mock.mockReset())

describe('review folders', () => {
  it('an approve that throws names the item, keeps it and skips then', async () => {
    const off = registerOutput({
      id: 'test.throws', label: 'T', summary: '', icon: 'Bot', tool: 't', storage: 'item',
      validate: async (value) => ({ ok: true, value }),
      preview: async () => ({ type: 'markdown', text: '' }),
      approve: async () => { throw new Error('it took too long.') },
    })
    mock.mockImplementation(async (cmd: string) =>
      cmd === 'list_staged_items' ? [{ id: 'i1', folderId: 'f', kind: 'test.throws', title: 'Digest', payload: '{}' }] : undefined)
    const then = vi.fn()
    await expect(approveReviewItems('f', then)).rejects.toThrow(`"Digest" can't be approved: it took too long.`)
    off()
    expect(then).not.toHaveBeenCalled()
    expect(mock).not.toHaveBeenCalledWith('delete_staged_item', expect.anything())
  })

  it('approveReviewFolder emits note:saved for every approved note, then folder/review changed', async () => {
    mock.mockResolvedValueOnce([note('a', 'A'), note('b', 'B')])
    mock.mockImplementation(async (cmd: string, args?: unknown) =>
      cmd === 'save_note' ? (args as { note: Note }).note : undefined)
    const events: string[] = []
    const hs: [string, (x: never) => void][] = [
      ['note:saved', (n: Note) => events.push('saved:' + n.id)],
      ['folder:changed', () => events.push('folder')],
      ['review:changed', () => events.push('review')],
    ]
    hs.forEach(([e, h]) => eventBus.on(e, h))
    await approveReviewFolder('f')
    hs.forEach(([e, h]) => eventBus.off(e, h))
    expect(mock).toHaveBeenCalledWith('approve_review_folder', { folderId: 'f' })
    expect(events).toEqual(['saved:a', 'saved:b', 'folder', 'review'])
    const saved = mock.mock.calls.filter(([c]) => c === 'save_note').map(([, a]) => (a as { note: Note }).note)
    expect(saved.map((n) => n.tags)).toEqual([['has:link'], ['has:link']])
  })

  it('approving with no notes emits folder:deleted, so the tree drops the removed folder', async () => {
    mock.mockResolvedValueOnce([])
    const seen: string[] = []
    const hs = ['folder:changed', 'folder:deleted'].map((e) => [e, () => seen.push(e)] as const)
    hs.forEach(([e, h]) => eventBus.on(e, h))
    await approveReviewFolder('f')
    hs.forEach(([e, h]) => eventBus.off(e, h))
    expect(seen).toEqual(['folder:deleted'])
  })

  it('a failing save still emits note:saved with the original note', async () => {
    const a = { ...note('a', 'A'), tags: ['x'] } as Note
    mock.mockReset()
    mock.mockResolvedValueOnce([a])
    mock.mockRejectedValueOnce(new Error('boom'))
    const seen: Note[] = []
    const h = (n: Note) => seen.push(n)
    eventBus.on('note:saved', h)
    const out = await approveReviewFolder('f')
    eventBus.off('note:saved', h)
    expect(seen).toEqual([a])
    expect(out).toEqual([a])
  })

  it('createStagedNote passes template answers without announcing them', async () => {
    const changed = vi.fn()
    eventBus.on('note:fields-changed', changed)
    mock.mockResolvedValueOnce(note('a', 'A'))
    await createStagedNote('f', 't', 'c', [], undefined, { templateId: 'user:1', answers: { course: 'ML' } })
    expect(mock).toHaveBeenLastCalledWith('create_staged_note', { folderId: 'f', title: 't', content: 'c', tags: [], fields: { templateId: 'user:1', answers: { course: 'ML' } } })
    expect(changed).not.toHaveBeenCalled()
    eventBus.off('note:fields-changed', changed)
  })

  it('createReviewFolder / createStagedNote / discards emit and pass args', async () => {
    const seen: string[] = []
    const hs = ['folder:changed', 'folder:deleted', 'review:changed'].map((e) => [e, () => seen.push(e)] as const)
    hs.forEach(([e, h]) => eventBus.on(e, h))
    mock.mockResolvedValueOnce({ id: 'f' } as Folder)
    await createReviewFolder('v', 'n', 'r')
    expect(mock).toHaveBeenLastCalledWith('create_review_folder', { vaultId: 'v', name: 'n', runId: 'r' })
    mock.mockResolvedValueOnce(note('a', 'A'))
    await createStagedNote('f', 't', 'c', ['x'])
    expect(mock).toHaveBeenLastCalledWith('create_staged_note', { folderId: 'f', title: 't', content: 'c', tags: ['x'] })
    mock.mockResolvedValueOnce(undefined)
    await discardStagedNote('a', 'f')
    expect(mock).toHaveBeenLastCalledWith('discard_staged_note', { id: 'a' })
    mock.mockResolvedValueOnce(2)
    expect(await discardReviewFolder('f')).toBe(2)
    hs.forEach(([e, h]) => eventBus.off(e, h))
    expect(seen).toEqual(['folder:changed', 'review:changed', 'review:changed', 'folder:deleted', 'review:changed'])
  })
})

describe('staged items', () => {
  it('passes kind on staged notes; stringifies item payloads; emits review:changed', async () => {
    const seen: string[] = []
    const h = () => seen.push('review')
    eventBus.on('review:changed', h)
    mock.mockResolvedValueOnce(note('a', 'A'))
    await createStagedNote('f', 't', 'c', [], 'quiz')
    expect(mock).toHaveBeenLastCalledWith('create_staged_note', { folderId: 'f', title: 't', content: 'c', tags: [], kind: 'quiz' })
    mock.mockResolvedValueOnce({ id: 'i' })
    await createStagedItem('f', 'flashcards', 'Deck', { cards: [1] })
    expect(mock).toHaveBeenLastCalledWith('create_staged_item', { folderId: 'f', kind: 'flashcards', title: 'Deck', payload: '{"cards":[1]}' })
    mock.mockResolvedValueOnce(undefined)
    await deleteStagedItem('i', 'f')
    expect(mock).toHaveBeenLastCalledWith('delete_staged_item', { id: 'i' })
    eventBus.off('review:changed', h)
    expect(seen).toHaveLength(3)
  })
})

describe('agent runs', () => {
  it('listAgentRuns parses steps and transcript', async () => {
    mock.mockResolvedValueOnce([{ ...wireRun, steps: '[{"tool":"web_search","thought":"","at":1}]' }])
    expect((await listAgentRuns())[0].steps[0].tool).toBe('web_search')
  })
  it('saveAgentRun stringifies steps and transcript', async () => {
    mock.mockResolvedValueOnce(undefined)
    await saveAgentRun({ ...wireRun, steps: [{ tool: 't', thought: '', at: 1 }], transcript: [] } as unknown as AgentRun)
    const arg = mock.mock.calls[0][1] as { run: { steps: string; transcript: string } }
    expect(mock.mock.calls[0][0]).toBe('save_agent_run')
    expect(arg.run.steps).toBe('[{"tool":"t","thought":"","at":1}]')
    expect(arg.run.transcript).toBe('[]')
  })
})

describe('pure helpers', () => {
  it('reviewDaysLeft rounds up and floors at 0', () => {
    expect(reviewDaysLeft(DAY * 2.5, 0)).toBe(3)
    expect(reviewDaysLeft(0, DAY)).toBe(0)
  })
  it('isReviewFolder', () => {
    expect(isReviewFolder({ reviewExpiresAt: 5 } as Folder)).toBe(true)
    expect(isReviewFolder({ reviewExpiresAt: null } as Folder)).toBe(false)
    expect(isReviewFolder({} as Folder)).toBe(false)
  })
  it('titleClashes treats a missing vaultId as the default vault', () => {
    const live = [{ id: 'l', title: 'Same' } as Note]
    expect(titleClashes([note('s', 'same', 'vault-default')], live).map((n) => n.id)).toEqual(['s'])
  })

  it('titleClashes matches trimmed, case-insensitive titles in the same vault only', () => {
    const staged = [note('1', ' Physics ', 'v1'), note('2', 'Chem', 'v1'), note('3', 'Bio', 'v1')]
    const live = [note('9', 'physics', 'v1'), note('8', 'chem', 'v2')]
    expect(titleClashes(staged, live).map((n) => n.id)).toEqual(['1'])
  })
})

describe('runReviewSweep', () => {
  const folder = (id: string, exp: number | null) => ({ id, reviewExpiresAt: exp }) as unknown as Folder
  it('toasts expired count, then one warning for folders within 3 days', async () => {
    const info = vi.spyOn(toast, 'info').mockImplementation(() => undefined as never)
    mock.mockResolvedValueOnce(2)
    mock.mockResolvedValueOnce([folder('a', DAY * 2), folder('b', DAY * 3), folder('c', DAY * 9), folder('d', null)])
    await runReviewSweep(0)
    expect(info.mock.calls.map((c) => c[0])).toEqual([
      '2 unapproved review folders expired \u2014 their new notes are in Trash.',
      '2 review folders expire within 3 days.',
    ])
    info.mockRestore()
  })
  it('uses singular copy', async () => {
    const info = vi.spyOn(toast, 'info').mockImplementation(() => undefined as never)
    mock.mockResolvedValueOnce(1)
    mock.mockResolvedValueOnce([folder('a', DAY)])
    await runReviewSweep(0)
    expect(info.mock.calls.map((c) => c[0])).toEqual([
      '1 unapproved review folder expired \u2014 its new notes are in Trash.',
      '1 review folder expires within 3 days.',
    ])
    info.mockRestore()
  })
  it('never throws when the sweep rejects', async () => {
    mock.mockRejectedValueOnce(new Error('boom'))
    await expect(runReviewSweep(0)).resolves.toBeUndefined()
  })
})

describe('approveReviewItems', () => {
  const approve = vi.fn(async () => undefined)
  const item = (id: string, kind: string, title: string, payload: unknown) => ({ id, folderId: 'f', kind, title, payload: JSON.stringify(payload), createdAt: 1 })
  registerOutput({
    id: 'test.thing', label: 'Things', summary: '', icon: 'Bot', tool: 'create_thing', storage: 'item',
    validate: (p) => ((p as { ok?: boolean }).ok ? { ok: true, value: p } : { ok: false, error: 'nope' }),
    approve,
  })

  it('approves then deletes each item in order', async () => {
    approve.mockClear()
    mock.mockImplementation(async (cmd: string) => (cmd === 'list_staged_items' ? [item('1', 'test.thing', 'A', { ok: true })] : undefined))
    await approveReviewItems('f')
    expect(approve).toHaveBeenCalledWith({ ok: true })
    expect(mock).toHaveBeenCalledWith('delete_staged_item', { id: '1' })
  })

  it('a second call while one runs for the folder does nothing', async () => {
    approve.mockClear()
    mock.mockImplementation(async (cmd: string) => (cmd === 'list_staged_items' ? [item('1', 'test.thing', 'A', { ok: true })] : undefined))
    const then = vi.fn(async () => undefined)
    expect(await Promise.all([approveReviewItems('f', then), approveReviewItems('f', then)])).toEqual([true, false])
    expect(approve).toHaveBeenCalledTimes(1)
    expect(then).toHaveBeenCalledTimes(1)
    expect(await approveReviewItems('f')).toBe(true) // released afterwards
  })

  it('stops with a titled error on an invalid item', async () => {
    approve.mockClear()
    mock.mockImplementation(async (cmd: string) => (cmd === 'list_staged_items' ? [item('1', 'test.thing', 'Bad', {})] : undefined))
    await expect(approveReviewItems('f')).rejects.toThrow('"Bad" can\'t be approved: nope')
    expect(approve).not.toHaveBeenCalled()
  })
})

describe('approveReviewItems: plugin outputs', () => {
  const item = (kind: string) => ({ id: '1', folderId: 'f', kind, title: 'Deck', payload: '{}', createdAt: 1 })
  const listing = (kind: string) =>
    mock.mockImplementation(async (cmd: string) => (cmd === 'list_staged_items' ? [item(kind)] : undefined))

  it('awaits an async validate and approve', async () => {
    const order: string[] = []
    const later = () => new Promise((r) => setTimeout(r))
    const off = registerOutput({
      id: 'test.async', label: 'Async', summary: '', icon: 'Bot', tool: 'make_async', storage: 'item',
      validate: async () => { await later(); order.push('validate'); return { ok: true, value: 2 } },
      approve: async (v) => { await later(); order.push(`approve ${v}`) },
    })
    listing('test.async')
    await approveReviewItems('f', async () => order.push('then'))
    off()
    expect(order).toEqual(['validate', 'approve 2', 'then'])
  })

  it('refuses an item whose plugin is not running, and keeps it', async () => {
    listing('com.gone.deck')
    const then = vi.fn(async () => undefined)
    await expect(approveReviewItems('f', then)).rejects.toThrow(
      `"Deck" can't be approved: the plugin that made it isn't running. Turn it on, or discard the item.`,
    )
    expect(then).not.toHaveBeenCalled()
    expect(mock).not.toHaveBeenCalledWith('delete_staged_item', expect.anything())
  })
})

describe('reviewSummary', () => {
  it('lists kinds in order, quiz notes as quizzes', () => {
    const n = (kind?: string) => ({ kind }) as Note
    const i = (kind: string) => ({ kind }) as never
    expect(reviewSummary([n(), n(), n('quiz')], [i('jnana.agent')])).toBe('2 notes, 1 quiz, 1 agent')
    expect(reviewSummary([n()], [])).toBe('1 note')
  })

  it('counts unknown kinds last as other items', () => {
    const i = (kind: string) => ({ kind }) as never
    expect(reviewSummary([], [i('gone.kind')])).toBe('1 other item')
    expect(reviewSummary([{ kind: undefined }], [i('a'), i('b')])).toBe('1 note, 2 other items')
  })
})
