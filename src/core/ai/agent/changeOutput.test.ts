// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../agentRuns', async (orig) => ({ ...(await orig<object>()), createStagedItem: vi.fn(async () => ({})) }))
vi.mock('../../notes', async (orig) => ({ ...(await orig<object>()), getAllNotes: vi.fn(), saveNote: vi.fn() }))
vi.mock('../../tags', async (orig) => ({ ...(await orig<object>()), inferTags: vi.fn(async () => []) }))
vi.mock('../../../lib/dialog', () => ({ showConfirmDialog: vi.fn(async () => true) }))

import { createStagedItem, reviewSummary } from '../../agentRuns'
import { showConfirmDialog } from '../../../lib/dialog'
import { setEditHold } from '../../../lib/noteEditHolds'
import { getAllNotes, saveNote } from '../../notes'
import { confirmAgentLaunch } from '../../../ui/agents/confirmLaunch'
import type { Note } from '../../../types'
import { agentFingerprint } from './agentDefinition'
import { KNOWLEDGE_BASE_CREATOR } from './agents'
import { CHANGE_KIND, readChange, rewriteNote } from './changeOutput'
import { findOutput } from './outputRegistry'
import { stepLabel } from './stepLabel'
import { buildTools, type ToolEnv } from './toolRegistry'
import { FatalToolError } from './tools'

const note = (id: string, title: string, content: string, kind?: string) => ({ id, title, content, kind }) as Note
const notes = [
  note('n1', 'Newton', 'Born 1643. Published in 1686. ha ha'),
  note('n2', 'Twin', 'a'),
  note('n3', 'twin', 'b'),
  note('q1', 'Quiz', '{}', 'quiz'),
]
const config = {} as never
const onOutput = vi.fn()
const env = (more: Partial<ToolEnv> = {}): ToolEnv => ({ mode: 'agent', config, runId: 'r1', staged: { folder: async () => 'f1' } as never, onOutput, ...more })
const tool = (e = env()) => {
  const [t] = buildTools(['propose_edit'], e)
  return (args: Record<string, unknown>) => t.run({ note: 'Newton', find: '1686', replace: '1687', reason: 'Wrong year', ...args }, { notes } as never)
}

describe('propose_edit', () => {
  beforeEach(() => vi.clearAllMocks())

  it('stages a good change', async () => {
    expect(await tool()({ note: ' newton ', reason: ' Wrong year ' })).toBe('Proposed a change to "Newton" for review.')
    expect(createStagedItem).toHaveBeenCalledWith('f1', CHANGE_KIND, 'Newton', { noteId: 'n1', find: '1686', replace: '1687', reason: 'Wrong year', near: { before: expect.any(String), after: expect.any(String) }, runId: 'r1' })
    expect(onOutput).toHaveBeenCalledTimes(1)
  })
  it.each([undefined, '', null])('a missing find (%j) is refused, never taken for an addition', async (find) => {
    expect(await tool()({ find })).toMatch(/^Not proposed: find is missing\./)
    expect(await tool()({ find, addToEnd: false })).toMatch(/^Not proposed: find is missing\./)
    expect(await tool()({ addToEnd: true })).toMatch(/not both\.$/)
    expect(createStagedItem).not.toHaveBeenCalled()
  })
  it('accepts a note id, and adds at the end only when asked to', async () => {
    expect(await tool()({ note: 'n1', find: undefined, addToEnd: true })).toBe('Proposed a change to "Newton" for review.')
    expect(vi.mocked(createStagedItem).mock.calls[0][3]).toMatchObject({ find: '' })
  })
  it.each([
    [{ note: 'New' }, 'Note not found: New.'],
    [{ note: '' }, 'Note not found: .'],
    [{ note: 'Twin' }, 'Two notes are called "Twin". Use the note\'s id.'],
    [{ note: 'Quiz' }, '"Quiz" isn\'t a text note, so it can\'t be changed this way.'],
    [{ find: 'in 1700' }, "Not proposed: that text isn't in the note. Read the note again and copy it exactly."],
    [{ find: 'ha' }, 'Not proposed: that text is in the note more than once. Include more of the text around it.'],
    [{ replace: '' }, 'Not proposed: the new text is empty. To remove something, include the text around it in both.'],
    [{ replace: '1686' }, 'Not proposed: the new text is the same as the old.'],
    [{ find: '1600', replace: '1686' }, "Not proposed: that text isn't in the note. Read the note again and copy it exactly."],
    [{ find: 5 }, 'Not proposed: the text to replace must be text.'],
    [{ reason: '  ' }, 'Not proposed: give a reason for the change.'],
    [{ find: 'x'.repeat(2001) }, 'Not proposed: the text to replace is over 2,000 characters. Use a shorter piece.'],
    [{ replace: 'x'.repeat(4001) }, 'Not proposed: the new text is over 4,000 characters. Propose a smaller change.'],
    [{ reason: 'x'.repeat(501) }, 'Not proposed: the reason is over 500 characters.'],
  ])('refuses %#', async (args, message) => {
    expect(await tool()(args)).toBe(message)
    expect(createStagedItem).not.toHaveBeenCalled()
    expect(onOutput).not.toHaveBeenCalled()
  })
  it('refuses overlap, but not separate or adjacent places or two additions', async () => {
    const run = tool()
    await run({ find: 'in 1686', replace: 'in 1687' })
    expect(await run({})).toBe('Not proposed: you already proposed a change to that text.')
    for (const args of [{ find: 'Born ', replace: 'Born in ' }, { find: '1643', replace: '1642' }, { find: '', addToEnd: true, replace: 'One' }, { find: '', addToEnd: true, replace: 'Two' }]) {
      expect(await run(args)).toBe('Proposed a change to "Newton" for review.')
    }
    expect(createStagedItem).toHaveBeenCalledTimes(5)
  })
  it('stops at maxChanges; refused calls use none of it', async () => {
    const run = tool(env({ limits: { maxSteps: 9, maxChanges: 2 } }))
    await run({ replace: '' })
    vi.mocked(createStagedItem).mockRejectedValueOnce('disk full')
    expect(await run({})).toBe('Not proposed: disk full')
    await run({})
    await run({ find: '1643', replace: '1642' })
    expect(await run({ find: 'Born', replace: 'Born in' })).toBe('Limit reached (2). Stop proposing changes and give your final answer.')
    expect(createStagedItem).toHaveBeenCalledTimes(3)
  })
  it('a deleted review folder ends the run', async () => {
    vi.mocked(createStagedItem).mockRejectedValueOnce('The review folder no longer exists')
    await expect(tool()({})).rejects.toBeInstanceOf(FatalToolError)
  })
  it('is not built in chat or without a review folder', () => {
    expect(buildTools(['propose_edit'], { mode: 'chat', config })).toEqual([])
    expect(buildTools(['propose_edit'], { mode: 'agent', config })).toEqual([])
  })
})

