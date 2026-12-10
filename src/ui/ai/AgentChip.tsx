// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { forwardRef } from 'react'
import type { AgentDefinition } from '../../core/ai/agent/agents'
import { agentIcon } from '../agents/agentIcon'
import styles from './AgentChip.module.css'

/** A leading `@Agent` mention: the agent's icon in place of the `@`, then its name. */
export const AgentChip = forwardRef<HTMLSpanElement, { agent: AgentDefinition }>(({ agent }, ref) => {
  const Icon = agentIcon(agent.icon)
  return (
    <span ref={ref} className={styles.chip} aria-label={`Agent: ${agent.name}`}>
      <Icon size={14} aria-hidden />
      {agent.name}
    </span>
  )
})
