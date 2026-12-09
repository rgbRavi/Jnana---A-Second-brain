// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect } from 'vitest'
import {
  renameWikilinks,
  detectWikilinkContext,
  extractWikilinkTitles,
  normalizeTitle,
  pseudoNodeId,
  resolveNoteByTitle,
  parseWikilink,
} from './wikilinks'

describe('extractWikilinkTitles', () => {
  it('pulls trimmed titles and drops empties', () => {
    expect(extractWikilinkTitles('see [[ Alpha ]] and [[Beta]] plus [[]]')).toEqual(['Alpha', 'Beta'])
  })
})

describe('resolveNoteByTitle', () => {
  const notes = [{ id: '1', title: 'Alpha' }, { id: '2', title: 'Beta Note' }]
  it('matches case-insensitively', () => {
    expect(resolveNoteByTitle('alpha', notes)?.id).toBe('1')
    expect(resolveNoteByTitle('BETA note', notes)?.id).toBe('2')
  })
  it('returns undefined for an unresolved title', () => {
    expect(resolveNoteByTitle('Gamma', notes)).toBeUndefined()
  })
})

describe('pseudoNodeId', () => {
  it('is stable and normalized', () => {
    expect(pseudoNodeId(' New Idea ')).toBe('pseudo:new idea')
    expect(pseudoNodeId('New Idea')).toBe(pseudoNodeId('new idea'))
  })
})

describe('normalizeTitle', () => {
  it('trims and lowercases', () => {
    expect(normalizeTitle('  Foo Bar ')).toBe('foo bar')
  })
})

describe('detectWikilinkContext', () => {
  it('opens with an empty query right after [[', () => {
    expect(detectWikilinkContext('[[', 2)).toEqual({ contentStart: 2, query: '', hasClose: false })
  })

  it('opens inside [[]] and flags the trailing close', () => {
    expect(detectWikilinkContext('[[]]', 2)).toEqual({ contentStart: 2, query: '', hasClose: true })
  })

  it('captures the query typed after [[', () => {
    const doc = 'note body [[foo'
    expect(detectWikilinkContext(doc, doc.length)).toEqual({ contentStart: 12, query: 'foo', hasClose: false })
  })

  it('uses the nearest open bracket when several exist', () => {
    const doc = '[[a]] [[b'
    expect(detectWikilinkContext(doc, doc.length)).toEqual({ contentStart: 8, query: 'b', hasClose: false })
  })

  it('does not re-trigger on a finished [[Foo]]', () => {
    const doc = '[[Foo]]'
    expect(detectWikilinkContext(doc, doc.length)).toBeNull()
  })

  it('rejects a query spanning a newline', () => {
    const doc = '[[foo\nbar'
    expect(detectWikilinkContext(doc, doc.length)).toBeNull()
  })

  it('returns null with no open bracket', () => {
    expect(detectWikilinkContext('plain text', 10)).toBeNull()
  })
})

describe('resolveNoteByTitle vault scope', () => {
  const notes = [
    { id: 'x', title: 'Shared', vaultId: 'v2' },
    { id: 'y', title: 'Shared', vaultId: null },
  ]
  it('matches only the given vault (null = default vault)', () => {
    expect(resolveNoteByTitle('shared', notes, 'vault-default')?.id).toBe('y')
    expect(resolveNoteByTitle('shared', notes, 'v2')?.id).toBe('x')
    expect(resolveNoteByTitle('shared', notes, 'v3')).toBeUndefined()
  })
})

describe('renameWikilinks', () => {
  it('rewrites matching links case-insensitively and leaves others alone', () => {
    expect(renameWikilinks('see [[ old title ]], [[Old Title]] and [[Other]]', 'Old title', 'New')).toBe(
      'see [[New]], [[New]] and [[Other]]',
    )
  })
  it('is a no-op for an empty source title', () => {
    expect(renameWikilinks('[[]] [[a]]', '  ', 'b')).toBe('[[]] [[a]]')
  })
})

describe('parseWikilink', () => {
  it('plain', () => expect(parseWikilink(' Bio ')).toEqual({ title: 'Bio' }))
  it('heading', () => expect(parseWikilink('Bio#Cells ')).toEqual({ title: 'Bio', part: { heading: 'Cells' } }))
  it('block', () => expect(parseWikilink('Bio#^ab12')).toEqual({ title: 'Bio', part: { blockId: 'ab12' } }))
  it('alias', () => expect(parseWikilink('Bio|biology')).toEqual({ title: 'Bio', alias: 'biology' }))
  it('alias holding # and |', () => expect(parseWikilink('A|see #3 | x')).toEqual({ title: 'A', alias: 'see #3 | x' }))
  it('same-note heading', () => expect(parseWikilink('#Cells')).toEqual({ title: '', part: { heading: 'Cells' } }))
})
it('extractWikilinkTitles strips parts, aliases and counts embeds', () => {
  expect(extractWikilinkTitles('![[Bio#Cells]] [[Chem|c]] [[#Local]]')).toEqual(['Bio', 'Chem'])
})
it('renameWikilinks keeps part and alias', () => {
  expect(renameWikilinks('![[Bio#^x1]] [[bio|b]]', 'Bio', 'Biology')).toBe('![[Biology#^x1]] [[Biology|b]]')
})
