// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { publishNotesApi } from './notesBridge'
import { saveNoteSlice, toggleTask } from './noteSliceSave'
import type { Note } from '../types'

const update = vi.fn(async () => undefined)
function publish(notes: Partial<Note>[]) {
  publishNotesApi({ notes: notes as Note[], update })
}

beforeEach(() => update.mockClear())

describe('saveNoteSlice', () => {
  it('edits the section and uses the current title', async () => {
    publish([{ id: 'a', title: 'Renamed', content: '# A\nold\n# B\nkeep' }])
    expect(await saveNoteSlice('a', { heading: 'A' }, 'new')).toBe('saved')
    expect(update).toHaveBeenCalledTimes(1)
    const [id, title, content] = update.mock.calls[0] as unknown as string[]
    expect([id, title]).toEqual(['a', 'Renamed'])
    expect(content).toContain('new')
    expect(content).toContain('# B\nkeep')
    expect(content).not.toContain('old')
  })
  it('not-found when heading is gone', async () => {
    publish([{ id: 'a', title: 'T', content: '# B\nx' }])
    expect(await saveNoteSlice('a', { heading: 'A' }, 'n')).toBe('not-found')
    expect(update).not.toHaveBeenCalled()
  })
  it('no-note for unknown id', async () => {
    publish([])
    expect(await saveNoteSlice('zz', undefined, 'n')).toBe('no-note')
  })
  it('unchanged text skips update', async () => {
    publish([{ id: 'a', title: 'T', content: 'same' }])
    expect(await saveNoteSlice('a', undefined, 'same')).toBe('saved')
    expect(update).not.toHaveBeenCalled()
  })
})

describe('typed notes', () => {
  it('are refused without writing', async () => {
    publish([{ id: 'a', title: 'T', kind: 'canvas', content: '{"x":"- [ ] one"}' } as Partial<Note>])
    expect(await saveNoteSlice('a', undefined, 'n')).toBe('not-found')
    expect(await toggleTask('a', undefined, 0)).toBe('not-found')
    expect(update).not.toHaveBeenCalled()
  })
})

describe('toggleTask', () => {
  it('flips only the 2nd task', async () => {
    publish([{ id: 'a', title: 'T', content: '# H\n- [ ] one\n- [ ] two\n- [x] three' }])
    expect(await toggleTask('a', { heading: 'H' }, 1)).toBe('saved')
    const content = (update.mock.calls[0] as unknown as string[])[2]
    expect(content).toContain('- [ ] one')
    expect(content).toContain('- [x] two')
    expect(content).toContain('- [x] three')
  })
  it('skips task-looking lines inside code fences', async () => {
    publish([{ id: 'a', title: 'T', content: '# H\n```\n- [ ] example\n```\n~~~\n- [ ] other\n~~~\n- [ ] real' }])
    expect(await toggleTask('a', { heading: 'H' }, 0)).toBe('saved')
    const content = (update.mock.calls[0] as unknown as string[])[2]
    expect(content).toContain('- [ ] example')
    expect(content).toContain('- [ ] other')
    expect(content).toContain('- [x] real')
  })
  it('out of range is not-found', async () => {
    publish([{ id: 'a', title: 'T', content: '- [ ] one' }])
    expect(await toggleTask('a', undefined, 3)).toBe('not-found')
  })
})
