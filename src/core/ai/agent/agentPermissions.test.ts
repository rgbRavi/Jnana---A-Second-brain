// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
import { invoke } from '@tauri-apps/api/core'
import { decide, forgetPluginPermissions, permissionRows, loadPermissions, permissionFingerprint, setPermissionRows } from './agentPermissions'
import { isGranted, setGranted } from './agentStore'
import { registerTool } from './toolRegistry'
import { findPermission } from './permissions'
import { removeInstalledPlugin } from '../../plugins/loader'
import type { AgentDefinition } from './agents'

const mock = vi.mocked(invoke)
const def: AgentDefinition = {
  id: 'a1', version: 1, source: 'user', name: 'A', icon: 'Bot', description: '', instructions: 'x',
  tools: ['search_notes', 'read_note'], scope: 'optional', outputs: [], runs: ['chat', 'background'], limits: { maxSteps: 10 },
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

  it('the most specific named entry wins, in either order', async () => {
    const d = { ...def, tools: ['open_path'] }
    const fp = permissionFingerprint(d, 'jnana.openPath')
    const work = { target: 'C:/Work', label: 'Work', decision: 'allow' as const, fingerprint: fp }
    const secrets = { target: 'C:/Work/Secrets', label: 'Secrets', decision: 'ask' as const, fingerprint: fp }
    const m = findPermission('jnana.openPath')!.matches
    for (const rows of [[work, secrets], [secrets, work]]) {
      await setPermissionRows(d.id, 'jnana.openPath', rows)
      expect(decide(d, 'jnana.openPath', 'C:/Work/Secrets/pw.txt', m)).toBe('ask')
      expect(decide(d, 'jnana.openPath', 'C:/Work/notes.md', m)).toBe('allow')
    }
    await setPermissionRows(d.id, 'jnana.openPath', [{ ...work, decision: 'ask' }, { ...secrets, decision: 'allow' }])
    expect(decide(d, 'jnana.openPath', 'C:/Work/Secrets/pw.txt', m)).toBe('allow')
    expect(decide(d, 'jnana.openPath', 'C:/Work/notes.md', m)).toBe('ask')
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

describe('forgetPluginPermissions', () => {
  const row = (agentId: string, permissionId: string) => ({ agentId, permissionId, target: '*', label: '', decision: 'allow', fingerprint: 'f' })
  const stored = [
    row('com.acme.writer', 'jnana.openApp'),
    row('user:1', 'com.acme.send'),
    row('com.acme.tools.writer', 'jnana.openApp'),
    row('user:1', 'com.acme.tools.send'),
  ]

  it("clears the plugin's agents and permissions, not those of a plugin whose id extends it", async () => {
    mock.mockImplementation((async (cmd: string) => (cmd === 'list_agent_permissions' ? stored : null)) as any)
    await forgetPluginPermissions('com.acme')
    const writes = mock.mock.calls.filter((c) => c[0] === 'set_agent_permissions').map((c) => c[1])
    expect(writes).toEqual([
      { agentId: 'com.acme.writer', permissionId: 'jnana.openApp', rows: [] },
      { agentId: 'user:1', permissionId: 'com.acme.send', rows: [] },
    ])
    expect(permissionRows('com.acme.tools.writer', 'jnana.openApp')).toHaveLength(1)
    expect(permissionRows('user:1', 'com.acme.tools.send')).toHaveLength(1)
  })

  it('an uninstall still counts when forgetting fails', async () => {
    mock.mockImplementation((async (cmd: string) => {
      if (cmd === 'list_agent_permissions') throw new Error('db is locked')
      return null
    }) as any)
    mock.mockClear()
    await expect(removeInstalledPlugin('com.acme')).resolves.toBeUndefined()
    expect(mock.mock.calls.map((c) => c[0])).toContain('list_agent_permissions')
  })
})
