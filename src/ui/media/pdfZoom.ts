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

export function saveZoom(filename: string, scale: Scale): void {
  const store = readZoomStore()
  const files = new Map(Object.entries(store.files))
  files.delete(filename) // re-insert as newest
  files.set(filename, scale)
  while (files.size > ZOOM_MAX_ENTRIES) files.delete(files.keys().next().value!)
  try { localStorage.setItem(ZOOM_KEY, JSON.stringify({ last: scale, files: Object.fromEntries(files) })) } catch { /* private mode / quota */ }
}
