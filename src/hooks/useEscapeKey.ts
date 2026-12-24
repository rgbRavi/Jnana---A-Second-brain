// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useEffect, useRef } from 'react'
import { getDialog } from '../lib/dialog'

/** Close an overlay/picker/dialog on Escape. For surfaces that otherwise close
 *  only on an outside mouse click (no keyboard way out). A ref keeps the
 *  listener stable across renders even when `onClose` is an inline arrow.
 *  `onTop`: for a menu above a dialog; it takes the key before anything else. */
export function useEscapeKey(onClose: () => void, options?: { onTop?: boolean }) {
  const onTop = !!options?.onTop
  const cb = useRef(onClose)
  cb.current = onClose
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A confirm/prompt dialog stacked on top owns Esc (DialogHost closes it);
      // a menu that already handled the key calls preventDefault.
      if (e.key !== 'Escape' || e.defaultPrevented || getDialog()) return
      if (onTop) {
        e.preventDefault()
        e.stopPropagation()
      }
      cb.current()
    }
    document.addEventListener('keydown', onKey, onTop)
    return () => document.removeEventListener('keydown', onKey, onTop)
  }, [onTop])
}
