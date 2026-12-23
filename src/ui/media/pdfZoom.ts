// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

export type Scale = number | 'fit-width'

const MIN_SCALE = 0.25
const MAX_SCALE = 5
export const clampScale = (s: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, s))

// Zoom is remembered per PDF (by asset filename); a PDF opened for the first
// time starts at the zoom used last. Map keeps insertion order → oldest dropped.
const ZOOM_KEY = 'jnana.pdf.zoom.v1'
const ZOOM_MAX_ENTRIES = 200
type ZoomStore = { last?: Scale; files: Record<string, Scale> }

function readZoomStore(): ZoomStore {
  try {
    const v = JSON.parse(localStorage.getItem(ZOOM_KEY) ?? '') as ZoomStore
    return v && typeof v.files === 'object' ? v : { files: {} }
  } catch { return { files: {} } }
}

const isScale = (v: unknown): v is Scale => v === 'fit-width' || (typeof v === 'number' && Number.isFinite(v))

export function readSavedZoom(filename: string): Scale {
  const store = readZoomStore()
  const v = store.files[filename] ?? store.last
  return isScale(v) ? (typeof v === 'number' ? clampScale(v) : v) : 'fit-width'
}

/** `files` with `name` set to `value` as its newest entry, oldest dropped past the cap. */
function putNewest<T>(files: Record<string, T>, name: string, value: T): Record<string, T> {
  const m = new Map(Object.entries(files))
  m.delete(name) // re-insert as newest
  m.set(name, value)
  while (m.size > ZOOM_MAX_ENTRIES) m.delete(m.keys().next().value!)
  return Object.fromEntries(m)
}

export function saveZoom(filename: string, scale: Scale): void {
  const files = putNewest(readZoomStore().files, filename, scale)
  try { localStorage.setItem(ZOOM_KEY, JSON.stringify({ last: scale, files })) } catch { /* private mode / quota */ }
}

// Last page read, per PDF — written on every page change (not on close), so
// quitting the app or losing power mid-read still reopens where the reader was.
// ponytail: localStorage reaches disk within a few seconds of a write; a power
// cut in that window loses only the newest turn. Move to SQLite if that matters.
const PAGE_KEY = 'jnana.pdf.page.v1'

function readPageStore(): Record<string, number> {
  try {
    const v = JSON.parse(localStorage.getItem(PAGE_KEY) ?? '') as Record<string, number>
    return v && typeof v === 'object' ? v : {}
  } catch { return {} }
}

export function readSavedPage(filename: string): number | null {
  const v = readPageStore()[filename]
  return Number.isInteger(v) && v >= 1 ? v : null
}

export function savePage(filename: string, page: number): void {
  try { localStorage.setItem(PAGE_KEY, JSON.stringify(putNewest(readPageStore(), filename, page))) } catch { /* private mode / quota */ }
}
