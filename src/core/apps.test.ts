// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { invoke } from '@tauri-apps/api/core'
import { listApps, openApp, resolveApp } from './apps'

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

  it('openApp sends a null arg when none', async () => {
    await openApp('C:/x.exe')
    expect(invoke).toHaveBeenCalledWith('open_app', { path: 'C:/x.exe', arg: null })
  })
})
