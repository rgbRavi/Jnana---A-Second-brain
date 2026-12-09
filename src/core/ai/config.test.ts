// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it, vi } from 'vitest'

vi.mock('../ipc', () => ({ invoke: vi.fn() }))

import { defaultConfig, fromStoredConfig, hasWebSearch } from './config'

describe('hasWebSearch', () => {
  const base = defaultConfig()
  it('brave/tavily need a saved key', () => {
    expect(hasWebSearch({ ...base, webSearchProvider: 'brave' })).toBe(false)
    expect(hasWebSearch({ ...base, webSearchProvider: 'brave', hasWebSearchApiKey: true })).toBe(true)
    expect(hasWebSearch({ ...base, webSearchProvider: 'tavily', hasWebSearchApiKey: true })).toBe(true)
  })
  it('searxng needs a base URL', () => {
    expect(hasWebSearch({ ...base, webSearchProvider: 'searxng', webSearchBaseUrl: 'http://x' })).toBe(true)
    expect(hasWebSearch({ ...base, webSearchProvider: 'searxng', webSearchBaseUrl: ' ' })).toBe(false)
  })
  it('needs a saved key for ollama and exa', () => {
    expect(hasWebSearch({ ...base, webSearchProvider: 'ollama' })).toBe(false)
    expect(hasWebSearch({ ...base, webSearchProvider: 'exa', hasWebSearchApiKey: true })).toBe(true)
  })
  it('keeps ollama and exa as web search providers, falls back to brave otherwise', () => {
    // A stored chat URL: an empty config short-circuits to the defaults.
    const saved = { chatBaseUrl: 'http://localhost:11434' }
    expect(fromStoredConfig({ ...saved, webSearchProvider: 'ollama' }).webSearchProvider).toBe('ollama')
    expect(fromStoredConfig({ ...saved, webSearchProvider: 'exa' }).webSearchProvider).toBe('exa')
    expect(fromStoredConfig({ ...saved, webSearchProvider: 'bing' as never }).webSearchProvider).toBe('brave')
  })
})
