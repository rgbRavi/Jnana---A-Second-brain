// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// The note/canvas audio player. Own controls rather than the native ones, which
// look different in each WebView and ignore the theme. The hidden <audio> stays
// the source of truth: timestamp links seek it from outside (`seek` in
// MarkdownLite, `seekInView` in the live editor), so the UI only mirrors its events.
// Rendered inside editor widgets, so no React context here (LiveEditor.embeds.test).

import { useState, useEffect, useRef, type MouseEvent, type ReactNode } from 'react'
import { ClockPlus, FastForward, Pause, Play, Rewind, Volume2, VolumeX } from 'lucide-react'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { mediaUrl } from '../core/notes'
import { toast } from '../lib/toast'
import { ContextMenu } from './ContextMenu'
import { SettingSlider } from './settings/SettingControls'
import styles from './AsyncAudio.module.css'

interface Props {
  filename: string
  preload?: 'none' | 'metadata' | 'auto'
  lazy?: boolean
  /** Which audio embed of its note this is: adds "Copy timestamp", whose
   *  `[A<index>::HH:MM:SS]` token seeks this player once pasted in that note. */
  timestampIndex?: number
  /** Extra controls at the end of the bar (a note's Transcribe button). */
  children?: ReactNode
}

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2]
const SKIP_SECONDS = 15

