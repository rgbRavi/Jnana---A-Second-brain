// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
import { invoke } from '@tauri-apps/api/core'
import { decide, forgetPluginPermissions, permissionRows, loadPermissions, permissionFingerprint, setPermissionRows, pruneStalePermissions } from './agentPermissions'
import { isGranted, setGranted } from './agentStore'
import { registerTool } from './toolRegistry'
import { findPermission, registerPermission } from './permissions'
import { removeInstalledPlugin } from '../../plugins/loader'
import { BUILTIN_AGENTS, type AgentDefinition } from './agents'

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

describe('fingerprints of plugin permissions', () => {
  const plugin: AgentDefinition = { ...def, id: 'com.p.writer', source: 'plugin:com.p', tools: ['t.save'] }
  const permission = (action: string) => registerPermission({ id: 'com.p.look', label: 'L', scoped: false, describe: () => action })
  const tools = () => [
    registerTool({ id: 't.save', label: 'S', summary: '', source: 'P', permissions: [{ id: 'jnana.saveFile' }, { id: 'com.p.look' }], make: () => null }),
  ]
  const allow = (d: AgentDefinition, id: string) =>
    setPermissionRows(d.id, id, [{ target: '*', label: '', decision: 'allow', fingerprint: permissionFingerprint(d, id) }])

  it('stay byte for byte the same for user and built-in agents on jnana permissions', () => {
    for (const source of ['user', 'builtin'] as const) {
      const d = { ...def, source, tools: ['save_file', 'open_path', 'open_app'] }
      expect(permissionFingerprint(d, 'jnana.saveFile')).toBe('save_file')
      expect(permissionFingerprint(d, 'jnana.openPath')).toBe('open_app,open_path')
      expect(permissionFingerprint(d, 'jnana.openApp')).toBe('open_app')
    }
  })

  it("an update that rewrites a plugin agent's instructions voids its grants", async () => {
    const off = [permission('look'), ...tools()]
    await allow(plugin, 'jnana.saveFile')
    await allow(plugin, 'com.p.look')
    expect(decide(plugin, 'jnana.saveFile')).toBe('allow')
    const updated = { ...plugin, instructions: 'other' }
    expect(decide(updated, 'jnana.saveFile')).toBe('ask')
    expect(decide(updated, 'com.p.look')).toBe('ask')
    off.forEach((o) => o())
  })

  it('a changed action voids the grant, for any agent', async () => {
    const user = { ...plugin, id: 'user:u', source: 'user' as const }
    const off = tools()
    const first = permission('look up')
    await allow(user, 'com.p.look')
    first()
    const second = permission('email')
    expect(decide(user, 'com.p.look')).toBe('ask')
    second()
    off.forEach((o) => o())
  })

  it('while the permission is not registered the answer is kept but never allows', async () => {
    const user = { ...plugin, id: 'user:off', source: 'user' as const }
    const off = permission('look')
    const offTools = tools()
    await allow(user, 'com.p.look')
    off()
    offTools.forEach((o) => o())
    // even a row written with no action text must not count
    const rows = permissionRows(user.id, 'com.p.look')
    await setPermissionRows(user.id, 'com.p.look', [...rows, { target: 'x', label: 'x', decision: 'allow', fingerprint: permissionFingerprint(user, 'com.p.look') }])
    expect(decide(user, 'com.p.look', 'x')).toBe('ask')
    await pruneStalePermissions(user)
    expect(permissionRows(user.id, 'com.p.look')).toHaveLength(2)
    const back = [permission('look'), ...tools()]
    expect(decide(user, 'com.p.look')).toBe('allow')
    back.forEach((o) => o())
  })
})

// Captured before form-made tools joined the registry: a change here voids users' stored answers.
describe('fingerprints without a form-made tool', () => {
  it('are byte-for-byte what they were', () => {
    const offs = [
      registerPermission({ id: 'com.acme.send', label: 'Send', scoped: false, describe: () => 'send mail (Acme plugin)' }),
      registerTool({ id: 'com.acme.mail', label: 'Mail', summary: '', source: 'Acme', permissions: [{ id: 'com.acme.send' }], make: () => null }),
    ]
    const user: AgentDefinition = { ...def, id: 'user:a', tools: ['search_notes', 'com.acme.mail', 'open_app'] }
    const plugin: AgentDefinition = { ...user, source: 'plugin:com.acme' }
    const kb = BUILTIN_AGENTS.find((a) => a.id === 'builtin:knowledge-base')!
    const fps = (d: AgentDefinition) => ['com.acme.send', 'jnana.openApp', 'jnana.runWithoutAsking'].map((p) => permissionFingerprint(d, p))
    expect(fps(user)).toEqual([
      '["com.acme.mail",{"action":"send mail (Acme plugin)"}]',
      'open_app',
      '[["com.acme.mail","open_app","search_notes"],10,null,null,null]',
    ])
    expect(fps(plugin)).toEqual([
      '["com.acme.mail",{"instructions":"x"},{"action":"send mail (Acme plugin)"}]',
      '["open_app",{"instructions":"x"}]',
      '[["com.acme.mail","open_app","search_notes"],10,null,null,null,{"instructions":"x"}]',
    ])
    expect(fps(kb)).toEqual([
      '["",{"action":"send mail (Acme plugin)"}]',
      '',
      '[["create_note","read_note","read_page","search_notes","web_search"],40,12,15,25]',
    ])
    offs.forEach((off) => off())
  })
})
