// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// One registry of things that can start an agent without a click. Firing one only tells the
// handlers; whether an agent may start is decided in ui/agents/autoStart.ts.

import { log } from '../../../lib/logger'

export interface TriggerPart {
  id: string
  /** Completes "Coach can start now: …", e.g. `You finish a quiz`. */
  label: string
  summary: string
  source?: string
}

type TriggerHandler = (part: TriggerPart, text: string) => void

const registry: TriggerPart[] = []
const handlers = new Set<TriggerHandler>()

export const findTrigger = (id: string): TriggerPart | undefined => registry.find((t) => t.id === id)

export const listTriggers = (): TriggerPart[] => [...registry]

export function registerTrigger(p: TriggerPart): () => void {
  if (findTrigger(p.id)) throw new Error(`Trigger already registered: ${p.id}`)
  registry.push(p)
  return () => {
    const i = registry.indexOf(p)
    if (i >= 0) registry.splice(i, 1)
  }
}

export function onTrigger(handler: TriggerHandler): () => void {
  handlers.add(handler)
  return () => void handlers.delete(handler)
}

/** Never throws. An unknown id does nothing. */
export function fireTrigger(id: string, payload?: { text?: string }): void {
  const part = findTrigger(id)
  if (!part) return
  for (const handler of [...handlers]) {
    try {
      handler(part, payload?.text ?? '')
    } catch (e) {
      // the message may quote the trigger's text
      log.error('A trigger handler failed', { id, error: e instanceof Error ? e.name : typeof e })
    }
  }
}
