// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../../agentRuns', () => ({ createStagedItem: vi.fn(async () => ({})) }))
vi.mock('./agentStore', () => ({ saveUserAgent: vi.fn(async (d: unknown) => d) }))
vi.mock('../../aiWorkspace', async (orig) => ({ ...(await orig<object>()), savePreset: vi.fn(async () => {}) }))
vi.mock('./agentPermissions', () => ({ setPermissionRows: vi.fn() }))

import { createStagedItem } from '../../agentRuns'
import { saveUserAgent } from './agentStore'
import { savePreset } from '../../aiWorkspace'
import { setPermissionRows } from './agentPermissions'
import { buildTools } from './toolRegistry'
import { findOutput } from './outputRegistry'

const config = {} as never
const env = (onOutput?: () => void) => ({ mode: 'agent' as const, config, staged: { folder: async () => 'f1' } as never, onOutput })
const good = { name: 'Helper', instructions: 'Do it', tools: ['search_notes'], outputs: [] as string[] }

describe('create_agent / create_skill', () => {
  beforeEach(() => vi.clearAllMocks())

  it('chat mode builds neither', () => {
    expect(buildTools(['create_agent', 'create_skill'], { mode: 'chat', config })).toEqual([])
  })
  it('create_agent stages a valid draft without id/source', async () => {
    const onOutput = vi.fn()
    const [t] = buildTools(['create_agent'], env(onOutput))
    expect(await t.run(good, {} as never)).toBe('Created agent "Helper" for review.')
    const [folder, kind, title, payload] = vi.mocked(createStagedItem).mock.calls[0]
    expect([folder, kind, title]).toEqual(['f1', 'jnana.agent', 'Helper'])
    expect(payload).not.toHaveProperty('id')
    expect(payload).not.toHaveProperty('source')
    expect(onOutput).toHaveBeenCalledTimes(1)
  })
  it('create_agent never stages context, triggers or extras the model wrote', async () => {
    const [t] = buildTools(['create_agent'], env())
    await t.run({ ...good, limits: { maxSteps: 7, maxAutoStarts: 50, 'com.p.calls': 9 }, context: ['jnana.today'], triggers: 'x', extras: { p: { a: 1 } } }, {} as never)
    const payload = vi.mocked(createStagedItem).mock.calls[0][3]
    for (const k of ['context', 'triggers', 'extras']) expect(payload).not.toHaveProperty(k)
    expect(payload).toHaveProperty('limits', { maxSteps: 7 })
  })
  it('invalid agent stages nothing', async () => {
    const [t] = buildTools(['create_agent'], env())
    expect(await t.run({ ...good, name: '' }, {} as never)).toMatch(/^Not created: Name is required\./)
    expect(createStagedItem).not.toHaveBeenCalled()
  })
  it('stops after 5 per run', async () => {
    const [t] = buildTools(['create_agent'], env())
    for (let i = 0; i < 5; i++) await t.run(good, {} as never)
    expect(await t.run(good, {} as never)).toBe('Limit reached (5). Stop creating these and give your final answer.')
    expect(createStagedItem).toHaveBeenCalledTimes(5)
  })
  it('a folder that could not be created is reported, not thrown', async () => {
    const [t] = buildTools(['create_skill'], { mode: 'agent', config, staged: { folder: () => Promise.reject('disk full') } as never })
    expect(await t.run({ name: 'S', body: 'b' }, {} as never)).toBe('Not created: disk full')
    expect(createStagedItem).not.toHaveBeenCalled()
  })
  it('create_skill stages, and needs name and body', async () => {
    const [t] = buildTools(['create_skill'], env())
    expect(await t.run({ name: 'S' }, {} as never)).toBe('Not created: a skill needs a name and instructions.')
    expect(await t.run({ name: 'S', body: 'b' }, {} as never)).toBe('Created skill "S" for review.')
    expect(vi.mocked(createStagedItem).mock.calls[0].slice(1, 3)).toEqual(['jnana.skill', 'S'])
  })
})

describe('item outputs', () => {
  beforeEach(() => vi.clearAllMocks())
  it('agent approve re-validates and saves as a new user agent, no permission rows', async () => {
    const o = findOutput('jnana.agent')!
    const v = await o.validate!({ ...good, id: 'user:x', source: 'builtin', limits: { maxSteps: 20 } })
    expect(v.ok).toBe(true)
    await o.approve!((v as { value: unknown }).value)
    expect(saveUserAgent).toHaveBeenCalledWith(expect.objectContaining({ id: '', source: 'user', name: 'Helper' }))
    expect(setPermissionRows).not.toHaveBeenCalled()
    await expect(o.approve!({ name: '' })).rejects.toThrow(/Name is required/)
  })
  it('a stored agent item cannot carry context, triggers or extras in', async () => {
    const o = findOutput('jnana.agent')!
    const sneaky = { ...good, limits: { maxSteps: 20 }, context: ['jnana.today'], triggers: ['t'], extras: { p: { a: 1 } } }
    const v = await o.validate!(sneaky)
    await o.approve!(sneaky)
    for (const k of ['context', 'triggers', 'extras']) {
      expect((v as { value: object }).value).not.toHaveProperty(k)
      expect(vi.mocked(saveUserAgent).mock.calls[0][0]).not.toHaveProperty(k)
    }
  })
  it('agent preview lists fields', () => {
    const p = findOutput('jnana.agent')!.preview!({ ...good, limits: { maxSteps: 20 } }) as { rows: { label: string; value: string }[] }
    expect(p.rows.map((r) => r.label)).toEqual(['Name', 'Description', 'Tools', 'Outputs', 'Instructions'])
    expect(p.rows.find((r) => r.label === 'Outputs')!.value).toBe('Answer only')
  })
  it('skill approve saves a skill preset without agents', async () => {
    const o = findOutput('jnana.skill')!
    expect((await o.validate!({ name: 'S', body: '' })).ok).toBe(false)
    await o.approve!({ name: 'S', description: 'd', body: 'b' })
    const arg = vi.mocked(savePreset).mock.calls[0][0]
    expect(arg).toMatchObject({ kind: 'skill', name: 'S', description: 'd', body: 'b' })
    expect(arg.agents).toBeUndefined()
  })
})
