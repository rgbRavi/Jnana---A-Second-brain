// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project
import { describe, expect, it } from 'vitest'
import { addBlockId, findSlice, listBlocks, listHeadings, newBlockId, replaceSlice } from './noteSlices'

const edit = (c: string, p: Parameters<typeof findSlice>[1]) => {
  const s = findSlice(c, p)
  return s && c.slice(s.editFrom, s.editTo)
}

describe('noteSlices', () => {
  it('finds heading sections', () => {
    const c = '# A\nx\n## B\ny\n# C\nz'
    expect(edit(c, { heading: 'a' })).toBe('x\n## B\ny')
    expect(edit(c, { heading: 'B' })).toBe('y')
    expect(edit(c, { heading: 'C' })).toBe('z')
  })
  it('first duplicate wins', () => {
    const c = '# A\none\n# A\ntwo'
    expect(edit(c, { heading: 'A' })).toBe('one')
    expect(replaceSlice(c, { heading: 'A' }, 'ONE')).toBe('# A\nONE\n# A\ntwo')
  })
  it('ignores headings in fences', () => {
    expect(findSlice('```\n# A\n```\n', { heading: 'A' })).toBeNull()
    expect(listHeadings('```\n# A\n```\n## Real')).toEqual([{ text: 'Real', level: 2 }])
  })
  it('finds paragraph blocks and keeps the marker', () => {
    const c = 'p1\n\nhello there ^ab12\n\np3'
    expect(edit(c, { blockId: 'ab12' })).toBe('hello there')
    expect(replaceSlice(c, { blockId: 'ab12' }, 'bye')).toBe('p1\n\nbye ^ab12\n\np3')
  })
  it('finds list block with own-line marker', () => {
    const c = '- a\n- b\n^lst\n\nafter'
    expect(edit(c, { blockId: 'lst' })).toBe('- a\n- b')
    expect(replaceSlice(c, { blockId: 'lst' }, '- z')).toBe('- z\n^lst\n\nafter')
  })
  it('returns null when missing, whole note for undefined', () => {
    expect(findSlice('x', { heading: 'Q' })).toBeNull()
    expect(findSlice('x', { blockId: 'q' })).toBeNull()
    expect(replaceSlice('x', { blockId: 'q' }, 'y')).toBeNull()
    expect(edit('hello\nworld', undefined)).toBe('hello\nworld')
  })
  it('listHeadings / listBlocks shapes', () => {
    expect(listHeadings('# A\n### B ##\ntext')).toEqual([{ text: 'A', level: 1 }, { text: 'B', level: 3 }])
    const b = listBlocks('one ^x1\n\ntwo')
    expect(b).toEqual([
      { id: 'x1', preview: 'one', from: 0, to: 7 },
      { preview: 'two', from: 9, to: 12 },
    ])
  })
  it('addBlockId + newBlockId', () => {
    const seq = (() => { let i = 0; return () => (i++ < 6 ? 0 : 0.5) })()
    const id = newBlockId(new Set(['aaaaaa']), seq)
    expect(id).toMatch(/^[a-z0-9]{6}$/)
    expect(id).not.toBe('aaaaaa')
    const c = 'one\n\n- a\n- b\n\nl1\nl2'
    const bs = listBlocks(c)
    const r = addBlockId(c, bs[0])
    expect(r.content).toBe(`one ^${r.id}\n\n- a\n- b\n\nl1\nl2`)
    const r2 = addBlockId(c, { from: 5, to: 12 }) // whole list
    expect(r2.content).toBe(`one\n\n- a\n- b\n^${r2.id}\n\nl1\nl2`)
    const r3 = addBlockId(c, bs[3]) // multi-line paragraph: inline
    expect(r3.content).toBe(`one\n\n- a\n- b\n\nl1\nl2 ^${r3.id}`)
  })
  it('list items are blocks', () => {
    const c = '- a ^x\n- b'
    expect(edit(c, { blockId: 'x' })).toBe('- a')
    expect(replaceSlice(c, { blockId: 'x' }, '- z')).toBe('- z ^x\n- b')
    const c3 = '- a\n- b\n  more ^y\n- c'
    expect(edit(c3, { blockId: 'y' })).toBe('- b\n  more')
  })
  it('headings are not part of paragraphs', () => {
    expect(edit('# H\npara ^p1', { blockId: 'p1' })).toBe('para')
    expect(listBlocks('# H\npara').map((b) => b.preview)).toEqual(['para'])
  })
  it('strips alignment marker from headings', () => {
    expect(listHeadings('## [align:center]Title')).toEqual([{ text: 'Title', level: 2 }])
    expect(edit('## [align:center]Title\nbody', { heading: 'Title' })).toBe('body')
  })
})
