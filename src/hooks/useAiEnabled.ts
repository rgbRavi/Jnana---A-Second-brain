// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useEffect, useState } from 'react'
import { loadAiConfig } from '../core/ai'
import type { AiConfig } from '../types'
import { eventBus } from '../lib/eventBus'

// Last known value, so a remounted consumer (a reopened composer) renders right
// away instead of hiding AI controls for a frame and then popping them in.
let known: boolean | null = null

/** Whether AI is switched on (Settings → AI). Live: follows `ai:configChanged`.
 *  False until the first load resolves (AI is off by default), so AI-only
 *  controls never flash on for a user who has AI off. */
export function useAiEnabled(): boolean {
  const [enabled, setEnabled] = useState(known ?? false)
  useEffect(() => {
    let live = true
    const set = (v: boolean) => {
      known = v
      if (live) setEnabled(v)
    }
    const reload = () => loadAiConfig().then((c) => set(c.enabled)).catch(() => {})
    const onChanged = (p?: { config?: AiConfig }) => {
      if (p?.config) set(p.config.enabled)
      else void reload()
    }
    void reload()
    eventBus.on('ai:configChanged', onChanged)
    return () => {
      live = false
      eventBus.off('ai:configChanged', onChanged)
    }
  }, [])
  return enabled
}
