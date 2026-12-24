// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi } from 'vitest'
import type { AiConfig, Note } from '../../../types'

const { retrieve } = vi.hoisted(() => ({ retrieve: vi.fn() }))
vi.mock('../rag', () => ({ retrieve }))
vi.mock('../../notes', () => ({ getLinks: vi.fn() }))

import { NATIVE_TOOLS, textMatches } from './tools'

const notes = [
  { id: 'a', title: 'Explainable deepfake detection', content: 'survey of methods' },
  { id: 'b', title: 'Weekly plan', content: 'read the deepfake detection paper' },
  { id: 'c', title: 'Recipes', content: 'pasta' },
] as Note[]

describe('textMatches', () => {
  it('needs every word, in any order, and puts title matches first', () => {
    expect(textMatches(notes, 'detection deepfake', 5).map((h) => h.noteId)).toEqual(['a', 'b'])
    expect(textMatches(notes, 'deepfake pasta', 5)).toEqual([])
  })
})

describe('search_notes', () => {
  const search = NATIVE_TOOLS.find((t) => t.def.name === 'search_notes')!
  const ctx = { config: {} as AiConfig, notes, proposals: [], stage: vi.fn() }

  it('finds a note by its title even when semantic search returns other notes', async () => {
    retrieve.mockResolvedValue([{ noteId: 'c', chunkText: 'pasta' }])
    const out = JSON.parse(await search.run({ query: 'explainable deepfake' }, ctx)) as { noteId: string }[]
    expect(out.map((r) => r.noteId)).toEqual(['a', 'c'])
  })

  it('still works when semantic search is unavailable', async () => {
    retrieve.mockRejectedValue(new Error('no index'))
    const out = JSON.parse(await search.run({ query: 'deepfake' }, ctx)) as { noteId: string }[]
    expect(out.map((r) => r.noteId)).toEqual(['a', 'b'])
  })

  it("searches only the run's own notes, not whatever vault is open", async () => {
    retrieve.mockResolvedValue([])
    await search.run({ query: 'pasta' }, ctx)
    expect(retrieve).toHaveBeenLastCalledWith('pasta', ctx.config, 6, new Set(['a', 'b', 'c']))
  })
})
