// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Rust-calling service for per-note media layout — presentation metadata
// (width/alignment/caption) for media embeds, kept out of the note's markdown
// in its own table. Mirrors the invoke pattern in core/themes.ts; `json` is
// opaque (frontend-owned shape), same treatment as canvas `data`/theme `json`.

import type { CSSProperties } from 'react'
import { invoke } from './ipc'

export type MediaAlignment = 'left' | 'center' | 'right'

export interface MediaLayout {
  /** Pixel width of the embed. Height follows from the media's own aspect ratio. */
  width?: number
  /** Pixel height — only note embeds (resizable boxes) use it; `mediaLayoutStyle` ignores it, the box applies it. */
  height?: number
  alignment?: MediaAlignment
  caption?: string
}

/** Per-embed style shared by read-mode (NoteEmbeds.tsx) and the live editor's
 *  widgets (LiveEditor.decorations.tsx) so a saved size looks identical in both.
 *  Embeds are always `inline-block`, so consecutive ones on the same markdown
 *  line sit side by side (a row) and never get forced onto their own line.
 *  **Alignment is deliberately NOT applied here** — it's a property of the
 *  embed's row/paragraph, applied as `text-align` on the container (the CM6 line
 *  in the editor, the `<p>` in read-mode) via `alignmentTextAlign` below. That's
 *  what lets aligning a media in a row justify the whole row instead of breaking
 *  it out (the old `display:block` + margin behavior). */
export function mediaLayoutStyle(layout: MediaLayout | undefined): CSSProperties | undefined {
  if (!layout || (!layout.width && !layout.alignment)) return undefined
  const style: CSSProperties = { display: 'inline-block', verticalAlign: 'top', maxWidth: '100%' }
  if (layout.width) style.width = layout.width
  return style
}

/** The `text-align` value that justifies a media embed's container for a saved
 *  alignment. `MediaAlignment` values are already valid `text-align` keywords —
 *  this is the named seam both renderers use so the mapping lives in one place. */
export function alignmentTextAlign(alignment: MediaAlignment | undefined): MediaAlignment | undefined {
  return alignment
}

export const ROW_GAP_PX = 8
/** Share-weight for an embed with no saved width (its natural size isn't known up front). */
const DEFAULT_MEDIA_WEIGHT = 480

/** An embed's weight in a shared row: its saved width, else a nominal one. */
export function mediaWeight(layout: MediaLayout | undefined): number {
  return layout?.width ?? DEFAULT_MEDIA_WEIGHT
}

/** Sizing for one of `rowSize` embeds sharing a markdown line (`rowTotal` = the
 *  row's summed weights). Each is capped at its weight's share of the line, so
 *  a row that fits shows every embed at its own width, and one that wouldn't
 *  shrinks them all in proportion — side by side, never wrapping. Applied to
 *  the editor's frame and read-mode's row wrapper alike. */
export function mediaRowStyle(rowSize: number, weight: number, rowTotal: number): CSSProperties | undefined {
  if (rowSize < 2 || rowTotal <= 0) return undefined
  return {
    maxWidth: `calc((100% - ${rowSize * ROW_GAP_PX}px) * ${weight / rowTotal})`,
    marginInlineEnd: ROW_GAP_PX,
  }
}

/** The saved width that makes an embed *show* `display` px in a row whose other
 *  embeds weigh `rest` in total, given `available` px (line minus gaps). While
 *  the row fits that's `display` itself; past that, every embed shrinks in
 *  proportion, so the width has to outgrow what's shown — the inverse of
 *  `available * w / (w + rest) = display`. */
export function rowWidthForDisplay(display: number, rest: number, available: number): number {
  return display + rest <= available ? display : (display * rest) / (available - display)
}

interface MediaLayoutRow {
  mediaKey: string
  json: string
}

/** All layout entries for a note, keyed by media_key. */
export async function getMediaLayout(noteId: string): Promise<Map<string, MediaLayout>> {
  const rows = await invoke<MediaLayoutRow[]>('get_media_layout', { noteId })
  const map = new Map<string, MediaLayout>()
  for (const row of rows) {
    try {
      map.set(row.mediaKey, JSON.parse(row.json) as MediaLayout)
    } catch {
      // Skip a corrupt row rather than failing the whole note's render.
    }
  }
  return map
}

export async function setMediaLayout(noteId: string, mediaKey: string, layout: MediaLayout): Promise<void> {
  await invoke('set_media_layout', { noteId, mediaKey, json: JSON.stringify(layout) })
}

const pending = new Map<string, ReturnType<typeof setTimeout>>()

/** Coalesces rapid calls (e.g. several resize/align gesture-ends in quick
 *  succession) into one write per `noteId:mediaKey`, off the note-save path. */
export function setMediaLayoutDebounced(noteId: string, mediaKey: string, layout: MediaLayout, delayMs = 400): void {
  const key = `${noteId}:${mediaKey}`
  const existing = pending.get(key)
  if (existing) clearTimeout(existing)
  pending.set(
    key,
    setTimeout(() => {
      pending.delete(key)
      void setMediaLayout(noteId, mediaKey, layout)
    }, delayMs),
  )
}
