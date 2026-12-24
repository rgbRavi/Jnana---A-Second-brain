// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project
import { describe, expect, it } from 'vitest'
import { applyEdit, changedPart, countOf, fitChange, showHidden, undoEdit, type TextEdit } from './changeText'

const c = (find: string, replace: string) => ({ find, replace })
const editOf = (content: string, find: string, replace: string): TextEdit => {
  const f = fitChange(content, c(find, replace))
  if (f.state !== 'fits') throw new Error(f.state)
  return f.edit
}

describe('fitChange', () => {
  it('fits when the text is there exactly once', () => {
    expect(fitChange('born 1686.', c('1686', '1687'))).toEqual({ state: 'fits', edit: { at: 5, from: '1686', to: '1687', near: { before: 'born ', after: '.' } } })
  })
  it('is outdated when the text is there twice or gone', () => {
    expect(fitChange('1686 1686', c('1686', '1687')).state).toBe('outdated')
    expect(fitChange('born 1690.', c('1686', '1687')).state).toBe('outdated')
    expect(countOf('aaa', 'aa')).toBe(2)
  })
  it('sees a change that is already made', () => {
    expect(fitChange('see [[inertia]] now', c('inertia', '[[inertia]]')).state).toBe('already')
    expect(fitChange('see inertia now', c('inertia', '[[inertia]]')).state).toBe('fits')
    const near = editOf('born 1686.', '1686', '1687').near
    expect(fitChange('born 1687.', { ...c('1686', '1687'), near }).state).toBe('already')
  })
  it('sees it when the replacement holds the original more than once', () => {
    expect(fitChange('x cat, a cat. y', c('cat', 'cat, a cat')).state).toBe('already')
    expect(fitChange('x cat y', c('cat', 'cat, a cat')).state).toBe('fits')
    expect(fitChange('cat, a cat; cat', c('cat', 'cat, a cat')).state).toBe('outdated')
  })
  it('the same new words elsewhere do not make it already done', () => {
    const near = editOf('Newton was born in 1686.', '1686', '1687').near
    expect(fitChange('Newton was born in 1690. Hooke died in 1687, aged 67.', { ...c('1686', '1687'), near }).state).toBe('outdated')
    expect(fitChange('born 1687.', c('1686', '1687')).state).toBe('outdated')
    const link = editOf('see inertia now', 'inertia', '[[inertia]]').near
    expect(fitChange('rewritten: about [[inertia]]', { ...c('inertia', '[[inertia]]'), near: link }).state).toBe('outdated')
    expect(fitChange('1687', { ...c('1686', '1687'), near: { before: '', after: '' } }).state).toBe('already')
  })
  it('adds at the end', () => {
    expect(applyEdit('a\n', { at: 1, from: '\n', to: '\n\nb' })).toBe('a\n\nb')
    expect(fitChange('a\n', c('', 'b'))).toEqual({ state: 'fits', edit: { at: 1, from: '\n', to: '\n\nb', near: { before: 'a', after: '' } } })
    expect(fitChange('', c('', 'b'))).toEqual({ state: 'fits', edit: { at: 0, from: '', to: 'b', near: { before: '', after: '' } } })
    expect(fitChange('a\n\nb\n', c('', 'b')).state).toBe('already')
    expect(fitChange('ab', c('', 'b')).state).toBe('fits')
  })
  it('treats $ patterns as plain text', () => {
    expect(applyEdit('x', { at: 0, from: 'x', to: '$&$1' })).toBe('$&$1')
  })
})

describe('undoEdit', () => {
  const e = editOf('born 1686.', '1686', '1687')
  it('undoes in place or where the text moved, else null', () => {
    expect(undoEdit('born 1687.', e)).toBe('born 1686.')
    expect(undoEdit('He was born 1687.', e)).toBe('He was born 1686.')
    expect(undoEdit('born 1690.', e)).toBeNull()
    expect(undoEdit('in 1687, 1687', e)).toBeNull()
  })
  it.each([
    ['born 1686 here', '1686', '1687'],
    ['1686 was it', '1686', '1687'],
    ['it was 1686', '1686', '1687'],
    ['very very very', 'very very very', 'very'],
    ['a\n', '', 'b'],
    ['', '', 'b'],
  ])('round-trips %j', (x, find, replace) => {
    const edit = editOf(x, find, replace)
    expect(undoEdit(applyEdit(x, edit), edit)).toBe(x)
  })
  it('leaves the same words in a rewritten sentence alone', () => {
    expect(undoEdit('born 1690. Died 1687.', e)).toBeNull()
    const long = editOf('Newton was born in 1686 in Woolsthorpe.', '1686', '1687')
    expect(undoEdit('Newton was born long ago. Hooke died in 1687, aged 67.', long)).toBeNull()
    expect(undoEdit('Isaac Newton was born in 1687 in England.', long)).toBe('Isaac Newton was born in 1686 in England.')
    // the same words twice: the one that kept its surroundings
    expect(undoEdit('1687! Newton was born in 1687 in Woolsthorpe.', long)).toBe('1687! Newton was born in 1686 in Woolsthorpe.')
  })
  it('does not double text that was put back by hand', () => {
    expect(undoEdit('in 1687 AD.', { at: 3, from: '1687 AD', to: '1687' })).toBeNull()
  })
})

describe('display', () => {
  it('cuts off the same start and end', () => {
    expect(changedPart('in 1686.', 'in 1687.')).toEqual({ start: 'in 168', from: '6', to: '7', end: '.' })
    expect(changedPart('aa', 'aaa')).toEqual({ start: 'aa', from: '', to: 'a', end: '' })
    expect(changedPart('a😀', 'a😁')).toEqual({ start: 'a', from: '😀', to: '😁', end: '' })
  })
  it('writes out unseen characters', () => {
    expect(showHidden('a\u202Eb\n')).toBe('a\\u{202E}b\n')
    expect(showHidden('\t\u200B\r')).toBe('\t\\u{200B}\\u{D}')
  })
})
