// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, afterEach } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(() => Promise.resolve(null)) }))
vi.mock('./pluginLog', async (original) => ({ ...(await original<object>()), pluginLog: vi.fn() }))

import { pluginRegistry } from './pluginRegistry'
import { pluginLog } from './pluginLog'
import { quizPlugin } from '../plugins/quiz'
import { findOutput } from '../core/ai/agent/outputRegistry'
import { findTool, listTools } from '../core/ai/agent/toolRegistry'
import { findPermission } from '../core/ai/agent/permissions'
import type { PluginContext } from './pluginApi'
import type { Plugin } from '../types'

const IDS = ['a.none', 'a.granted', 'a.trusted', 'jnana.fake', 'a.parts', 'a.throws']

function add(ctx: PluginContext) {
  ctx.ai!.registerPermission({ id: 'go', label: 'Go', action: 'go' })
  ctx.ai!.registerTool({
    id: 'hello', label: 'Hello', summary: 's', description: 'd',
    parameters: { type: 'object' }, permissions: [{ id: 'go' }], run: () => 'hi',
  })
}

function load(id: string, grants?: string[], init?: (c: PluginContext) => void) {
  let seen: PluginContext | undefined
  const plugin: Plugin = { id, name: id, version: '1.0.0', init: (c) => { seen = c; init?.(c) } }
  pluginRegistry.register(plugin, grants && { grantedPermissions: grants })
  return seen!
}

afterEach(() => IDS.forEach((id) => pluginRegistry.unregister(id)))

describe('ctx.ai', () => {
  it('is handed out only with the ai permission, or to a built-in', () => {
    expect(load('a.none', ['notes']).ai).toBeUndefined()
    expect(load('a.granted', ['ai']).ai).toBeDefined()
    expect(load('a.trusted').ai).toBeDefined()
  })

  it('is refused to a third-party plugin with a jnana. id', () => {
    expect(load('jnana.fake', ['ai']).ai).toBeUndefined()
    expect(pluginLog).toHaveBeenCalledWith('warn', 'ctx.ai refused: ids starting with "jnana." are reserved', 'jnana.fake')
  })

  it('unregister removes the tools and permissions', () => {
    load('a.parts', ['ai'], add)
    expect(findTool('a.parts.hello')).toBeDefined()
    expect(findPermission('a.parts.go')).toBeDefined()
    pluginRegistry.unregister('a.parts')
    expect(findTool('a.parts.hello')).toBeUndefined()
    expect(findPermission('a.parts.go')).toBeUndefined()
  })

  it('turning the Quiz plugin off and on leaves exactly one create_quiz', () => {
    pluginRegistry.register(quizPlugin)
    pluginRegistry.unregister(quizPlugin.id)
    expect(findTool('create_quiz')).toBeUndefined()
    pluginRegistry.register(quizPlugin)
    expect(listTools().filter((t) => t.name === 'create_quiz')).toHaveLength(1)
    expect(findOutput('jnana.quiz')?.tool).toBe('create_quiz')
    pluginRegistry.unregister(quizPlugin.id)
    expect(findOutput('jnana.quiz')).toBeUndefined()
  })

  it('an init that throws leaves nothing registered', () => {
    expect(() => load('a.throws', ['ai'], (c) => { add(c); throw new Error('nope') })).toThrow('nope')
    expect(findTool('a.throws.hello')).toBeUndefined()
    expect(findPermission('a.throws.go')).toBeUndefined()
  })
})

describe('unload order', () => {
  it('takes the agent parts back before destroy(), and logs a destroy() that throws', () => {
    let during: unknown = 'not run'
    pluginRegistry.register(
      {
        id: 'a.throws', name: 'T', version: '1.0.0', init: (c) => add(c),
        destroy: () => { during = findTool('a.throws.hello'); throw new Error('bad destroy') },
      },
      { grantedPermissions: ['ai'] },
    )
    expect(() => pluginRegistry.unregister('a.throws')).not.toThrow()
    expect(during).toBeUndefined()
    expect(pluginRegistry.isRegistered('a.throws')).toBe(false)
    expect(findPermission('a.throws.go')).toBeUndefined()
    expect(pluginLog).toHaveBeenCalledWith('error', 'destroy() failed: bad destroy', 'a.throws')
  })
})
