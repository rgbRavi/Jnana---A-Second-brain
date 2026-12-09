// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createMotionApi, __resetMotionForTests } from '../../lib/motion/runtime'
import { resetPluginBudget } from '../../core/plugins/guard'
import { linkThread, THREAD_MS } from './linkThread'

const PID = 'jnana.motion.test'
let animateSpy: ReturnType<typeof vi.fn>

beforeEach(() => {
  vi.useFakeTimers()
  animateSpy = vi.fn(() => ({ cancel: vi.fn(), finished: new Promise(() => {}) }))
  Element.prototype.animate = animateSpy as unknown as Element['animate']
})
afterEach(() => {
  __resetMotionForTests()
  resetPluginBudget(PID)
  document.body.innerHTML = ''
  vi.useRealTimers()
})

const layers = () => document.querySelectorAll(`[data-motion-layer="${PID}"]`)

/** jsdom has no layout — give an element an on-screen box. */
function box(el: Element | null, left: number, top: number, width = 200, height = 40) {
  ;(el as HTMLElement).getBoundingClientRect = () =>
    ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top }) as DOMRect
}
const q = (sel: string) => document.querySelector(sel)

describe('link thread', () => {
  it('draws a thread from the editor to the linked note and pulses the note', () => {
    document.body.innerHTML =
      '<div data-anchor="editor" data-anchor-key="a"></div><div data-anchor="note" data-anchor-key="b"></div>'
    box(q('[data-anchor="editor"]'), 400, 100, 600, 500)
    box(q('[data-anchor="note"]'), 20, 300)
    linkThread(createMotionApi(PID), 'a', 'b')
    expect(layers()).toHaveLength(1)
    expect(layers()[0].querySelector('path')).not.toBeNull()
    expect(animateSpy.mock.contexts).toContain(q('[data-anchor="note"]'))
    expect(animateSpy.mock.contexts).not.toContain(q('[data-anchor="editor"]'))
  })

  it('falls back to the rail when the linked note is not on screen', () => {
    document.body.innerHTML =
      '<div data-anchor="editor" data-anchor-key="a"></div><div data-anchor="note" data-anchor-key="b"></div><aside data-anchor="rail"></aside>'
    box(q('[data-anchor="editor"]'), 400, 100, 600, 500)
    box(q('[data-anchor="rail"]'), 980, 0, 40, 700)
    linkThread(createMotionApi(PID), 'a', 'b')
    expect(layers()).toHaveLength(1)
    expect(animateSpy.mock.contexts).toContain(q('[data-anchor="rail"]'))
  })

  it('starts from the cursor (where the link was typed), so a thread to the adjacent rail is visible', () => {
    document.body.innerHTML =
      '<div data-anchor="editor" data-anchor-key="a"><p>text [[B]]</p></div><aside data-anchor="rail"></aside>'
    box(q('[data-anchor="editor"]'), 0, 0, 980, 700)
    box(q('[data-anchor="rail"]'), 980, 0, 40, 700)
    const text = q('p')!.firstChild!
    const caret = { left: 300, top: 400, width: 0, height: 18, right: 300, bottom: 418, x: 300, y: 400 } as DOMRect
    vi.spyOn(window, 'getSelection').mockReturnValue({
      rangeCount: 1,
      anchorNode: text,
      getRangeAt: () => ({ getClientRects: () => [caret], getBoundingClientRect: () => caret }),
    } as unknown as Selection)
    linkThread(createMotionApi(PID), 'a', 'b')
    const d = layers()[0].querySelector('path')!.getAttribute('d')!
    expect(d.startsWith('M300 409')).toBe(true)
  })

  it('pulses a tall target (the rail) by a few px, not a jumpy 4%', () => {
    document.body.innerHTML =
      '<div data-anchor="editor" data-anchor-key="a"></div><aside data-anchor="rail"></aside>'
    box(q('[data-anchor="editor"]'), 0, 0, 900, 700)
    box(q('[data-anchor="rail"]'), 980, 0, 40, 700)
    linkThread(createMotionApi(PID), 'a', 'b')
    const i = animateSpy.mock.contexts.indexOf(q('[data-anchor="rail"]'))
    const peak = (animateSpy.mock.calls[i][0] as Keyframe[])[1].transform as string
    expect(Number(peak.match(/scale\(([\d.]+)\)/)![1])).toBeLessThanOrEqual(1.012)
  })

  it('does nothing when the linking note is not on screen', () => {
    document.body.innerHTML = '<div data-anchor="note" data-anchor-key="b"></div>'
    box(q('[data-anchor="note"]'), 20, 300)
    linkThread(createMotionApi(PID), 'a', 'b')
    expect(layers()).toHaveLength(0)
    expect(animateSpy).not.toHaveBeenCalled()
  })

  it('removes its layer once the thread has faded', () => {
    document.body.innerHTML =
      '<div data-anchor="editor" data-anchor-key="a"></div><div data-anchor="note" data-anchor-key="b"></div>'
    box(q('[data-anchor="editor"]'), 400, 100, 600, 500)
    box(q('[data-anchor="note"]'), 20, 300)
    linkThread(createMotionApi(PID), 'a', 'b')
    vi.advanceTimersByTime(THREAD_MS - 1)
    expect(layers()).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(layers()).toHaveLength(0)
  })

  it('stays well under the plugin budget per thread', () => {
    document.body.innerHTML =
      '<div data-anchor="editor" data-anchor-key="a"></div><div data-anchor="note" data-anchor-key="b"></div>'
    box(q('[data-anchor="editor"]'), 400, 100, 600, 500)
    box(q('[data-anchor="note"]'), 20, 300)
    linkThread(createMotionApi(PID), 'a', 'b')
    expect(animateSpy.mock.calls.length).toBeLessThanOrEqual(6)
  })
})

