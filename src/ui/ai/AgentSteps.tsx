// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useState } from 'react'
import { Bot, ChevronDown } from 'lucide-react'
import type { AgentStep } from '../../core/ai'
import { plural } from '../../lib/plural'
import styles from './Ai.module.css'

const ICON: Record<string, string> = {
  search_notes: '🔍',
  read_note: '📖',
  recent_notes: '🕒',
  graph_neighbors: '🕸',
  create_note: '✚',
  append_to_note: '✚',
  set_note_tags: '🏷',
  link_notes: '🔗',
}

function label(step: AgentStep): string {
  // Web steps are stored as a short label ("Searched: …" / "Read page n — host"); show it.
  if (step.tool === 'web_search' || step.tool === 'read_page') return step.result.slice(0, 80)
  const a = step.args || {}
  const hint = (a.query ?? a.note ?? a.title ?? a.from ?? '') as string
  return hint ? `${step.tool}: ${String(hint).slice(0, 48)}` : step.tool
}

/**
 * The agent's trace (its reasoning for each round, then the tool it ran), folded
 * like a reasoning model's thinking: while it works, an animated "Working…" over
 * the latest step; once done, "Worked through N steps", expandable to the lot.
 */
export function AgentSteps({ steps, live }: { steps: AgentStep[]; live: boolean }) {
  const [open, setOpen] = useState(false)
  if (!steps.length) return null
  const shown = open ? steps : live ? steps.slice(-1) : []
  let lastThought = ''
  return (
    <div className={styles.thinking} style={{ width: '100%' }}>
      <button type="button" className={styles.thinkingToggle} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Bot size={13} aria-hidden />
        <span className={live ? styles.liveLabel : undefined}>{live ? 'Working…' : `Worked through ${plural(steps.length, 'step')}`}</span>
        <ChevronDown size={13} aria-hidden className={open ? styles.thinkingChevronOpen : undefined} />
      </button>
      {shown.length > 0 && (
        <div className={styles.stepsBody}>
          {shown.map((s, i) => {
            const thought = s.thought?.trim() ?? ''
            const showThought = thought !== '' && thought !== lastThought
            if (thought) lastThought = thought
            return (
              <div key={i} style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                {showThought && <div className={styles.stepThought}>{thought}</div>}
                <span title={s.result.slice(0, 400)} className={styles.stepChip}>
                  <span aria-hidden>{ICON[s.tool] ?? '•'}</span>
                  {label(s)}
                </span>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
