// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useGlass } from '../lib/glass/glass'
import { useEffect, useState, useRef } from 'react'
import { ExternalLink, X } from 'lucide-react'
import { openUrl } from '@tauri-apps/plugin-opener'
import { fetchLinkPreview, domainOf, type LinkPreview } from '../core/linkPreview'
import { useInView } from '../hooks/useInView'
import { toast } from '../lib/toast'
import styles from './WebEmbed.module.css'

interface Props {
  url: string
  /** Compact layout for dense contexts (canvas nodes). */
  compact?: boolean
  /** Defer the Open-Graph preview fetch until the card scrolls into view.
   *  On in note cards, off (default) in always-visible contexts like the canvas. */
  lazy?: boolean
  /** Gallery-card preview: make the whole card non-interactive so a click opens
   *  the note modal instead of the embed's own actions (Live view / Open). */
  previewCard?: boolean
}

/**
 * Map a URL to an embeddable variant where the canonical page blocks framing.
 * YouTube watch/short links can't be iframed, but their /embed/ form can.
 */
function liveSrc(url: string): string {
  const yt = url.match(/(?:youtube\.com\/watch\?v=|youtu\.be\/|youtube\.com\/embed\/)([\w-]{11})/)
  if (yt) return `https://www.youtube.com/embed/${yt[1]}`
  return url
}

/**
 * An embedded web page. Defaults to a bookmark/link-preview card (OG metadata
 * fetched + cached Rust-side); "Live view" best-effort loads the page in a
 * sandboxed iframe (many sites block framing — hence the open-in-browser action).
 * Shared by the `![webpage](url)` note embed and canvas link nodes.
 */
export function WebEmbed({ url, compact = false, lazy = false, previewCard = false }: Props) {
  const passthrough = previewCard ? { pointerEvents: 'none' as const } : undefined
  const [preview, setPreview] = useState<LinkPreview | null>(null)
  const [loading, setLoading] = useState(true)
  const [live, setLive] = useState(false)
  const domain = domainOf(url)
  // Every `![webpage]` fires a Rust preview fetch (network on cache-miss); on a
  // Notes page full of embeds that's a fetch storm on load. Defer until visible.
  const [ref, inView] = useInView<HTMLDivElement>(lazy)
  // `compact` is a canvas item, which never gets glass.
  const noGlass = useRef(null)
  useGlass(compact ? noGlass : ref, 'card', !live)

  useEffect(() => {
    if (!inView) return
    let active = true
    setLoading(true)
    fetchLinkPreview(url)
      .then((p) => { if (active) setPreview(p) })
      .catch(() => {})
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [url, inView])

  const open = () => { openUrl(url).catch((e) => toast.error('Could not open link: ' + String(e))) }

  if (live) {
    return (
      <div className={styles.liveWrap} onClick={(e) => e.stopPropagation()} style={passthrough}>
        <div className={styles.liveBar}>
          <span className={styles.liveDomain}>{domain}</span>
          <span className={styles.liveActions}>
            <button className={styles.barBtn} onClick={open} title="Open in browser" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>Open <ExternalLink size={12} /></button>
            <button className={styles.barBtn} onClick={() => setLive(false)} title="Back to card" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><X size={12} /> Card</button>
          </span>
        </div>
        <iframe
          className={styles.frame}
          src={liveSrc(url)}
          title={preview?.title || domain}
          sandbox="allow-scripts allow-same-origin allow-popups allow-forms"
          referrerPolicy="no-referrer"
          loading="lazy"
        />
        <div className={styles.liveNote}>If the page is blank, the site blocked embedding — use “Open ↗”.</div>
      </div>
    )
  }

  const title = preview?.title?.trim() || url

  return (
    <div ref={ref} className={`${styles.card} ${compact ? styles.compact : ''}`} onClick={(e) => e.stopPropagation()} style={passthrough}>
      {preview?.image && !compact && (
        <div className={styles.thumb}>
          <img src={preview.image} alt="" loading="lazy" referrerPolicy="no-referrer" />
        </div>
      )}
      <div className={styles.body}>
        <div className={styles.site}>
          {preview?.favicon && <img className={styles.favicon} src={preview.favicon} alt="" referrerPolicy="no-referrer" />}
          <span className={styles.siteName}>{preview?.siteName || domain}</span>
        </div>
        <div className={styles.title}>{loading ? 'Loading preview…' : title}</div>
        {!compact && preview?.description && <div className={styles.desc}>{preview.description}</div>}
        <div className={styles.actions}>
          <button className={styles.actionBtn} onClick={open} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>Open <ExternalLink size={12} /></button>
          <button className={styles.actionBtn} onClick={() => setLive(true)}>Live view</button>
        </div>
      </div>
    </div>
  )
}
