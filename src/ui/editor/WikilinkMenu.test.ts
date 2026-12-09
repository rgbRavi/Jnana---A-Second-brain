// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it } from 'vitest'
import { buildWikilinkItems } from './WikilinkMenu'

const notes = [
  { id: '1', title: 'Bio', content: '# Cells\n## Mitosis' },
  { id: '2', title: 'Empty', content: 'no headings' },
]

describe('buildWikilinkItems heading mode', () => {
  it('filters headings by the text after #', () => {
    expect(buildWikilinkItems('bio#mi', notes)).toEqual([{ kind: 'heading', title: 'Bio', heading: 'Mitosis' }])
  })
  it('lists all headings for a bare #', () => {
    expect(buildWikilinkItems('bio#', notes).map((i) => (i as { heading: string }).heading)).toEqual(['Cells', 'Mitosis'])
  })
  it('returns [] for unresolved title, no headings, or block syntax', () => {
    expect(buildWikilinkItems('nope#x', notes)).toEqual([])
    expect(buildWikilinkItems('empty#', notes)).toEqual([])
  })
})

describe('buildWikilinkItems block mode', () => {
  const bn = [{ id: '1', title: 'Bio', content: 'hello there ^abc\n\nplain para' }]
  it('lists blocks filtered by preview or id', () => {
    const hello = buildWikilinkItems('bio#^hel', bn)
    expect(hello).toHaveLength(1)
    expect(hello[0]).toMatchObject({ kind: 'block', title: 'Bio', noteId: '1', id: 'abc', preview: 'hello there' })
    expect(buildWikilinkItems('bio#^ABC', bn)).toHaveLength(1)
  })
  it('leaves id undefined for a block without one', () => {
    const items = buildWikilinkItems('bio#^plain', bn)
    expect(items).toHaveLength(1)
    expect((items[0] as { id?: string }).id).toBeUndefined()
  })
  it('lists all blocks for a bare #^ and [] for unknown note', () => {
    expect(buildWikilinkItems('bio#^', bn)).toHaveLength(2)
    expect(buildWikilinkItems('nope#^', bn)).toEqual([])
  })
})
