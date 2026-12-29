// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Glass surfaces register here. Each gets `data-fx`, which main.css styles while a
// glass level is on, and (in Chromium) `--fx-bend`, a backdrop filter that bends
// its edges. No context or router: the live editor's React roots use this too.

import { useLayoutEffect, type RefObject } from 'react'
import { bendPixels, canBend, edgeFor, MAP_SCALE } from './bendMap'

/** `row` is for small dense surfaces, which Blurlass only tints. `control` is a button or
 *  input: glass at every level like `float`, but see-through when it sits on other glass. */
type Kind = 'float' | 'control' | 'card' | 'row'

interface Surface {
  kind: Kind
  visible: boolean
  /** Key of the filter in use. */
  key?: string
  /** Set while the size is still changing. */
  timer?: ReturnType<typeof setTimeout>
}

const SVG = 'http://www.w3.org/2000/svg'
const SETTLE_MS = 150
const MAX_UNUSED = 64

const surfaces = new Map<HTMLElement, Surface>()
/** By size and radius. Insertion order doubles as age for the unused ones. */
const filters = new Map<string, { node: SVGFilterElement; users: number }>()
let defs: SVGSVGElement | undefined
let io: IntersectionObserver | undefined
let ro: ResizeObserver | undefined

function svgEl<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG, tag)
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v))
  return el
}

function buildFilter(id: string, w: number, h: number, radius: number): SVGFilterElement | null {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(w * MAP_SCALE))
  canvas.height = Math.max(1, Math.round(h * MAP_SCALE))
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  const edge = edgeFor(w, h)
  const image = ctx.createImageData(canvas.width, canvas.height)
  image.data.set(bendPixels(canvas.width, canvas.height, radius * MAP_SCALE, edge * MAP_SCALE))
  ctx.putImageData(image, 0, 0)

  const box = { x: 0, y: 0, width: w, height: h }
  const filter = svgEl('filter', {
    id, ...box, filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB',
  })
  filter.append(
    svgEl('feImage', { ...box, href: canvas.toDataURL(), preserveAspectRatio: 'none', result: 'map' }),
    svgEl('feDisplacementMap', { in: 'SourceGraphic', in2: 'map', scale: edge, xChannelSelector: 'R', yChannelSelector: 'G' }),
  )
  if (!defs) {
    // Not display:none, which would disable the filters.
    defs = svgEl('svg', { width: 0, height: 0, 'aria-hidden': 'true', style: 'position:absolute' })
    document.body.appendChild(defs)
  }
  defs.appendChild(filter)
  return filter
}

function release(el: HTMLElement, s: Surface): void {
  if (!s.key) return
  el.style.removeProperty('--fx-bend')
  const f = filters.get(s.key)
  if (f && --f.users === 0) {
    filters.delete(s.key)
    filters.set(s.key, f)
    let unused = [...filters.values()].filter((v) => !v.users).length
    for (const [key, v] of filters) {
      if (unused <= MAX_UNUSED) break
      if (v.users) continue
      v.node.remove()
      filters.delete(key)
      unused--
    }
  }
  s.key = undefined
}

function update(el: HTMLElement): void {
  const s = surfaces.get(el)
  if (!s || s.timer) return
  const level = document.documentElement.dataset.glass
  const on =
    level === 'overklass' ||
    (level === 'blurlass' && s.kind !== 'row') ||
    (level === 'floating' && (s.kind === 'float' || s.kind === 'control'))
  // Glass inside glass can't see past its parent, unless the parent is a host (see main.css).
  const bends = s.visible && on && !el.parentElement?.closest(`${level === 'floating' ? '[data-fx="float"]' : '[data-fx]'}:not([data-fx-host])`)
  const w = bends ? el.offsetWidth : 0
  const h = bends ? el.offsetHeight : 0
  if (!w || !h) return release(el, s)

  const radius = Math.round(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0)
  const key = `${w}x${h}x${radius}`
  if (s.key !== key) {
    release(el, s)
    let f = filters.get(key)
    if (!f) {
      const node = buildFilter(`glass-bend-${key}`, w, h, radius)
      if (!node) return
      f = { node, users: 0 }
      filters.set(key, f)
    }
    f.users++
    s.key = key
  }
  // Written even when the map is unchanged: Blurlass and Overklass share maps
  // but filter a card differently.
  const url = `url(#glass-bend-${key})`
  const bend = level === 'blurlass' && s.kind === 'card' ? url : `blur(${s.kind === 'float' || s.kind === 'control' ? 3 : 2}px) ${url} saturate(150%)`
  el.style.setProperty('--fx-bend', bend)
}

function onResize(el: HTMLElement): void {
  const s = surfaces.get(el)
  if (!s) return
  if (!s.timer) {
    if (!s.key) return update(el)
    if (s.key.startsWith(`${el.offsetWidth}x${el.offsetHeight}x`)) return
  }
  // Plain blur until the size settles: a map per frame is far too slow.
  clearTimeout(s.timer)
  release(el, s)
  s.timer = setTimeout(() => {
    s.timer = undefined
    update(el)
  }, SETTLE_MS)
}

function observers() {
  if (!io || !ro) {
    io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const el = e.target as HTMLElement
          const s = surfaces.get(el)
          if (!s) continue
          s.visible = e.isIntersecting
          update(el)
        }
      },
      // rootMargin alone stops at a scroll container's edge; scrollMargin reaches inside it.
      { rootMargin: '200px', scrollMargin: '200px' } as IntersectionObserverInit,
    )
    ro = new ResizeObserver((entries) => entries.forEach((e) => onResize(e.target as HTMLElement)))
    // Level and corner radius both live on <html>; startup emits no theme:changed.
    new MutationObserver(() => surfaces.forEach((_, el) => update(el))).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-glass', 'style'],
    })
  }
  return { io, ro }
}

function register(el: HTMLElement, kind: Kind): () => void {
  el.dataset.fx = kind
  if (!canBend()) return () => delete el.dataset.fx
  const { io, ro } = observers()
  const s: Surface = { kind, visible: false }
  surfaces.set(el, s)
  io.observe(el)
  ro.observe(el, { box: 'border-box' })
  return () => {
    io.unobserve(el)
    ro.unobserve(el)
    clearTimeout(s.timer)
    release(el, s)
    surfaces.delete(el)
    delete el.dataset.fx
  }
}

/** Ref callback for a control that floats (both glass levels). */
export const glassFloat = (el: HTMLElement | null) => (el ? register(el, 'float') : undefined)
/** Ref callback for a button or input (every glass level). */
export const glassControl = (el: HTMLElement | null) => (el ? register(el, 'control') : undefined)
/** Ref callback for a card or panel (Blurlass and Overklass). */
export const glassCard = (el: HTMLElement | null) => (el ? register(el, 'card') : undefined)
/** Ref callback for a small dense surface, such as a list row. */
export const glassRow = (el: HTMLElement | null) => (el ? register(el, 'row') : undefined)

/** For an element that already has a ref. For one that mounts later, pass as `open`
 *  a value that changes when it does. */
export function useGlass(ref: RefObject<HTMLElement | null>, kind: Kind, open?: unknown): void {
  useLayoutEffect(() => (ref.current ? register(ref.current, kind) : undefined), [ref, kind, open])
}
