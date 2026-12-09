// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi } from 'vitest'
import type { Note } from '../types'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

import { invoke } from '@tauri-apps/api/core'
import { noteWorkspaceNames, workspaceNamesFor, archiveWorkspace, unarchiveWorkspace, isArchived } from './workspaces'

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

describe('archive helpers', () => {
  const ws = { id: 'w1', name: 'W', icon: 'x', description: '', vaultId: 'v', createdAt: 1, updatedAt: 1 }
  const lastCall = () => { const c = vi.mocked(invoke).mock.calls; return c[c.length - 1] }
  const saved = () => (lastCall()[1] as { workspace: { archivedAt: number | null } }).workspace

  it('archiveWorkspace sets archivedAt and saves', async () => {
    vi.mocked(invoke).mockResolvedValue(undefined)
    await archiveWorkspace(ws)
    expect(lastCall()[0]).toBe('save_workspace')
    expect(typeof saved().archivedAt).toBe('number')
  })

  it('unarchiveWorkspace clears it', async () => {
    vi.mocked(invoke).mockResolvedValue(undefined)
    await unarchiveWorkspace({ ...ws, archivedAt: 5 })
    expect(saved().archivedAt).toBeNull()
  })

  it('isArchived', () => {
    expect(isArchived({ archivedAt: 5 })).toBe(true)
    expect(isArchived({ archivedAt: null })).toBe(false)
    expect(isArchived({})).toBe(false)
  })
})
