// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
import { invoke } from '@tauri-apps/api/core'
import { decide, loadPermissions, permissionFingerprint, setPermissionRows } from './agentPermissions'
import { isGranted, setGranted } from './agentStore'
import { registerTool } from './toolRegistry'
import type { AgentDefinition } from './agents'

const mock = vi.mocked(invoke)
const def: AgentDefinition = {
  id: 'a1', version: 1, source: 'user', name: 'A', icon: 'Bot', description: '', instructions: 'x',
  tools: ['search_notes', 'read_note'], scope: 'optional', output: 'answer', runs: ['chat', 'background'], limits: { maxSteps: 10 },
}
const stubPart = { id: 'test.opener', label: 'Opener', description: '', permissions: [{ id: 'jnana.openApp' }] } as any
let unregister: (() => void) | null = null
const withStub = (d: AgentDefinition) => ({ ...d, tools: [...d.tools, 'test.opener'] })

beforeEach(async () => {
  mock.mockReset()
  mock.mockImplementation((async (cmd: string) => (cmd === 'list_agent_permissions' ? [] : null)) as any)
  await loadPermissions()
  unregister?.()
  unregister = null
})

describe('agent permissions', () => {
  it('defaults to ask', () => expect(decide(def, 'jnana.openApp', 'C:/code.exe')).toBe('ask'))

  it('a named allow wins; Only named refuses others', async () => {
    unregister = registerTool(stubPart)
    const d = withStub(def)
    const fp = permissionFingerprint(d, 'jnana.openApp')
    await setPermissionRows(d.id, 'jnana.openApp', [
      { target: '*', label: '', decision: 'refuse', fingerprint: fp },
      { target: 'C:/code.exe', label: 'VS Code', decision: 'allow', fingerprint: fp },
    ])
    expect(decide(d, 'jnana.openApp', 'C:/code.exe')).toBe('allow')
    expect(decide(d, 'jnana.openApp', 'C:/notepad.exe')).toBe('refuse')
  })

  it('stale rows are ignored', async () => {
    unregister = registerTool(stubPart)
    const d = withStub(def)
    await setPermissionRows(d.id, 'jnana.openApp', [{ target: '*', label: '', decision: 'allow', fingerprint: permissionFingerprint(d, 'jnana.openApp') }])
    expect(decide(d, 'jnana.openApp')).toBe('allow')
    expect(decide({ ...d, tools: ['search_notes'] }, 'jnana.openApp')).toBe('ask')
  })

  it('adding an unrelated tool keeps tool permissions', async () => {
    unregister = registerTool(stubPart)
    const d = withStub(def)
    await setPermissionRows(d.id, 'jnana.openApp', [{ target: '*', label: '', decision: 'allow', fingerprint: permissionFingerprint(d, 'jnana.openApp') }])
    expect(decide({ ...d, tools: [...d.tools, 'web_search'] }, 'jnana.openApp')).toBe('allow')
  })

  it('isGranted reads Run without asking', async () => {
    await setGranted(def, true)
    expect(isGranted(def)).toBe(true)
    expect(isGranted({ ...def, limits: { maxSteps: 11 } })).toBe(false)
    await setGranted(def, false)
    expect(isGranted(def)).toBe(false)
  })
})
