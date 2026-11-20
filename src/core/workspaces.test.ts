// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi } from 'vitest'
import type { Note } from '../types'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

import { invoke } from '@tauri-apps/api/core'
import { noteWorkspaceNames, workspaceNamesFor } from './workspaces'

describe('noteWorkspaceNames', () => {
  it('maps notes to their workspaces', async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === 'list_workspaces')
        return [
          { id: 'w1', name: 'Physics', vaultId: 'v1' },
          { id: 'w2', name: 'Exam', vaultId: 'v2' },
        ]
      if (cmd === 'list_workspace_notes') {
        const id = (args as { workspaceId: string }).workspaceId
        return id === 'w1' ? [{ noteId: 'a' }, { noteId: 'b' }] : [{ noteId: 'b' }]
      }
      return undefined
    })
    const map = await noteWorkspaceNames()
    expect(map.get('a')).toEqual([{ name: 'Physics', vaultId: 'v1' }])
    expect(map.get('b')).toEqual([
      { name: 'Physics', vaultId: 'v1' },
      { name: 'Exam', vaultId: 'v2' },
    ])
    expect(map.get('zzz')).toBeUndefined()
  })
})

describe('workspaceNamesFor', () => {
  it("keeps only the note's vault and sorts", () => {
    const map = new Map([
      ['a', [
        { name: 'Zed', vaultId: 'v1' },
        { name: 'Other vault', vaultId: 'v2' },
        { name: 'Alpha', vaultId: 'v1' },
      ]],
      ['d', [
        { name: 'Def', vaultId: 'vault-default' },
        { name: 'Elsewhere', vaultId: 'v1' },
      ]],
    ])
    expect(workspaceNamesFor(map, { id: 'a', vaultId: 'v1' } as Note)).toEqual(['Alpha', 'Zed'])
    expect(workspaceNamesFor(map, { id: 'd' } as Note)).toEqual(['Def'])
    expect(workspaceNamesFor(map, { id: 'none' } as Note)).toEqual([])
  })
})
