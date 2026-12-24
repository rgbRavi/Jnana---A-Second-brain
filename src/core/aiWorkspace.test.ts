// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))
import { invoke } from '@tauri-apps/api/core'
import { listPresets, savePreset } from './aiWorkspace'

const base = { id: 's1', kind: 'skill' as const, name: 'n', description: '', body: 'b', createdAt: 1, updatedAt: 1 }

describe('preset agents mapping', () => {
  beforeEach(() => vi.mocked(invoke).mockReset())
  it('parses the agents column into an array, defensively', async () => {
    vi.mocked(invoke).mockResolvedValue([{ ...base, agents: '["a1"]' }, { ...base, id: 's2', agents: 'not json' }, { ...base, id: 's3' }])
    const out = await listPresets('skill')
    expect(out.map((p) => p.agents)).toEqual([['a1'], [], []])
  })
  it('sends agents as a JSON string on save', async () => {
    vi.mocked(invoke).mockResolvedValue(undefined)
    await savePreset({ ...base, agents: ['a1'] })
    await savePreset(base)
    const calls = vi.mocked(invoke).mock.calls.map((c) => (c[1] as { preset: { agents: string } }).preset.agents)
    expect(calls).toEqual(['["a1"]', '[]'])
  })
})
