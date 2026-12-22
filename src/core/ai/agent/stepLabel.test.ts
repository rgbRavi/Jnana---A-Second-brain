// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it } from 'vitest'
import { stepLabel } from './stepLabel'
import { registerTool } from './toolRegistry'

const s = (tool: string, args: Record<string, unknown> = {}, result = '') => stepLabel({ tool, args, result })

describe('stepLabel', () => {
  it('labels a raw web search with its query and result count', () => {
    expect(s('web_search', { query: 'newton laws' }, 'R1. a\nR2. b')).toBe('Searched: newton laws (2 results)')
    expect(s('web_search', { query: 'x' }, 'No results.')).toBe('Searched: x (0 results)')
    expect(s('web_search', { query: 'x' }, 'Searched: x (1 result)')).toBe('Searched: x (1 result)')
  })
  it('labels a page read', () => {
    expect(s('read_page', {}, '<page n="3" url="https://en.wikipedia.org/wiki/X">')).toBe('Read page 3 — en.wikipedia.org')
    expect(s('read_page', { url: 'https://a.com/p' })).toBe('Read a.com')
    expect(s('read_page', { result: 2 })).toBe('Read result 2')
    expect(s('read_page', {}, 'Read page 1 — a.com')).toBe('Read page 1 — a.com')
  })
  it('labels note tools and rate limits', () => {
    expect(s('create_note', { title: 'First law' })).toBe('create_note: First law')
    expect(s('search_notes', { query: 'force' })).toBe('search_notes: force')
    expect(s('recent_notes')).toBe('recent_notes')
    expect(s('rate_limit')).toBe('Waiting — rate limited')
    expect(stepLabel({ tool: 'save_file', args: { path: 'x' }, result: 'Saved C:\\Code\\hello.cpp.' })).toBe('Saved hello.cpp')
    expect(stepLabel({ tool: 'save_file', args: {}, result: 'That file already exists.' })).toBe('save_file')
  })
  it('labels a plugin tool’s step with its label', () => {
    const off = registerTool({ id: 'com.acme.weather.forecast', label: 'Forecast', summary: 's', source: 'Weather', make: () => null })
    try {
      expect(s('com_acme_weather_forecast')).toBe('Forecast')
      expect(s('com_acme_weather_forecast', { query: 'Pune' })).toBe('Forecast: Pune')
    } finally { off() }
  })
  it('leaves a built-in plugin’s jnana tool as it was', () => {
    const off = registerTool({ id: 'jnana.create_quiz', name: 'create_quiz', label: 'Create quiz', summary: 's', source: 'Quiz', make: () => null })
    try {
      expect(s('create_quiz', { title: 'Cells' })).toBe('create_quiz: Cells')
    } finally { off() }
  })
})
