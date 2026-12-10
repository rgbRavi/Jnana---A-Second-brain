// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect } from 'vitest'
import { Bot } from 'lucide-react'
import { agentIcon, AGENT_ICON_NAMES } from './agentIcon'

describe('agentIcon', () => {
  it('maps known names and falls back to Bot', () => {
    expect(agentIcon('GraduationCap')).not.toBe(Bot)
    expect(agentIcon('nope')).toBe(Bot)
    expect(AGENT_ICON_NAMES).toHaveLength(12)
  })
})
