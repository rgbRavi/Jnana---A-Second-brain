// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(async () => undefined) }))

import { resolvePlaceholders } from '../core/templates/placeholders'
import { getTemplates } from '../core/templates/templateStore'
import type { PluginTemplate } from './pluginApi'
import { pluginRegistry } from './pluginRegistry'
import type { WorkerLike } from './pluginWorkerProtocol'

const template: PluginTemplate = { id: 'one', name: 'One', fields: [], title: 'One', body: '' }
const mine = () => getTemplates().filter((t) => t.source.startsWith('plugin:')).map((t) => t.id)
const meta = { id: 'w', name: 'W', version: '1', granted: [] }
const fake = () => ({ postMessage: vi.fn(), terminate: vi.fn(), onmessage: null, onerror: null }) as unknown as WorkerLike

afterEach(() => {
  pluginRegistry.unregister('p')
  pluginRegistry.unregister('w')
})

describe('plugin templates', () => {
  it('come from a main-thread plugin and go when it unloads', () => {
    pluginRegistry.register({ id: 'p', name: 'P', version: '1', init: (ctx) => ctx.registerTemplate(template) })
    expect(mine()).toEqual(['plugin:p:one'])
    pluginRegistry.unregister('p')
    expect(mine()).toEqual([])
  })

  it('come from a worker message', () => {
    const worker = fake()
    pluginRegistry.registerWorker(meta, worker)
    worker.onmessage!({ data: { k: 'template', template } })
    expect(mine()).toEqual(['plugin:w:one'])
    pluginRegistry.unregister('w')
    expect(mine()).toEqual([])
  })

  it('asks a worker for a placeholder, and counts a refusal or an unload as failed', async () => {
    const worker = fake()
    pluginRegistry.registerWorker(meta, worker)
    worker.onmessage!({ data: { k: 'placeholder', name: 'w', label: 'W' } })
    const ask = () => resolvePlaceholders({ fields: [], title: '', body: '{{w:a}}' }, new Date(0))
    const asked = () => vi.mocked(worker.postMessage).mock.calls.map((c) => c[0]).filter((m) => m.k === 'runPlaceholder')
    const reply = (data: object) => worker.onmessage!({ data: { k: 'placeholderResult', id: (asked()[asked().length - 1] as { id: number }).id, ...data } as never })

    let done = ask()
    reply({ ok: true, text: 'sun' })
    expect(await done).toEqual({ values: { 'w:a': 'sun' }, failed: [] })
    expect(asked()[0]).toMatchObject({ name: 'w', text: 'a', now: 0 })

    done = ask()
    reply({ ok: false, error: 'no' })
    expect((await done).failed).toEqual(['w'])

    done = ask()
    pluginRegistry.unregister('w')
    expect((await done).failed).toEqual(['w'])
  })

  it('are taken back when init throws', () => {
    expect(() =>
      pluginRegistry.register({ id: 'p', name: 'P', version: '1', init: (ctx) => { ctx.registerTemplate(template); throw new Error('no') } }),
    ).toThrow()
    expect(mine()).toEqual([])
  })
})
