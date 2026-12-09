// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { AgentSteps } from './AgentSteps'
import type { AgentStep } from '../../core/ai'

const steps: AgentStep[] = [
  { tool: 'search_notes', args: { query: 'deepfake' }, result: '[]', thought: 'Looking for the paper note.' },
  { tool: 'create_note', args: { title: 'Synthesis' }, result: 'Proposed', thought: 'Creating the synthesis.' },
]

describe('AgentSteps', () => {
  it('shows "Working…" and only the latest step while the agent runs', () => {
    render(<AgentSteps steps={steps} live />)
    expect(screen.getByText('Working…')).toBeTruthy()
    expect(screen.queryByText('Looking for the paper note.')).toBeNull()
    expect(screen.getByText('Creating the synthesis.')).toBeTruthy()
  })

  it('folds to a step count when done and expands on click', () => {
    render(<AgentSteps steps={steps} live={false} />)
    expect(screen.queryByText('Creating the synthesis.')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Worked through 2 steps/ }))
    expect(screen.getByText('Looking for the paper note.')).toBeTruthy()
    expect(screen.getByText('Creating the synthesis.')).toBeTruthy()
  })
})
