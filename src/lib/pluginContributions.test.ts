// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Dashboard cards arrive from plugin code (and across postMessage from a worker),
// so the store is a trust boundary: ids are checked, the count is capped, titles
// are cut and blocks are sanitized on the way in.

import { describe, it, expect, afterEach } from 'vitest'
import {
  getDashboardCard,
  listDashboardCards,
  registerDashboardCard,
  unregisterDashboardCards,
} from './pluginContributions'
import type { PluginBlock } from './pluginBlocks'

describe('dashboard cards', () => {
  afterEach(() => {
    unregisterDashboardCards('p1')
    unregisterDashboardCards('p2')
  })

  it('stores a card under plugin:<pluginId>:<id> with sanitized blocks', () => {
    expect(
      registerDashboardCard('p1', {
        id: 'streak',
        title: 'Streak',
        blocks: [{ type: 'text', text: 'hi' }, { type: 'html', text: '<b>x</b>' } as unknown as PluginBlock],
      }),
    ).toBe(true)
    const card = getDashboardCard('plugin:p1:streak')
    expect(card?.title).toBe('Streak')
    expect(card?.blocks).toEqual([{ type: 'text', text: 'hi' }])
  })

  it('lets two plugins use the same card id', () => {
    registerDashboardCard('p1', { id: 'c', title: 'A', blocks: [] })
    registerDashboardCard('p2', { id: 'c', title: 'B', blocks: [] })
    expect(listDashboardCards().map((c) => c.key).sort()).toEqual(['plugin:p1:c', 'plugin:p2:c'])
  })

  it('replaces a card when the same id is registered again', () => {
    registerDashboardCard('p1', { id: 'c', title: 'Old', blocks: [] })
    registerDashboardCard('p1', { id: 'c', title: 'New', blocks: [] })
    expect(listDashboardCards()).toHaveLength(1)
    expect(getDashboardCard('plugin:p1:c')?.title).toBe('New')
  })

  it('refuses a fourth card but still accepts updates to the first three', () => {
    for (const id of ['a', 'b', 'c']) expect(registerDashboardCard('p1', { id, title: id, blocks: [] })).toBe(true)
    expect(registerDashboardCard('p1', { id: 'd', title: 'd', blocks: [] })).toBe(false)
    expect(registerDashboardCard('p1', { id: 'a', title: 'a2', blocks: [] })).toBe(true)
    expect(getDashboardCard('plugin:p1:d')).toBeUndefined()
  })

  it('refuses an unsafe id', () => {
    expect(registerDashboardCard('p1', { id: 'has space', title: 't', blocks: [] })).toBe(false)
    expect(registerDashboardCard('p1', { id: '', title: 't', blocks: [] })).toBe(false)
    expect(listDashboardCards()).toHaveLength(0)
  })

  it('cuts the title to 40 characters and falls back to the plugin id', () => {
    registerDashboardCard('p1', { id: 'long', title: 'x'.repeat(60), blocks: [] })
    registerDashboardCard('p1', { id: 'blank', title: '   ', blocks: [] })
    expect(getDashboardCard('plugin:p1:long')?.title).toHaveLength(40)
    expect(getDashboardCard('plugin:p1:blank')?.title).toBe('p1')
  })

  it('removes only the given plugin’s cards', () => {
    registerDashboardCard('p1', { id: 'c', title: 'A', blocks: [] })
    registerDashboardCard('p2', { id: 'c', title: 'B', blocks: [] })
    unregisterDashboardCards('p1')
    expect(listDashboardCards().map((c) => c.key)).toEqual(['plugin:p2:c'])
  })
})
