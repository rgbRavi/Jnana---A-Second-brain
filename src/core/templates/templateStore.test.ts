// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
vi.mock('./builtins', () => ({
  BUILTIN_TEMPLATES: ['one', 'two'].map((n) => ({
    id: `builtin:${n}`, version: 1, source: 'builtin', name: n, icon: 'x', description: '', fields: [], title: n, body: '',
  })),
}))

import { invoke } from '@tauri-apps/api/core'
import { parseTemplateFile } from './template'
import { getTemplates, isChanged, loadTemplates, registerPluginTemplate, saveTemplate, unregisterPluginTemplates } from './templateStore'

const row = (id: string, name: string, definition?: string) => ({
  id, createdAt: 1, updatedAt: 1,
  definition: definition ?? JSON.stringify({ version: 1, name, fields: [], title: name, body: '' }),
})
const names = () => getTemplates().map((t) => t.name)

beforeEach(() => { vi.mocked(invoke).mockReset() })

describe('templateStore', () => {
  it('skips an invalid row, loads the rest, and replaces a built-in in place', async () => {
    vi.mocked(invoke).mockResolvedValue([row('user:b', 'Bee'), row('user:x', '', '{oops'), row('builtin:one', 'My one'), row('user:a', 'Ant')])
    await loadTemplates()
    expect(names()).toEqual(['My one', 'two', 'Ant', 'Bee'])
    expect(isChanged('builtin:one')).toBe(true)
    expect(isChanged('builtin:two')).toBe(false)
    expect(getTemplates()).toBe(getTemplates())
  })

  it('leaves the list alone when a save fails', async () => {
    vi.mocked(invoke).mockResolvedValue([])
    await loadTemplates()
    const before = getTemplates()
    vi.mocked(invoke).mockRejectedValue('disk full')
    await expect(saveTemplate({ ...before[0], id: '', name: 'New' })).rejects.toBe('disk full')
    expect(getTemplates()).toBe(before)
  })

  it('gives a new template a user id', async () => {
    vi.mocked(invoke).mockResolvedValue(undefined)
    const saved = await saveTemplate({ ...getTemplates()[0], id: '', name: 'New' }, [['a', 'b']])
    expect(saved.id).toMatch(/^user:/)
    expect(saved.source).toBe('user')
    expect(invoke).toHaveBeenCalledWith('save_note_template', expect.objectContaining({ renames: [['a', 'b']] }))
  })
})

describe('plugin templates', () => {
  const raw = (id: string, name = id) => ({ id, name, fields: [], title: name, body: '' })
  const ofPlugins = () => getTemplates().filter((t) => t.source.startsWith('plugin:'))

  it('lists them last, replaces by id, and takes back one plugin only', () => {
    expect(registerPluginTemplate('p', raw('a', 'Zed'))).toBeNull()
    expect(getTemplates()[getTemplates().length - 1]).toMatchObject({ id: 'plugin:p:a', source: 'plugin:p', name: 'Zed' })
    registerPluginTemplate('p', raw('a', 'Yak'))
    registerPluginTemplate('q', raw('b'))
    expect(ofPlugins().map((t) => t.name)).toEqual(['b', 'Yak'])
    unregisterPluginTemplates('p')
    expect(ofPlugins().map((t) => t.id)).toEqual(['plugin:q:b'])
    unregisterPluginTemplates('q')
  })

  it('says why it refused one', () => {
    for (let i = 0; i < 20; i++) expect(registerPluginTemplate('p', raw(`t${i}`))).toBeNull()
    expect(registerPluginTemplate('p', raw('t20'))).toMatch(/20/)
    expect(registerPluginTemplate('p', raw('t0'))).toBeNull()
    expect(registerPluginTemplate('p', raw('bad id'))).toMatch(/id/)
    expect(registerPluginTemplate('p', { ...raw('t0'), body: 5 })).toMatch(/body/)
    unregisterPluginTemplates('p')
  })

  it("can't be saved over, or claimed by an imported file", async () => {
    registerPluginTemplate('p', raw('a'))
    await expect(saveTemplate(ofPlugins()[0])).rejects.toThrow()
    expect(invoke).not.toHaveBeenCalled()
    const parsed = parseTemplateFile(JSON.stringify({ ...raw('a'), source: 'plugin:p' }))
    expect(parsed.ok && parsed.template.source).toBe('user')
    unregisterPluginTemplates('p')
  })
})
