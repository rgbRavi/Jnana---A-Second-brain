// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, beforeEach, vi } from 'vitest'

const KEY = 'jnana.workspace.scope.v1'
const fresh = () => import('./useWorkspaceScope')

describe('useWorkspaceScope store', () => {
  beforeEach(() => {
    vi.resetModules()
    localStorage.clear()
  })

  it('defaults to null (All notes)', async () => {
    expect((await fresh()).getWorkspaceScope()).toBeNull()
  })

  it('persists under jnana.workspace.scope.v1', async () => {
    ;(await fresh()).setWorkspaceScope('ws1')
    expect(localStorage.getItem(KEY)).toBe('"ws1"')
    vi.resetModules()
    expect((await fresh()).getWorkspaceScope()).toBe('ws1')
  })

  it('ignores corrupt storage', async () => {
    for (const bad of ['{', '{}', '42', 'null']) {
      vi.resetModules()
      localStorage.setItem(KEY, bad)
      expect((await fresh()).getWorkspaceScope()).toBeNull()
    }
  })

  it('ignores the legacy AI scope', async () => {
    localStorage.setItem('jnana.ai.scope', '{"mode":"workspace","workspaceId":"ws1"}')
    expect((await fresh()).getWorkspaceScope()).toBeNull()
  })

  it('resolveScope keeps a workspace in the active vault', async () => {
    const { resolveScope } = await fresh()
    expect(resolveScope('a', [{ id: 'a', vaultId: 'v1' }], 'v1')).toBe('a')
  })

  it('resolveScope drops a missing or other-vault workspace', async () => {
    const { resolveScope } = await fresh()
    expect(resolveScope('a', [], 'v1')).toBeNull()
    expect(resolveScope('a', [{ id: 'a', vaultId: 'v2' }], 'v1')).toBeNull()
    expect(resolveScope(null, [{ id: 'a', vaultId: 'v1' }], 'v1')).toBeNull()
  })
})
