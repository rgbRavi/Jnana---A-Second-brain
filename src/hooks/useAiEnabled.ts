// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useEffect, useState } from 'react'
import { hasTranscription, loadAiConfig } from '../core/ai'
import type { AiConfig } from '../types'
import { eventBus } from '../lib/eventBus'

// Last known value, so a remounted consumer (a reopened composer) renders right
// away instead of hiding AI controls for a frame and then popping them in.
let known: AiConfig | null = null

/** The saved AI config, live: follows `ai:configChanged`. Null until first loaded. */
function useAiConfig(): AiConfig | null {
  const [config, setConfig] = useState(known)
  useEffect(() => {
    let live = true
    const set = (c: AiConfig) => {
      known = c
      if (live) setConfig(c)
    }
    const reload = () => loadAiConfig().then(set).catch(() => {})
    const onChanged = (p?: { config?: AiConfig }) => {
      if (p?.config) set(p.config)
      else void reload()
    }
    void reload()
    eventBus.on('ai:configChanged', onChanged)
    return () => {
      live = false
      eventBus.off('ai:configChanged', onChanged)
    }
  }, [])
  return config
}

/** Whether AI is switched on (Settings → AI). False until the first load resolves
 *  (AI is off by default), so AI-only controls never flash on for a user who has
 *  AI off. */
export function useAiEnabled(): boolean {
  return useAiConfig()?.enabled ?? false
}

/** Whether transcription is set up. True until the first load resolves, so the
 *  "set up" state never flashes for someone who has it. */
export function useTranscriptionReady(): boolean {
  const config = useAiConfig()
  return config ? hasTranscription(config) : true
}
