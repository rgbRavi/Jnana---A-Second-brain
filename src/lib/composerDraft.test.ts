// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'

describe('composerDraft', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.resetModules()
    vi.useFakeTimers()
  })

  it('restores a saved draft after a reload', async () => {
    const a = await import('./composerDraft')
    a.saveComposerDraft({ title: 't', content: 'c', tags: ['x'], favourite: true })
    vi.advanceTimersByTime(400)
    vi.resetModules()
    const b = await import('./composerDraft')
    expect(b.loadComposerDraft()).toEqual({ title: 't', content: 'c', tags: ['x'], favourite: true })
  })

  it('does not restore a cleared draft, even if a write was queued', async () => {
    const a = await import('./composerDraft')
    a.saveComposerDraft({ title: 't', content: 'c', tags: [], favourite: false })
    a.clearComposerDraft()
    vi.advanceTimersByTime(400)
    vi.resetModules()
    const b = await import('./composerDraft')
    expect(b.loadComposerDraft().content).toBe('')
  })

  it('flush writes immediately', async () => {
    const a = await import('./composerDraft')
    a.saveComposerDraft({ title: '', content: 'late', tags: [], favourite: false })
    a.flushComposerDraft()
    expect(a.loadComposerDraft().content).toBe('late')
  })

  it('writes under the vault active when queued, not when flushed', async () => {
    const v = await import('./activeVault')
    const a = await import('./composerDraft')
    v.setActiveVaultId('v1')
    a.saveComposerDraft({ title: '', content: 'one', tags: [], favourite: false })
    v.setActiveVaultId('v2')
    a.flushComposerDraft()
    expect(a.loadComposerDraft().content).toBe('')
    v.setActiveVaultId('v1')
    expect(a.loadComposerDraft().content).toBe('one')
  })
})