describe('changes output', () => {
  it('reads only a payload within every limit', () => {
    const ok = { noteId: 'n1', find: '', replace: 'x', reason: 'why', runId: 'r1' }
    expect(readChange(ok)).toEqual(ok)
    const near = { before: 'a', after: '' }
    expect(readChange({ ...ok, near })).toEqual({ ...ok, near })
    expect(readChange({ ...ok, near: { before: 'x'.repeat(21), after: '' } })).toEqual(ok)
    for (const bad of [null, 'x', { ...ok, noteId: '' }, { ...ok, runId: 1 }, { ...ok, find: undefined }, { ...ok, replace: '' }, { ...ok, reason: '' }, { ...ok, find: 'x'.repeat(2001) }]) {
      expect(readChange(bad)).toBeNull()
    }
  })
  it('is registered, counted, labelled and confirmed', async () => {
    expect(findOutput(CHANGE_KIND)).toMatchObject({ tool: 'propose_edit', storage: 'item', icon: 'PenLine' })
    expect(reviewSummary([], [{ kind: CHANGE_KIND }, { kind: CHANGE_KIND }])).toBe('2 changes')
    expect(stepLabel({ tool: 'propose_edit', args: { note: 'n1' }, result: 'Proposed a change to "Newton" for review.' })).toBe('Proposed a change: Newton')
    await confirmAgentLaunch({ ...KNOWLEDGE_BASE_CREATOR, tools: ['propose_edit'] })
    expect(vi.mocked(showConfirmDialog).mock.calls[0][0].message).toContain('20 changes')
    expect(vi.mocked(showConfirmDialog).mock.calls[0][0].message).toContain('New notes and proposed changes go to a review folder; nothing')
  })
  it('maxChanges is part of the fingerprint only when set', () => {
    const def = KNOWLEDGE_BASE_CREATOR
    const set = (n: number) => agentFingerprint({ ...def, limits: { ...def.limits, maxChanges: n } })
    expect(set(5)).not.toBe(set(6))
    expect(set(5)).not.toBe(agentFingerprint(def))
    expect(agentFingerprint({ ...def, limits: { ...def.limits, maxChanges: undefined } })).toBe(agentFingerprint(def))
  })
})

it("a rewrite waits for a fill, except the fill's own", async () => {
  vi.mocked(getAllNotes).mockResolvedValue([{ ...note('n9', 'Filled', 'a'), tags: [] }])
  setEditHold('n9', 'template-fill', 'fill', true)
  expect(await rewriteNote('n9', () => 'b')).toBe('held')
  expect(saveNote).not.toHaveBeenCalled()
  expect(await rewriteNote('n9', () => 'b', 'template-fill')).toBeNull()
  expect(saveNote).toHaveBeenCalledWith(expect.objectContaining({ content: 'b' }))
  setEditHold('n9', 'template-fill', 'fill', false)
})
