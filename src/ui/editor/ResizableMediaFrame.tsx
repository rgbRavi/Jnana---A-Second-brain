// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Resize/move chrome for media widgets in the live editor (read-mode never
// shows this — see NoteEmbeds.tsx, which only ever applies the *saved* size).
// A thin wrapper around whatever embed it's given: shows a corner resize
// handle + drag grip / move buttons on hover, using the same pointer-capture
// gesture pattern as the canvas board's node resize. Size writes are debounced
// and land in note_media_layout — the markdown text itself is never touched.
// Alignment isn't here: media lines align like any other line (the
// `[align:…]` marker, set from the toolbar's Alignment row or the right-click menu).

import { useRef, useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, GripVertical } from 'lucide-react'
import { mediaRowStyle, mediaWeight, ROW_GAP_PX, rowWidthForDisplay, setMediaLayoutDebounced, type MediaLayout } from '../../core/mediaLayout'
import styles from './ResizableMediaFrame.module.css'

interface Props {
  noteId: string
  mediaKey: string
  /** The size loaded from note_media_layout, if any. */
  layout: MediaLayout | undefined
  /** How many embeds share this one's markdown line, and their summed weights
   *  (saved widths, see mediaWeight) — the row splits the line by weight. */
  rowSize: number
  rowTotal: number
  /** Live width during a resize, so row-mates re-share the line as it changes. */
  onResize?: (mediaKey: string, layout: MediaLayout) => void
  children: (layout: MediaLayout | undefined) => ReactNode
  onMoveUp?: () => void
  onMoveDown?: () => void
  /** Begins a pointer drag to reorder / row-up this embed. Owned by LiveEditor
   *  (which has the EditorView needed to hit-test the drop target). */
  onDragStart?: (e: React.PointerEvent) => void
  /** The corner drag also sets `height` (note-embed boxes). */
  resizeHeight?: boolean
}

const MIN_WIDTH = 80
const MIN_HEIGHT = 120

export function ResizableMediaFrame({ noteId, mediaKey, layout, rowSize, rowTotal, onResize, children, onMoveUp, onMoveDown, onDragStart, resizeHeight }: Props) {
  const frameRef = useRef<HTMLSpanElement>(null)
  const gestureRef = useRef<{ startX: number; startWidth: number; startY: number; startHeight: number } | null>(null)
  // Once the user resizes this session, that takes precedence over the
  // (now stale) `layout` prop — same pattern as the canvas's optimistic drag state.
  const [liveLayout, setLiveLayout] = useState<MediaLayout | undefined>(undefined)
  const effective = liveLayout ?? layout

  const persist = (next: MediaLayout, immediate: boolean) => {
    setLiveLayout(next)
    if (!mediaKey) return
    setMediaLayoutDebounced(noteId, mediaKey, next, immediate ? 0 : 400)
  }

  const handleResizeDown = (e: React.PointerEvent) => {
    e.preventDefault()
    e.stopPropagation()
    // Work in *shown* pixels: the handle follows the pointer, starting from the
    // rendered width (a saved width can exceed what a shared row shows). In a
    // row, the shown size maps back to a saved width via rowWidthForDisplay, so
    // growing one embed past the fit point shrinks its row-mates in proportion.
    const frame = frameRef.current
    const line = frame?.closest('.cm-line')
    const cs = line ? getComputedStyle(line) : null
    const lineWidth = line && cs ? line.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) : Infinity
    const inRow = rowSize > 1
    const available = lineWidth - rowSize * ROW_GAP_PX
    const rest = rowTotal - mediaWeight(effective)
    const maxShown = inRow ? available - MIN_WIDTH * (rowSize - 1) : lineWidth
    const startWidth = Math.min(frame?.getBoundingClientRect().width ?? effective?.width ?? 320, maxShown)
    gestureRef.current = { startX: e.clientX, startWidth, startY: e.clientY, startHeight: effective?.height ?? (resizeHeight ? frame?.querySelector('[data-embed-body]')?.getBoundingClientRect().height : undefined) ?? frame?.getBoundingClientRect().height ?? MIN_HEIGHT }
    let last: MediaLayout | null = null

    const onMove = (ev: PointerEvent) => {
      if (!gestureRef.current) return
      const shown = Math.max(MIN_WIDTH, Math.min(maxShown, gestureRef.current.startWidth + (ev.clientX - gestureRef.current.startX)))
      const width = Math.round(inRow ? rowWidthForDisplay(shown, rest, available) : shown)
      last = { ...effective, width }
      if (resizeHeight) last.height = Math.round(Math.max(MIN_HEIGHT, gestureRef.current.startHeight + (ev.clientY - gestureRef.current.startY)))
      setLiveLayout(last)
      // Always report: row-mates re-share live, and a rebuilt widget (after a
      // move) reads its width from the editor's map, not this frame's state.
      onResize?.(mediaKey, last)
    }
    const onUp = () => {
      gestureRef.current = null
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      if (last) persist(last, true)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  return (
    <span className={styles.frame} ref={frameRef} style={mediaRowStyle(rowSize, mediaWeight(effective), rowTotal - mediaWeight(layout) + mediaWeight(effective))} data-media-key={mediaKey} onClick={(e) => e.stopPropagation()}>
      <span className={styles.toolbar}>
        {onDragStart && (
          <button
            type="button"
            className={styles.dragHandle}
            title="Drag to move — drop beside another to place them side by side"
            aria-label="Drag to move media"
            onPointerDown={(e) => { e.preventDefault(); e.stopPropagation(); onDragStart(e) }}
          >
            <GripVertical size={14} />
          </button>
        )}
        {(onMoveUp ?? onMoveDown) && <span className={styles.toolbarSep} />}
        {onMoveUp && (
          <button
            type="button"
            className={styles.alignBtn}
            title="Move up"
            aria-label="Move up"
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); onMoveUp() }}
          >
            <ArrowUp size={14} />
          </button>
        )}
        {onMoveDown && (
          <button
            type="button"
            className={styles.alignBtn}
            title="Move down"
            aria-label="Move down"
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); onMoveDown() }}
          >
            <ArrowDown size={14} />
          </button>
        )}
      </span>
      {children(effective)}
      <span className={styles.resizeHandle} onPointerDown={handleResizeDown} title="Drag to resize" />
    </span>
  )
}
