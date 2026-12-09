// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect } from 'vitest'
import type { Note } from '../types'
import { workspaceTagCounts } from './workspaceTags'

const note = (id: string, tags: string[]): Note => ({ id, title: id, content: '', tags, createdAt: 0, updatedAt: 0 })

describe('workspaceTagCounts', () => {
  it('ignores auto tags and sorts by count then name', () => {
    const out = workspaceTagCounts([
      note('1', ['b', 'a', 'has:image', 'long-form']),
      note('2', ['b', 'c']),
      note('3', ['c', 'c']),
    ])
    expect(out).toEqual([
      { tag: 'b', count: 2 },
      { tag: 'c', count: 2 },
      { tag: 'a', count: 1 },
    ])
  })
})
