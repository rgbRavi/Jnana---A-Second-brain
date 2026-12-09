// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect } from 'vitest'
import { pagesForQuestion, shareRoundRobin } from './pdfPages'

const paper = [
  'Attention Is All You Need. Abstract: we propose the transformer',
  'Introduction. Recurrent networks are slow. See Figure 1 for the model.',
  'Figure 1: The transformer architecture with encoder and decoder stacks.',
  'Results. Table 2: BLEU scores on newstest2014. Beam search helps.',
  'Conclusion. The transformer is fast.',
]

describe('pagesForQuestion', () => {
  it('takes pages the question names, ranges included', () => {
    expect(pagesForQuestion('what is on page 4?', paper, true)).toEqual([4])
    expect(pagesForQuestion('summarize pages 2-3', paper, true)).toEqual([2, 3])
    expect(pagesForQuestion('see pp. 9', paper, true)).toEqual([]) // past the end
  })

  it('finds a figure by its caption first, then its mentions', () => {
    expect(pagesForQuestion('explain Figure 1', paper, true)).toEqual([3, 2])
    expect(pagesForQuestion('what does fig. 1 show', paper, false)).toEqual([3, 2])
    expect(pagesForQuestion('read table 2', paper, true)).toEqual([4])
  })

  it('ranks pages by the question’s distinctive words for a new PDF', () => {
    expect(pagesForQuestion('how do the BLEU scores compare with beam search', paper, true)[0]).toBe(4)
  })

  it('falls back to the opening pages for a new PDF, nothing for an earlier one', () => {
    expect(pagesForQuestion('summarize this', paper, true)).toEqual([1, 2, 3, 4, 5])
    expect(pagesForQuestion('summarize this', paper, false)).toEqual([])
    expect(pagesForQuestion('how do the BLEU scores compare', paper, false)).toEqual([])
  })

  it('uses the opening pages of a scanned PDF unless pages are named', () => {
    const scanned = ['', '', '']
    expect(pagesForQuestion('what is figure 2', scanned, true)).toEqual([1, 2, 3])
    expect(pagesForQuestion('read page 2', scanned, false)).toEqual([2])
  })
})

describe('shareRoundRobin', () => {
  it('takes turns so one PDF can’t use the whole cap', () => {
    expect(shareRoundRobin([[1, 2, 3, 4], [7, 8], [5]], 5)).toEqual([[1, 2], [7, 8], [5]])
    expect(shareRoundRobin([[1, 2, 3]], 0)).toEqual([[]])
  })
})
