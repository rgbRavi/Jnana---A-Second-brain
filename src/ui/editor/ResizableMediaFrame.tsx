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
import { mediaRowMaxPx, mediaRowStyle, setMediaLayoutDebounced, type MediaLayout } from '../../core/mediaLayout'
import styles from './ResizableMediaFrame.module.css'

interface Props {
  noteId: string
  mediaKey: string
  /** The size loaded from note_media_layout, if any. */
  layout: MediaLayout | undefined
  /** How many embeds share this one's markdown line — they split the row's width. */
  rowSize: number
  children: (layout: MediaLayout | undefined) => ReactNode
  onMoveUp?: () => void
  onMoveDown?: () => void
  /** Begins a pointer drag to reorder / row-up this embed. Owned by LiveEditor
   *  (which has the EditorView needed to hit-test the drop target). */
  onDragStart?: (e: React.PointerEvent) => void
}

const MIN_WIDTH = 80

export function ResizableMediaFrame({ noteId, mediaKey, layout, rowSize, children, onMoveUp, onMoveDown, onDragStart }: Props) {
  const frameRef = useRef<HTMLSpanElement>(null)
  const gestureRef = useRef<{ startX: number; startWidth: number } | null>(null)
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
    // Start from the *rendered* width and clamp to what the line allows: in a
    // shared row the frame's max-width (mediaRowStyle) caps the embed, so a
    // saved width above the cap made the handle move an invisible number.
    const frame = frameRef.current
    const line = frame?.closest('.cm-line')
    const cs = line ? getComputedStyle(line) : null
    const lineWidth = line && cs ? line.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) : Infinity
    const maxWidth = Math.floor(mediaRowMaxPx(lineWidth, rowSize))
    const startWidth = Math.min(frame?.getBoundingClientRect().width ?? effective?.width ?? 320, maxWidth)
    gestureRef.current = { startX: e.clientX, startWidth }

    const onMove = (ev: PointerEvent) => {
      if (!gestureRef.current) return
      const dragged = Math.round(gestureRef.current.startWidth + (ev.clientX - gestureRef.current.startX))
      const width = Math.max(MIN_WIDTH, Math.min(maxWidth, dragged))
      setLiveLayout({ ...effective, width })
    }
    const onUp = () => {
      gestureRef.current = null
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      setLiveLayout((cur) => {
        if (cur) persist(cur, true)
        return cur
      })
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  return (
    <span className={styles.frame} ref={frameRef} style={mediaRowStyle(rowSize)} data-media-key={mediaKey} onClick={(e) => e.stopPropagation()}>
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
