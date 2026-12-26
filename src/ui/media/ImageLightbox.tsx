// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { useEscapeKey } from '../../hooks/useEscapeKey'
import { useCtrlWheelZoom } from '../../hooks/useCtrlWheelZoom'
import { AsyncImage } from '../AsyncImage'
import MdStyles from '../editor/MarkdownLite.module.css'

const MAX_ZOOM = 8

/** Full-viewport image viewer; closes on backdrop click, the × button or Esc.
 *  Ctrl+scroll / pinch zooms toward the cursor, drag pans while zoomed,
 *  double-click resets. `url` is a `jnana-asset://<filename>` embed URL or a
 *  plain http(s) URL. */
export function ImageLightbox({ url, alt, onClose }: { url: string; alt: string; onClose: () => void }) {
  useEscapeKey(onClose, { onTop: true })
  // translate(x, y) scale(s) with origin 0 0 — so the box's on-screen left/top
  // is its layout position + (x, y), which keeps the cursor math simple.
  const [view, setView] = useState({ s: 1, x: 0, y: 0 })
  const boxRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{ px: number; py: number; x: number; y: number } | null>(null)

  useCtrlWheelZoom(boxRef, (factor, e) => {
    const r = boxRef.current!.getBoundingClientRect()
    setView((v) => {
      const s = Math.min(MAX_ZOOM, Math.max(1, v.s * factor))
      if (s === 1) return { s: 1, x: 0, y: 0 }
      // Keep the image point under the cursor fixed.
      const k = 1 - s / v.s
      return { s, x: v.x + (e.clientX - r.left) * k, y: v.y + (e.clientY - r.top) * k }
    })
  })

  const zoomed = view.s > 1
  return createPortal(
    <div className={MdStyles.fullscreenOverlay} onClick={onClose}>
      <div className={MdStyles.lightboxContent} onClick={(e) => e.stopPropagation()}>
        <button className={MdStyles.fullscreenClose} onClick={onClose} aria-label="Close"><X size={18} /></button>
        <div
          ref={boxRef}
          title={zoomed ? undefined : 'Ctrl+scroll to zoom'}
          style={{
            transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})`,
            transformOrigin: '0 0',
            cursor: zoomed ? (dragRef.current ? 'grabbing' : 'grab') : 'default',
            touchAction: 'none',
          }}
          onDragStart={(e) => e.preventDefault()}
          onDoubleClick={() => setView({ s: 1, x: 0, y: 0 })}
          onPointerDown={(e) => {
            if (!zoomed || e.button !== 0) return
            e.currentTarget.setPointerCapture(e.pointerId)
            dragRef.current = { px: e.clientX, py: e.clientY, x: view.x, y: view.y }
          }}
          onPointerMove={(e) => {
            const d = dragRef.current
            if (d) setView((v) => ({ ...v, x: d.x + e.clientX - d.px, y: d.y + e.clientY - d.py }))
          }}
          onPointerUp={() => { dragRef.current = null }}
        >
          {url.startsWith('jnana-asset://')
            ? <AsyncImage filename={url.replace('jnana-asset://', '')} alt={alt} className={MdStyles.lightboxImage} lazy={false} />
            : <img src={url} alt={alt} className={MdStyles.lightboxImage} />
          }
        </div>
      </div>
    </div>,
    document.body,
  )
}
