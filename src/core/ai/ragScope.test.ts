// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('./provider', () => ({ getEmbeddingProvider: () => ({ embed: async () => [[1, 0]] }) }))

import { invoke } from '@tauri-apps/api/core'
import { retrieve, setRetrievalScope, getRetrievalScope, setVaultScope } from './rag'
import type { AiConfig } from '../../types'

const hit = (noteId: string) => ({ noteId, text: 't', score: 1 })

describe('retrieval scope', () => {
  beforeEach(() => {
    setRetrievalScope(null)
    vi.mocked(invoke).mockResolvedValue([hit('a'), hit('b')])
  })

  it('an empty scope returns nothing, never vault-wide hits', async () => {
    setRetrievalScope(new Set())
    expect(getRetrievalScope()?.size).toBe(0)
    expect(await retrieve('q', {} as AiConfig)).toEqual([])
  })

  it('null scope is unrestricted; a set filters', async () => {
    expect(await retrieve('q', {} as AiConfig)).toHaveLength(2)
    setRetrievalScope(new Set(['a']))
    expect((await retrieve('q', {} as AiConfig)).map((h) => h.noteId)).toEqual(['a'])
  })

  it('an empty vault returns nothing, never other vaults\' notes', async () => {
    setVaultScope(new Set())
    expect(await retrieve('q', {} as AiConfig)).toEqual([])
    setVaultScope(null)
  })

  it('an explicit note set overrides the active vault', async () => {
    setVaultScope(new Set(['a']))
    expect((await retrieve('q', {} as AiConfig, 8, new Set(['b']))).map((h) => h.noteId)).toEqual(['b'])
    setVaultScope(null)
  })
})
