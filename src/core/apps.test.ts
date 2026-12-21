// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { closestApps, deleteFileBackups, listApps, openApp, resolveApp, resolveSavePath, saveFile, undoSavedFile } from './apps'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

const code = { name: 'Microsoft VS Code', path: 'C:/P/Microsoft VS Code/Code.exe' }
const edge = { name: 'Microsoft Edge', path: 'C:/P/Edge/msedge.exe' }

describe('apps', () => {
  beforeEach(() => {
    vi.mocked(invoke).mockImplementation(async (cmd) => (cmd === 'list_apps' ? [code, edge] : undefined))
  })

  it('lists once per session', async () => {
    await listApps()
    await listApps()
    expect(vi.mocked(invoke).mock.calls.filter(([c]) => c === 'list_apps')).toHaveLength(1)
  })

  it('resolves exact, named, then a unique partial match', async () => {
    expect(await resolveApp('MICROSOFT EDGE', [])).toEqual(edge)
    expect(await resolveApp('vs code', [])).toEqual(code)
    expect(await resolveApp('spotify', [{ target: 'C:/S/Spotify.exe', label: 'Spotify' }])).toEqual({ name: 'Spotify', path: 'C:/S/Spotify.exe' })
  })

  it('ambiguous or unknown → undefined', async () => {
    expect(await resolveApp('microsoft', [])).toBeUndefined()
    expect(await resolveApp('nope', [])).toBeUndefined()
    expect(await resolveApp('  ', [])).toBeUndefined()
  })

  it('the same app found and named is not ambiguous', async () => {
    expect(await resolveApp('code', [{ target: code.path, label: 'Code editor' }])).toEqual({ name: 'Code editor', path: code.path })
  })

  it('closestApps: named first on ties, then contains, contained, shared words (exe stem too), then A–Z', async () => {
    const obsidian = { target: 'C:/O/Obsidian.exe', label: 'Obsidian' }
    // "code" is a word of the name and the exe stem; Edge shares nothing
    expect(await closestApps('Visual Studio Code', [])).toEqual(['Microsoft VS Code', 'Microsoft Edge'])
    expect(await closestApps('Visual Studio Code', [obsidian])).toEqual(['Microsoft VS Code', 'Obsidian', 'Microsoft Edge'])
    expect(await closestApps('microsoft', [obsidian])).toEqual(['Microsoft Edge', 'Microsoft VS Code', 'Obsidian'])
    expect(await closestApps('Microsoft VS Code Insiders', [])).toEqual(['Microsoft VS Code', 'Microsoft Edge'])
    expect(await closestApps('x', [obsidian], 1)).toEqual(['Obsidian'])
    // the same name named and found is listed once
    expect(await closestApps('edge', [{ target: edge.path, label: 'Microsoft Edge' }])).toEqual(['Microsoft Edge', 'Microsoft VS Code'])
  })

  it('save wrappers pass their arguments through', async () => {
    vi.mocked(invoke).mockResolvedValueOnce({ path: 'C:/C/a.cpp', exists: false })
    expect(await resolveSavePath('C:/C/a.cpp')).toEqual({ path: 'C:/C/a.cpp', exists: false })
    expect(invoke).toHaveBeenCalledWith('resolve_save_path', { path: 'C:/C/a.cpp' })
    vi.mocked(invoke).mockResolvedValueOnce({ hash: 'h', backup: null })
    expect(await saveFile('C:/C/a.cpp', 'int x;', true, 5 * 1024 * 1024, 'r1')).toEqual({ hash: 'h', backup: null })
    expect(invoke).toHaveBeenCalledWith('save_file', { path: 'C:/C/a.cpp', content: 'int x;', overwrite: true, maxBytes: 5 * 1024 * 1024, runId: 'r1' })
    await undoSavedFile({ path: 'C:/C/a.cpp', created: true, hash: 'h' })
    expect(invoke).toHaveBeenCalledWith('undo_saved_file', { path: 'C:/C/a.cpp', hash: 'h', backup: null })
    await undoSavedFile({ path: 'C:/C/a.cpp', created: false, hash: 'h', backup: 'r1-1' })
    expect(invoke).toHaveBeenCalledWith('undo_saved_file', { path: 'C:/C/a.cpp', hash: 'h', backup: 'r1-1' })
    await deleteFileBackups('r1')
    expect(invoke).toHaveBeenCalledWith('delete_file_backups', { runId: 'r1' })
  })

  it('openApp sends a null arg when none', async () => {
    await openApp('C:/x.exe')
    expect(invoke).toHaveBeenCalledWith('open_app', { path: 'C:/x.exe', arg: null })
  })
})
