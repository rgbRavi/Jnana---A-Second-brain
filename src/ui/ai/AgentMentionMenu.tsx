// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { Bot, BookOpen, Library, FileText, Search, Sparkles, type LucideIcon } from 'lucide-react'
import type { AgentDefinition } from '../../core/ai/agent/agents'
import { useEscapeKey } from '../../hooks/useEscapeKey'
import styles from './AgentMentionMenu.module.css'

const ICONS: Record<string, LucideIcon> = { Bot, BookOpen, Library, FileText, Search, Sparkles }

export const MENTION_LISTBOX_ID = 'agent-mention-listbox'
export const mentionOptionId = (i: number) => `agent-mention-opt-${i}`

export function AgentMentionMenu({ agents, active, onPick, onClose }: {
  agents: AgentDefinition[]
  active: number
  onPick: (a: AgentDefinition) => void
  onClose: () => void
}) {
  useEscapeKey(onClose)
  return (
    <div id={MENTION_LISTBOX_ID} role="listbox" aria-label="Agents" className={styles.menu}>
      {agents.map((a, i) => {
        const Icon = ICONS[a.icon] ?? Bot
        return (
          <div
            key={a.id}
            id={mentionOptionId(i)}
            role="option"
            aria-selected={i === active}
            className={`${styles.item} ${i === active ? styles.active : ''}`}
            onMouseDown={(e) => { e.preventDefault(); onPick(a) }}
          >
            <Icon size={14} aria-hidden />
            <span className={styles.name}>{a.name}</span>
            <span className={styles.desc}>{a.description}</span>
          </div>
        )
      })}
    </div>
  )
}