/** Editor beside an open rail — the live layout: the pane's right edge IS the rail's left edge. */
function editorBesideRail(extra = '') {
  document.body.innerHTML =
    '<div data-anchor="editor" data-anchor-key="a"></div>' +
    `<aside data-anchor="rail">${extra}</aside>`
  box(q('[data-anchor="editor"]'), 0, 0, 980, 700)
  box(q('[data-anchor="rail"]'), 980, 0, 40, 700)
}
const starts = () => [...layers()[0].querySelectorAll('path')].map((p) => p.getAttribute('d')!.split(' L')[0])
const pulsed = () => animateSpy.mock.contexts as Element[]

describe('link thread: cursor and Links panel', () => {
  it('caret on the line element right after the [[link]] widget: starts at that widget’s end', () => {
    // Live WebView2: after typing ]] the selection is (cm-line DIV, offset) — a
    // collapsed range there has no rects, so measure the node before the caret.
    editorBesideRail()
    const line = document.createElement('div')
    line.innerHTML = 'see <span>[[B]]</span>'
    q('[data-anchor="editor"]')!.appendChild(line)
    box(line.querySelector('span'), 250, 400, 50, 18)
    const empty = { left: 0, top: 0, width: 0, height: 0 } as DOMRect
    vi.spyOn(window, 'getSelection').mockReturnValue({
      rangeCount: 1,
      anchorNode: line,
      anchorOffset: 2,
      getRangeAt: () => ({ getClientRects: () => [], getBoundingClientRect: () => empty }),
    } as unknown as Selection)
    linkThread(createMotionApi(PID), 'a', 'b')
    expect(starts()).toEqual(['M300 409'])
  })

  it('without a cursor, starts mid-pane — never the edge touching the rail', () => {
    editorBesideRail()
    linkThread(createMotionApi(PID), 'a', 'b')
    expect(starts()).toEqual(['M490 350'])
  })

  it("Links panel open: lands on the new link's Outgoing row", () => {
    editorBesideRail(
      '<div data-anchor="links.outgoing"><button data-anchor="links.out" data-anchor-key="b"></button></div>' +
        '<button data-anchor="rail.links"></button>',
    )
    box(q('[data-anchor="links.outgoing"]'), 990, 200, 30, 100)
    box(q('[data-anchor="links.out"]'), 990, 240, 30, 20)
    box(q('[data-anchor="rail.links"]'), 1000, 40, 20, 20)
    linkThread(createMotionApi(PID), 'a', 'b')
    expect(pulsed()).toContain(q('[data-anchor="links.out"]'))
    expect(pulsed()).not.toContain(q('[data-anchor="rail.links"]'))
  })

  it("Links panel open but the row isn't there yet: lands on the Outgoing heading", () => {
    editorBesideRail('<div data-anchor="links.outgoing"></div><button data-anchor="rail.links"></button>')
    box(q('[data-anchor="links.outgoing"]'), 990, 200, 30, 100)
    box(q('[data-anchor="rail.links"]'), 1000, 40, 20, 20)
    linkThread(createMotionApi(PID), 'a', 'b')
    expect(pulsed()).toContain(q('[data-anchor="links.outgoing"]'))
  })

  it('Links panel closed (other panel or icon strip): lands on the Links button', () => {
    editorBesideRail('<button data-anchor="rail.links"></button>')
    box(q('[data-anchor="rail.links"]'), 1000, 40, 20, 20)
    linkThread(createMotionApi(PID), 'a', 'b')
    expect(pulsed()).toContain(q('[data-anchor="rail.links"]'))
    expect(pulsed()).not.toContain(q('[data-anchor="rail"]'))
  })

  it('rail hidden: lands on the sidebar Notes link', () => {
    document.body.innerHTML =
      '<a data-anchor="sidebar.notes"></a><div data-anchor="editor" data-anchor-key="a"></div>'
    box(q('[data-anchor="sidebar.notes"]'), 10, 100, 120, 30)
    box(q('[data-anchor="editor"]'), 300, 0, 700, 700)
    linkThread(createMotionApi(PID), 'a', 'b')
    expect(pulsed()).toContain(q('[data-anchor="sidebar.notes"]'))
  })

  it('linked note also on screen: forks two threads, one to the note, one to Links', () => {
    editorBesideRail('<button data-anchor="rail.links"></button>')
    box(q('[data-anchor="rail.links"]'), 1000, 40, 20, 20)
    const row = document.createElement('div')
    row.dataset.anchor = 'note'
    row.dataset.anchorKey = 'b'
    document.body.appendChild(row)
    box(row, 20, 600)
    linkThread(createMotionApi(PID), 'a', 'b')
    expect(layers()[0].querySelectorAll('path')).toHaveLength(2)
    expect(pulsed()).toContain(row)
    expect(pulsed()).toContain(q('[data-anchor="rail.links"]'))
    expect(animateSpy.mock.calls.length).toBeLessThanOrEqual(8)
  })
})
