// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const bend = vi.hoisted(() => ({ supported: true }))
vi.mock('./bendMap', async (original) => ({
  ...(await original<typeof import('./bendMap')>()),
  canBend: () => bend.supported,
}))

let glass: typeof import('./glass')
let resize: (el: Element) => void
let cleanups: (() => void)[] = []

class IO {
  constructor(private cb: IntersectionObserverCallback) {}
  observe(el: Element) {
    void Promise.resolve().then(() =>
      this.cb([{ target: el, isIntersecting: true } as IntersectionObserverEntry], this as never))
  }
  unobserve() {}
}

class RO {
  constructor(cb: ResizeObserverCallback) {
    resize = (el) => cb([{ target: el } as ResizeObserverEntry], this as never)
  }
  observe() {}
  unobserve() {}
}

// Lets the observer stubs and jsdom's MutationObserver run.
const flush = () => vi.advanceTimersByTimeAsync(0)

function surface(kind: 'float' | 'control' | 'card' | 'row' = 'float', w = 300, h = 200, parent: HTMLElement = document.body) {
  const el = document.createElement('div')
  let size = { w, h }
  Object.defineProperty(el, 'offsetWidth', { get: () => size.w })
  Object.defineProperty(el, 'offsetHeight', { get: () => size.h })
  parent.appendChild(el)
  const done = { float: glass.glassFloat, control: glass.glassControl, card: glass.glassCard, row: glass.glassRow }[kind](el) as () => void
  cleanups.push(done)
  return { el, done, size: (nw: number, nh: number) => { size = { w: nw, h: nh }; resize(el) } }
}

const bendOf = (el: HTMLElement) => el.style.getPropertyValue('--fx-bend')
const filterCount = () => document.querySelectorAll('filter').length

beforeEach(async () => {
  vi.useFakeTimers()
  vi.stubGlobal('IntersectionObserver', IO)
  vi.stubGlobal('ResizeObserver', RO)
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: () => {},
  } as never)
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,AA==')
  bend.supported = true
  document.documentElement.dataset.glass = 'overklass'
  vi.resetModules()
  glass = await import('./glass')
})

afterEach(() => {
  cleanups.forEach((c) => c())
  cleanups = []
  document.body.innerHTML = ''
  delete document.documentElement.dataset.glass
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('glass surfaces', () => {
  it('marks the surface and cleans up', async () => {
    const s = surface()
    await flush()
    expect(s.el.dataset.fx).toBe('float')
    expect(bendOf(s.el)).toContain('url(#')
    s.done()
    expect(s.el.dataset.fx).toBeUndefined()
    expect(bendOf(s.el)).toBe('')
  })

  it('shares one filter between equal sizes', async () => {
    const a = surface('card')
    const b = surface('card')
    await flush()
    expect(filterCount()).toBe(1)
    expect(bendOf(a.el)).toBe(bendOf(b.el))
    expect(bendOf(a.el)).not.toBe('')
  })

  it('bends cards only in Overklass', async () => {
    document.documentElement.dataset.glass = 'floating'
    const float = surface('float')
    const card = surface('card')
    await flush()
    expect(bendOf(float.el)).not.toBe('')
    expect(bendOf(card.el)).toBe('')
  })

  it.each([
    ['floating', 'float', /^blur\(3px\) url/],
    ['floating', 'control', /^blur\(3px\) url/],
    ['floating', 'card', /^$/],
    ['floating', 'row', /^$/],
    ['blurlass', 'float', /^blur\(3px\) url/],
    ['blurlass', 'control', /^blur\(3px\) url/],
    ['blurlass', 'card', /^$/],
    ['blurlass', 'row', /^$/],
    ['overklass', 'float', /^blur\(3px\) url/],
    ['overklass', 'card', /^blur\(2px\) url/],
    ['overklass', 'row', /^blur\(2px\) url/],
  ] as const)('%s: a %s gets its filter', async (level, kind, expected) => {
    document.documentElement.dataset.glass = level
    const s = surface(kind)
    await flush()
    expect(bendOf(s.el)).toMatch(expected)
  })

  it('drops the bend of a card in Blurlass and restores it in Overklass', async () => {
    const card = surface('card')
    await flush()
    const over = bendOf(card.el)
    document.documentElement.dataset.glass = 'blurlass'
    await flush()
    expect(bendOf(card.el)).toBe('')
    document.documentElement.dataset.glass = 'overklass'
    await flush()
    expect(bendOf(card.el)).toBe(over)
    expect(filterCount()).toBe(1)
  })

  it.each(['floating', 'blurlass', 'overklass'])('%s: a menu inside a host bends, inside plain glass it does not', async (level) => {
    document.documentElement.dataset.glass = level
    const host = surface('float')
    host.el.setAttribute('data-fx-host', '')
    const plain = surface('float')
    const inHost = surface('float', 100, 80, host.el)
    const inPlain = surface('float', 100, 80, plain.el)
    await flush()
    expect(bendOf(inHost.el)).toMatch(/url/)
    expect(bendOf(inPlain.el)).toBe('')
  })

  it('does not bend glass inside a card or row in Blurlass', async () => {
    document.documentElement.dataset.glass = 'blurlass'
    const card = surface('card')
    const row = surface('row')
    const a = surface('float', 100, 80, card.el)
    const b = surface('float', 100, 80, row.el)
    await flush()
    expect(bendOf(a.el)).toBe('')
    expect(bendOf(b.el)).toBe('')
  })

  it('drops every bend when the level goes to off', async () => {
    const float = surface('float')
    const card = surface('card')
    await flush()
    document.documentElement.dataset.glass = 'floating'
    await flush()
    expect(bendOf(float.el)).not.toBe('')
    expect(bendOf(card.el)).toBe('')
    document.documentElement.dataset.glass = 'off'
    await flush()
    expect(bendOf(float.el)).toBe('')
    expect(bendOf(card.el)).toBe('')
  })

  it('skips a zero-size surface until it has a size', async () => {
    const s = surface('float', 0, 0)
    await flush()
    expect(bendOf(s.el)).toBe('')
    expect(filterCount()).toBe(0)
    s.size(300, 200)
    expect(bendOf(s.el)).not.toBe('')
  })

  it('blurs while resizing, then builds one map', async () => {
    const s = surface()
    await flush()
    for (let i = 1; i <= 5; i++) s.size(300 + i, 200)
    expect(bendOf(s.el)).toBe('')
    await vi.advanceTimersByTimeAsync(150)
    expect(bendOf(s.el)).toContain('305x200')
    expect(filterCount()).toBe(2)
  })

  it('does not bend glass inside active glass', async () => {
    const outer = surface('float')
    const inner = surface('float', 100, 80, outer.el)
    await flush()
    expect(bendOf(outer.el)).not.toBe('')
    expect(bendOf(inner.el)).toBe('')
  })

  it('bends a float inside a card while cards are solid', async () => {
    document.documentElement.dataset.glass = 'floating'
    const card = surface('card')
    const menu = surface('float', 100, 80, card.el)
    await flush()
    expect(bendOf(menu.el)).not.toBe('')
  })

  it('keeps at most 64 unused filters', async () => {
    const all = Array.from({ length: 70 }, (_, i) => surface('card', 100 + i, 80))
    await flush()
    expect(filterCount()).toBe(70)
    all.forEach((s) => s.done())
    expect(filterCount()).toBe(64)
  })

  it('does nothing where bending is unsupported', async () => {
    bend.supported = false
    const s = surface()
    await flush()
    expect(s.el.dataset.fx).toBe('float')
    expect(document.querySelector('svg')).toBeNull()
  })
})
