// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Plugin cards in the saved dashboard layout: positions survive while the plugin
// is unloaded, new cards land below everything, and old layouts load unchanged.

import { describe, it, expect } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { normalizeLayout, useDashboardPrefs } from './useDashboardPrefs'
import { isPluginItem, makeDefaultLayout, type DashboardLayout, type GridItem } from './types'
import { registerDashboardCard, unregisterDashboardCards } from '../../../lib/pluginContributions'

const base = (): DashboardLayout => makeDefaultLayout()

describe('normalizeLayout with plugin cards', () => {
  it('leaves a layout with no plugin entries unchanged', () => {
    const l = base()
    expect(normalizeLayout(l, []).grid).toEqual(normalizeLayout(l).grid)
    expect(normalizeLayout(l).grid.some((g) => isPluginItem(g.i))).toBe(false)
  })

  it('keeps a stored plugin entry whose plugin is not loaded', () => {
    const ghost: GridItem = { i: 'plugin:a:x', x: 6, y: 3, w: 4, h: 5 }
    const out = normalizeLayout({ ...base(), grid: [...base().grid, ghost], hidden: ['plugin:a:x'], collapsed: ['plugin:a:x'] })
    expect(out.grid).toContainEqual(ghost)
    expect(out.hidden).toContain('plugin:a:x')
    expect(out.collapsed).toContain('plugin:a:x')
  })

  it('tolerates a corrupt saved entry instead of throwing at boot', () => {
    const bad = { ...base(), grid: [...base().grid, { i: null } as unknown as GridItem], hidden: [null as never], collapsed: [42 as never] }
    expect(() => normalizeLayout(bad)).not.toThrow()
    expect(normalizeLayout(bad).hidden).toEqual([])
  })

  it('still drops unknown built-in ids', () => {
    const out = normalizeLayout({ ...base(), hidden: ['bogus' as never] })
    expect(out.hidden).not.toContain('bogus')
  })

  it('appends a newly registered card at half width below everything, shown', () => {
    const out = normalizeLayout(base(), ['plugin:p:c'])
    const card = out.grid.find((g) => g.i === 'plugin:p:c')!
    const bottom = Math.max(...out.grid.filter((g) => g !== card).map((g) => g.y + g.h))
    expect(card).toMatchObject({ x: 0, w: 6, h: 8, minW: 3, minH: 3 })
    expect(card.y).toBeGreaterThanOrEqual(bottom)
    expect(out.hidden).not.toContain('plugin:p:c')
  })

  it('does not duplicate a card that already has a stored entry', () => {
    const stored: GridItem = { i: 'plugin:p:c', x: 2, y: 0, w: 4, h: 4 }
    const out = normalizeLayout({ ...base(), grid: [...base().grid, stored] }, ['plugin:p:c'])
    expect(out.grid.filter((g) => g.i === 'plugin:p:c')).toEqual([stored])
  })
})

describe('useDashboardPrefs with plugin cards', () => {
  it('does not re-render when a card only changes its content', async () => {
    registerDashboardCard('tick', { id: 'clock', title: 'Clock', blocks: [{ type: 'text', text: '0' }] })
    let renders = 0
    renderHook(() => {
      renders += 1
      return useDashboardPrefs()
    })
    const before = renders
    await act(async () => {
      registerDashboardCard('tick', { id: 'clock', title: 'Clock', blocks: [{ type: 'text', text: '1' }] })
    })
    expect(renders).toBe(before)
    await act(async () => {
      unregisterDashboardCards('tick')
    })
  })

  it('appears when a plugin registers after mount', async () => {
    const { result } = renderHook(() => useDashboardPrefs())
    expect(result.current.active.grid.some((g) => g.i === 'plugin:late:c')).toBe(false)
    // The contributions store notifies on a microtask, hence the async act.
    await act(async () => {
      registerDashboardCard('late', { id: 'c', title: 'Late', blocks: [] })
    })
    expect(result.current.active.grid.some((g) => g.i === 'plugin:late:c')).toBe(true)
    await act(async () => {
      unregisterDashboardCards('late')
    })
  })
})
