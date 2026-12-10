// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { AgentChip } from './AgentChip'
import { leadingAgentMention } from '../../core/ai/agent/mention'
import { KNOWLEDGE_BASE_CREATOR } from '../../core/ai/agent/agents'

describe('AgentChip', () => {
  it('renders the labelled name', () => {
    render(<AgentChip agent={KNOWLEDGE_BASE_CREATOR} />)
    expect(screen.getByLabelText('Agent: Knowledge base creator')).toBeTruthy()
  })
})

describe('leadingAgentMention', () => {
  const a = [KNOWLEDGE_BASE_CREATOR]
  it('splits the chip from the rest', () => {
    expect(leadingAgentMention('@Knowledge base creator make notes', a)?.rest).toBe('make notes')
  })
  it('needs a trailing space and a known agent', () => {
    expect(leadingAgentMention('@Knowledge base creator', a)).toBeNull()
    expect(leadingAgentMention('@Nobody hi', a)).toBeNull()
  })
})
