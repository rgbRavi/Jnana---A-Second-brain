// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it } from 'vitest'
import { sanitizeAdvancedAi } from './useAdvancedAiSettings'

describe('sanitizeAdvancedAi agentRunsAtOnce', () => {
  it('clamps to an integer 0-5; junk means automatic', () => {
    expect(sanitizeAdvancedAi({ agentRunsAtOnce: 9 }).agentRunsAtOnce).toBe(5)
    expect(sanitizeAdvancedAi({ agentRunsAtOnce: -1 }).agentRunsAtOnce).toBe(0)
    expect(sanitizeAdvancedAi({ agentRunsAtOnce: 'x' }).agentRunsAtOnce).toBe(0)
    expect(sanitizeAdvancedAi({ agentRunsAtOnce: 2.4 }).agentRunsAtOnce).toBe(2)
  })
})