/** 65 → "1:05", 3725 → "1:02:05". */
export function formatClock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = String(total % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`
}

/** The link token for a moment in audio embed `index` (see AUDIO_TIMESTAMP_SOURCE). */
export function audioTimestamp(index: number, seconds: number): string {
  const total = Math.floor(seconds)
  const parts = [Math.floor(total / 3600), Math.floor((total % 3600) / 60), total % 60]
  return `[A${index}::${parts.map((n) => String(n).padStart(2, '0')).join(':')}]`
}

export function AsyncAudio({ filename, preload = 'metadata', lazy = true, timestampIndex, children }: Props) {
  const [visible, setVisible] = useState(!lazy)
  const containerRef = useRef<HTMLDivElement>(null)

  // Lazy load: only render the <audio> once the container scrolls into view.
  useEffect(() => {
    if (!lazy) {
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
      { rootMargin: '100px' }
    )

    if (containerRef.current) {
      observer.observe(containerRef.current)
    }

    return () => observer.disconnect()
  }, [lazy])

  if (!visible) {
    return <div ref={containerRef} className={styles.player}><div className={styles.bar}><span className={styles.note}>Loading audio…</span></div></div>
  }
  return <AudioPlayer key={filename} filename={filename} preload={preload} timestampIndex={timestampIndex}>{children}</AudioPlayer>
}

function AudioPlayer({ filename, preload, timestampIndex, children }: Omit<Props, 'lazy'>) {
  const ref = useRef<HTMLAudioElement>(null)
  /** Measuring a recording that reports no length (see onLoadedMetadata). */
  const measuring = useRef(false)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [volume, setVolume] = useState(1)
  const [rate, setRate] = useState(1)
  const [failed, setFailed] = useState(false)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)

  const ready = duration > 0

  const toggle = () => {
    const a = ref.current
    if (!a) return
    // A rejected play() is either a quick pause or a failure `onError` reports.
    if (a.paused) a.play()?.catch(() => {})
    else a.pause()
  }
  const seek = (to: number) => {
    const a = ref.current
    if (!a || !ready) return
    a.currentTime = Math.min(duration, Math.max(0, to))
    setTime(a.currentTime) // follow the pointer; timeupdate lags a drag
  }
  const changeVolume = (v: number) => {
    const a = ref.current
    if (!a) return
    a.volume = v
    a.muted = v === 0
  }
  const toggleMute = () => {
    const a = ref.current
    if (!a) return
    if (volume > 0) a.muted = true
    else changeVolume(a.volume || 1)
  }
  const copyTimestamp = async (index: number) => {
    const at = ref.current?.currentTime ?? 0
    try {
      await writeText(audioTimestamp(index, at))
      toast.success(`Copied ${formatClock(at)}. Paste it in this note to link to that moment.`)
    } catch {
      toast.error('Could not copy the timestamp.')
    }
  }
  const openSpeed = (e: MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    setMenu({ x: r.left, y: r.bottom + 4 })
  }

  return (
    <div className={styles.player} role="group" aria-label="Audio player">
      <div className={styles.bar}>
      <audio
        ref={ref}
        src={mediaUrl(filename)}
        preload={preload}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(e) => { if (!measuring.current) setTime(e.currentTarget.currentTime) }}
        onLoadedMetadata={(e) => {
          // MediaRecorder's webm has no length in its header, so it reads as Infinity
          // until the end is reached. Jump past the end to find it, then come back.
          if (e.currentTarget.duration === Infinity) {
            measuring.current = true
            e.currentTarget.currentTime = Number.MAX_SAFE_INTEGER
          }
        }}
        onDurationChange={(e) => {
          const a = e.currentTarget
          if (!Number.isFinite(a.duration)) return
          setDuration(a.duration)
          if (measuring.current) {
            measuring.current = false
            // Already playing means a timestamp link moved it meanwhile: leave it there.
            if (a.paused) a.currentTime = 0
          }
        }}
        onVolumeChange={(e) => setVolume(e.currentTarget.muted ? 0 : e.currentTarget.volume)}
        onRateChange={(e) => setRate(e.currentTarget.playbackRate)}
        onError={() => setFailed(true)}
      />
      {failed ? (
        <span className={styles.note} role="status">This audio can’t be played. The file may be missing or in an unsupported format.</span>
      ) : (
        <>
          <div className={styles.transport}>
            <button type="button" className={`${styles.iconBtn} ${styles.skip}`} disabled={!ready} onClick={() => seek(time - SKIP_SECONDS)} title="Back 15 seconds" aria-label="Back 15 seconds">
              <Rewind size={16} />
            </button>
            <button type="button" className={styles.playBtn} onClick={toggle} title={playing ? 'Pause' : 'Play'} aria-label={playing ? 'Pause' : 'Play'}>
              {playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" className={styles.playIcon} />}
            </button>
            <button type="button" className={`${styles.iconBtn} ${styles.skip}`} disabled={!ready} onClick={() => seek(time + SKIP_SECONDS)} title="Forward 15 seconds" aria-label="Forward 15 seconds">
              <FastForward size={16} />
            </button>
          </div>
          <div className={styles.timeline}>
            <span className={styles.time}>{formatClock(time)}</span>
            <div className={styles.seek}>
              <SettingSlider
                value={Math.min(time, duration)}
                min={0}
                max={duration}
                step={duration < 60 ? 0.1 : 1}
                onChange={seek}
                ariaLabel="Position"
                formatValue={(v) => `${formatClock(v)} of ${formatClock(duration)}`}
              />
            </div>
            <span className={styles.time}>{ready ? formatClock(duration) : '–:––'}</span>
          </div>
          <div className={styles.extras}>
            <button type="button" className={styles.speedBtn} onClick={openSpeed} title="Playback speed" aria-label={`Playback speed, ${rate}×`} aria-haspopup="menu" aria-expanded={menu !== null}>
              {rate}×
            </button>
            <button type="button" className={styles.iconBtn} onClick={toggleMute} title={volume === 0 ? 'Unmute' : 'Mute'} aria-label={volume === 0 ? 'Unmute' : 'Mute'}>
              {volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
            </button>
            <div className={styles.volume}>
              <SettingSlider value={volume} min={0} max={1} step={0.05} onChange={changeVolume} ariaLabel="Volume" formatValue={(v) => `${Math.round(v * 100)}%`} />
            </div>
            {timestampIndex !== undefined && (
              <button type="button" className={styles.iconBtn} disabled={!ready} onClick={() => void copyTimestamp(timestampIndex)} title="Copy timestamp" aria-label="Copy timestamp">
                <ClockPlus size={16} />
              </button>
            )}
          </div>
        </>
      )}
      {children}
      </div>
      {menu && (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={SPEEDS.map((s) => ({
            label: `${s}×`,
            checked: s === rate,
            radio: true,
            onClick: () => { if (ref.current) ref.current.playbackRate = s },
          }))}
        />
      )}
    </div>
  )
}
