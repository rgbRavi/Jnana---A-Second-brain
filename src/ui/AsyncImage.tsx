// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useRef, useState, useEffect } from 'react'
import { assetUrl } from '../core/notes'

interface Props {
  filename: string
  alt?: string
  className?: string
  lazy?: boolean
}

// Images that have already loaded this session. A remounted embed (moving it,
// re-rendering the editor line, switching tabs) skips the lazy placeholder for
// these — the browser has the bytes cached, so the placeholder would only flash.
const loaded = new Set<string>()

export function AsyncImage({ filename, alt, className, lazy = true }: Props) {
  const [visible, setVisible] = useState(!lazy || loaded.has(filename))
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!lazy || loaded.has(filename)) {
      setVisible(true)
      return
    }

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin: '50px' }
    )

    if (containerRef.current) {
      observer.observe(containerRef.current)
    }

    return () => observer.disconnect()
  }, [lazy, filename])

  if (!visible) {
    return (
      <div
        ref={containerRef}
        className={className}
        style={{
          background: 'var(--surface-2)',
          borderRadius: '10px',
          minHeight: '200px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <span className="image-loading">Loading image...</span>
      </div>
    )
  }

  return (
    <div ref={containerRef}>
      <img
        src={assetUrl(filename)}
        alt={alt || 'Note attachment'}
        className={className}
        onLoad={() => loaded.add(filename)}
      />
    </div>
  )
}
