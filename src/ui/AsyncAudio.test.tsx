// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { writeText } from '@tauri-apps/plugin-clipboard-manager'
import { audioTimestampAnchored } from '../core/markdown/tokenPatterns'
import { AsyncAudio, audioTimestamp, formatClock } from './AsyncAudio'

vi.mock('@tauri-apps/plugin-clipboard-manager', () => ({ writeText: vi.fn(() => Promise.resolve()) }))

/** jsdom has no media engine: give the element a length and a working play/pause. */
function mount(duration = 240) {
  const { container } = render(<AsyncAudio filename="a.flac" lazy={false} timestampIndex={2}><button>Extra</button></AsyncAudio>)
  const audio = container.querySelector('audio')!
  let length = duration
  Object.defineProperty(audio, 'duration', { configurable: true, get: () => length })
  fireEvent.loadedMetadata(audio)
  fireEvent.durationChange(audio)
  return { audio, setLength: (d: number) => { length = d; fireEvent.durationChange(audio) } }
}

describe('AsyncAudio', () => {
  beforeEach(() => {
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
      fireEvent.play(this)
      return Promise.resolve()
    })
  })
  afterEach(() => vi.restoreAllMocks())

  it('formats clock times', () => {
    expect([0, 65.9, 3725].map(formatClock)).toEqual(['0:00', '1:05', '1:02:05'])
  })

  it('keeps an <audio> without native controls, and shows the extra controls', () => {
    const { audio } = mount()
    expect(audio.controls).toBe(false)
    expect(screen.getByText('Extra')).toBeTruthy()
    expect(screen.getByText('4:00')).toBeTruthy()
  })

  it('plays, and follows a seek made from outside (a timestamp link)', () => {
    const { audio } = mount()
    fireEvent.click(screen.getByLabelText('Play'))
    expect(screen.getByLabelText('Pause')).toBeTruthy()
    audio.currentTime = 75
    fireEvent.timeUpdate(audio)
    expect(screen.getByText('1:15')).toBeTruthy()
  })

  it('skips 15 seconds, clamped to the ends', () => {
    const { audio } = mount(20)
    fireEvent.click(screen.getByLabelText('Forward 15 seconds'))
    expect(audio.currentTime).toBe(15)
    fireEvent.click(screen.getByLabelText('Forward 15 seconds'))
    expect(audio.currentTime).toBe(20)
    fireEvent.click(screen.getByLabelText('Back 15 seconds'))
    expect(audio.currentTime).toBe(5)
  })

  it('sets the speed from a Jnana menu', () => {
    const { audio } = mount()
    fireEvent.click(screen.getByLabelText('Playback speed, 1×'))
    fireEvent.click(screen.getByRole('menuitemradio', { name: '1.5×' }))
    expect(audio.playbackRate).toBe(1.5)
    fireEvent(audio, new Event('ratechange'))
    expect(screen.getByLabelText('Playback speed, 1.5×')).toBeTruthy()
  })

  it('finds the length of a recording that reports none, then returns to the start', () => {
    const { audio, setLength } = mount(Infinity)
    expect(audio.currentTime).toBeGreaterThan(1e9)
    fireEvent.timeUpdate(audio)
    expect(screen.getByText('0:00')).toBeTruthy()
    setLength(12)
    expect(audio.currentTime).toBe(0)
    expect(screen.getByText('0:12')).toBeTruthy()
  })

  it('copies the current moment as a token the note parser accepts', () => {
    const { audio } = mount()
    audio.currentTime = 46.7
    fireEvent.click(screen.getByLabelText('Copy timestamp'))
    expect(writeText).toHaveBeenCalledWith('[A2::00:00:46]')
    expect(audioTimestampAnchored().exec(audioTimestamp(0, 3725))?.[2]).toBe('01:02:05')
  })

  it('says so when the file can’t be played', () => {
    const { audio } = mount()
    fireEvent.error(audio)
    expect(screen.getByRole('status').textContent).toContain('can’t be played')
    expect(screen.queryByLabelText('Play')).toBeNull()
  })
})
