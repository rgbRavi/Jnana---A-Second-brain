// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it } from 'vitest'
import type { Note } from '../types'
import { createNoteIndex, searchNotes } from './search'

const n = (id: string, title: string, content: string) =>
  ({ id, title, content, tags: [], updatedAt: 1 }) as unknown as Note

describe('searchNotes', () => {
  it('does not fuzzy-match short terms', async () => {
    const idx = await createNoteIndex([n('1', 'Misc', 'the best day')])
    expect(searchNotes('test', idx)).toHaveLength(0)
  })

  it('allows one typo on longer terms but not two edits', async () => {
    const idx = await createNoteIndex([n('1', 'A', 'forgetting things'), n('2', 'B', 'open the setings page')])
    expect(searchNotes('settings', idx).map((r) => r.id)).toEqual(['2'])
  })

  it('ranks exact title above body-only match', async () => {
    const idx = await createNoteIndex([
      n('1', 'Other', 'lots about physics here physics physics'),
      n('2', 'Physics', 'x'),
    ])
    expect(searchNotes('physics', idx)[0].id).toBe('2')
  })
})
