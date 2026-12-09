// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { Note, Folder } from '../types'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

import { invoke } from '@tauri-apps/api/core'
import { eventBus } from '../lib/eventBus'
import {
  approveReviewFolder, createReviewFolder, createStagedNote, discardStagedNote, discardReviewFolder,
  listAgentRuns, saveAgentRun, isReviewFolder, reviewDaysLeft, titleClashes, runReviewSweep,
} from './agentRuns'
import { toast } from '../lib/toast'
import type { AgentRun } from './ai/agent/agents'

const mock = vi.mocked(invoke)
const note = (id: string, title: string, vaultId = 'v1') => ({ id, title, vaultId }) as Note
const DAY = 86_400_000
const wireRun = {
  id: 'r', agentId: 'a', vaultId: 'v', prompt: 'p', status: 'done', steps: '[]', transcript: '[]',
  answer: '', error: null, reviewFolderId: null, stepCount: 0, noteCount: 0, createdAt: 1, updatedAt: 1,
}

beforeEach(() => mock.mockReset())

describe('review folders', () => {
  it('approveReviewFolder emits note:saved for every approved note, then folder/review changed', async () => {
    mock.mockResolvedValueOnce([note('a', 'A'), note('b', 'B')])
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
      '2 unapproved review folders expired \u2014 their notes are in Trash.',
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
      '1 unapproved review folder expired \u2014 its notes are in Trash.',
      '1 review folder expires within 3 days.',
    ])
    info.mockRestore()
  })
  it('never throws when the sweep rejects', async () => {
    mock.mockRejectedValueOnce(new Error('boom'))
    await expect(runReviewSweep(0)).resolves.toBeUndefined()
  })
})
