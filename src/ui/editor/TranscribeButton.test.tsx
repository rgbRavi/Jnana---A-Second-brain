// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect, vi, afterEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { invoke } from '@tauri-apps/api/core'
import { eventBus } from '../../lib/eventBus'
import { hasTranscription, defaultConfig } from '../../core/ai/config'
import type { AiConfig } from '../../types'
import { TranscribeButton } from './TranscribeButton'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }))

const config = (over: Partial<AiConfig>): AiConfig => ({ ...defaultConfig(), enabled: true, ...over })
const LOCAL: Partial<AiConfig> = { transcriptionProvider: 'local', transcriptionBaseUrl: 'http://localhost:8000/v1' }

const show = async (c: AiConfig) => {
  vi.mocked(invoke).mockResolvedValue(c)
  render(<TranscribeButton noteId="n1" filename="a.flac" />)
  // Cached between mounts, so push the value too.
  await act(async () => eventBus.emit('ai:configChanged', { config: c }))
}

describe('hasTranscription', () => {
  it('needs AI on, plus a key for OpenAI or a server of your own', () => {
    expect(hasTranscription(config({}))).toBe(false)
    expect(hasTranscription(config({ hasTranscriptionApiKey: true }))).toBe(true)
    expect(hasTranscription(config(LOCAL))).toBe(true)
    expect(hasTranscription(config({ ...LOCAL, transcriptionBaseUrl: ' ' }))).toBe(false)
    expect(hasTranscription(config({ ...LOCAL, enabled: false }))).toBe(false)
  })
})

describe('TranscribeButton', () => {
  afterEach(() => vi.useRealTimers())

  it('is an icon with its name on hover once set up', async () => {
    await show(config(LOCAL))
    const button = await screen.findByLabelText('Transcribe')
    expect(button.textContent).toBe('')
    expect(button.title).toBe('Transcribe')
  })

  it('otherwise offers the setting, from the hint’s link and from the button', async () => {
    const reveal = vi.fn()
    eventBus.on('settings:reveal', reveal)
    await show(config({}))
    const button = await screen.findByLabelText(/not set up/)
    expect(screen.queryByText('Set up Whisper server')).toBeNull()
    fireEvent.mouseEnter(button.parentElement!)
    fireEvent.click(screen.getByText('Set up Whisper server'))
    fireEvent.click(button)
    expect(reveal).toHaveBeenCalledTimes(2)
    expect(reveal).toHaveBeenCalledWith(expect.objectContaining({ tab: 'ai', anchor: 'transcription' }))
    eventBus.off('settings:reveal', reveal)
  })

  it('keeps the hint while the pointer crosses to it, then closes on leaving or Esc', async () => {
    await show(config({}))
    const wrap = (await screen.findByLabelText(/not set up/)).parentElement!
    fireEvent.mouseEnter(wrap)
    fireEvent.mouseLeave(wrap)
    expect(screen.getByText('Set up Whisper server')).toBeTruthy()
    await waitFor(() => expect(screen.queryByText('Set up Whisper server')).toBeNull())
    fireEvent.mouseEnter(wrap)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByText('Set up Whisper server')).toBeNull()
  })
})
