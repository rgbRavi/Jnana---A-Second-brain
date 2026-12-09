// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useEffect, useRef } from 'react'

/** Multiplicative zoom step for one wheel event: a mouse notch (~100px) is ~35%,
 *  a trackpad pinch (many small ctrl+wheel events) zooms smoothly. */
export function wheelZoomFactor(e: WheelEvent): number {
  const delta = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY
  return Math.exp(-delta * 0.003)
}

/** Ctrl+wheel (and trackpad pinch, which arrives as ctrl+wheel) on `ref`'s element
 *  calls `onZoom(factor, event)` and swallows the event so the WebView doesn't
 *  page-zoom. Non-passive native listener: React's onWheel can't preventDefault. */
export function useCtrlWheelZoom<T extends HTMLElement>(
  ref: React.RefObject<T | null>,
  onZoom: (factor: number, e: WheelEvent) => void,
  enabled = true,
): void {
  const cb = useRef(onZoom)
  cb.current = onZoom
  useEffect(() => {
    const el = ref.current
    if (!el || !enabled) return
    const handler = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      cb.current(wheelZoomFactor(e), e)
    }
    el.addEventListener('wheel', handler, { passive: false })
    return () => el.removeEventListener('wheel', handler)
  }, [ref, enabled])
}
