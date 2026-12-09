// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { beforeEach, describe, expect, it } from 'vitest'
import { readSavedZoom, saveZoom } from './pdfZoom'

describe('pdf zoom memory', () => {
  beforeEach(() => localStorage.clear())

  it('defaults to fit-width, then remembers per file with last-used as the fallback', () => {
    expect(readSavedZoom('a.pdf')).toBe('fit-width')
    saveZoom('a.pdf', 1.5)
    saveZoom('b.pdf', 'fit-width')
    expect(readSavedZoom('a.pdf')).toBe(1.5)
    expect(readSavedZoom('b.pdf')).toBe('fit-width')
    saveZoom('b.pdf', 2)
    expect(readSavedZoom('new.pdf')).toBe(2) // never opened → last used
  })

  it('survives corrupt storage and clamps out-of-range values', () => {
    localStorage.setItem('jnana.pdf.zoom.v1', '{not json')
    expect(readSavedZoom('a.pdf')).toBe('fit-width')
    localStorage.setItem('jnana.pdf.zoom.v1', JSON.stringify({ files: { a: 99, b: 'huge' } }))
    expect(readSavedZoom('a')).toBe(5)
    expect(readSavedZoom('b')).toBe('fit-width')
  })

  it('drops the least recently saved files past the cap', () => {
    for (let i = 0; i < 201; i++) saveZoom(`f${i}.pdf`, 1 + i / 1000)
    saveZoom('f1.pdf', 3) // touched → newest, survives
    const files = JSON.parse(localStorage.getItem('jnana.pdf.zoom.v1')!).files
    expect(Object.keys(files)).toHaveLength(200)
    expect(files['f0.pdf']).toBeUndefined()
    expect(files['f1.pdf']).toBe(3)
  })
})
