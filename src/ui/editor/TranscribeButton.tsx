// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// The audio player's Transcribe button. Until transcription is set up it shows
// faint and struck through, and its hover hint links to the setting. Lives inside
// live-editor widgets (own React root): no context or router, hence the event.

import { useGlass } from '../../lib/glass/glass'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Captions, LoaderCircle } from 'lucide-react'
import { useTranscription } from '../../context/TranscriptionContext'
import { useTranscriptionReady } from '../../hooks/useAiEnabled'
import { useEscapeKey } from '../../hooks/useEscapeKey'
import { eventBus } from '../../lib/eventBus'
import playerStyles from '../AsyncAudio.module.css'
import styles from './TranscribeButton.module.css'

const openSetup = () => eventBus.emit('settings:reveal', { tab: 'ai', anchor: 'transcription', label: 'Transcription' })

export function TranscribeButton({ noteId, filename }: { noteId: string; filename: string }) {
  const { jobs, transcribe } = useTranscription()
  const ready = useTranscriptionReady()
  const busy = jobs.some((j) => j.filename === filename && j.status === 'running')

  if (!ready && !busy) return <SetupButton />
  const label = busy ? 'Transcribing…' : 'Transcribe'
  return (
    <button
      type="button"
      className={playerStyles.iconBtn}
      disabled={busy}
      onClick={() => transcribe(noteId, filename)}
      title={label}
      aria-label={label}
    >
      {busy ? <LoaderCircle size={16} className={styles.spin} /> : <Captions size={16} />}
    </button>
  )
}

/** Looks disabled but isn't: clicking does what the hint's link does, so keyboard
 *  and touch users get there too. No `title`: the global tooltip can't hold a link. */
function SetupButton() {
  const ref = useRef<HTMLButtonElement>(null)
  const timer = useRef<number | undefined>(undefined)
  const [anchor, setAnchor] = useState<DOMRect | null>(null)

  useEffect(() => () => window.clearTimeout(timer.current), [])
  const show = () => {
    window.clearTimeout(timer.current)
    if (ref.current) setAnchor(ref.current.getBoundingClientRect())
  }
  // Delayed, so the pointer can cross the gap to the link.
  const hide = () => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setAnchor(null), 200)
  }

  return (
    // React events bubble through the portal: hovering the hint counts as hovering this.
    <span className={styles.setup} onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide}>
      <button
        ref={ref}
        type="button"
        className={`${playerStyles.iconBtn} ${styles.off}`}
        onClick={openSetup}
        aria-label="Transcribe is not set up. Set up Whisper server"
      >
        <Captions size={16} />
      </button>
      {anchor && <SetupHint anchor={anchor} onClose={() => setAnchor(null)} />}
    </span>
  )
}

function SetupHint({ anchor, onClose }: { anchor: DOMRect; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: 0, top: 0 })
  useGlass(ref, 'float')
  useEscapeKey(onClose)
  // Fixed to where the button was: a scroll would leave it floating.
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const onScroll = () => close.current()
    window.addEventListener('scroll', onScroll, true)
    return () => window.removeEventListener('scroll', onScroll, true)
  }, [])
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect()
    if (!r) return
    const above = anchor.top - r.height - 6
    setPos({
      left: Math.max(6, Math.min(anchor.left + anchor.width / 2 - r.width / 2, window.innerWidth - r.width - 6)),
      top: above >= 6 ? above : anchor.bottom + 6,
    })
  }, [anchor])

  return createPortal(
    <div ref={ref} className={styles.hint} style={pos}>
      <button type="button" tabIndex={-1} className={styles.link} onClick={openSetup}>
        Set up Whisper server
      </button>
    </div>,
    document.body,
  )
}
