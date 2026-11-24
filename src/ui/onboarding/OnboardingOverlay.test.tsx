// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { act, fireEvent, render, screen } from '@testing-library/react'
import { OnboardingOverlay } from './OnboardingOverlay'
import { openComposer } from '../editor/NoteCreator'

vi.mock('../editor/NoteCreator', () => ({ openComposer: vi.fn() }))
import {
  getOnboardingState,
  openOnboarding,
  closeOnboarding,
  setOnboarding,
} from '../../hooks/useOnboarding'

function reset() {
  closeOnboarding()
  setOnboarding({
    status: 'pending',
    role: null,
    comfort: null,
    launchCount: 1,
    nudgeDismissedLaunch: null,
    forceOnLaunch: false,
  })
}

describe('OnboardingOverlay', () => {
  beforeEach(() => {
    localStorage.clear()
    reset()
  })

  it('renders nothing while closed', () => {
    const { container } = render(<OnboardingOverlay />)
    expect(container).toBeEmptyDOMElement()
  })

  it('opens on the welcome card', () => {
    render(<OnboardingOverlay />)
    act(() => openOnboarding())
    expect(screen.getByText('Welcome to Jnana')).toBeInTheDocument()
  })

  it('blocks Next on a question card until it is answered', () => {
    render(<OnboardingOverlay />)
    act(() => openOnboarding())
    fireEvent.click(screen.getByRole('button', { name: /next/i }))
    expect(screen.getByText('What will you use Jnana for?')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /next/i })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: /Student/ }))
    expect(screen.getByRole('button', { name: /next/i })).not.toBeDisabled()
    expect(getOnboardingState().role).toBe('student')
  })

  it('grows the deck when a power user answers the comfort question', () => {
    render(<OnboardingOverlay />)
    act(() => openOnboarding())
    const dots = () => screen.getAllByTestId('onboarding-dot').length
    expect(dots()).toBe(6) // beginner deck before any answer
    act(() => setOnboarding({ role: 'student', comfort: 'power' }))
    expect(dots()).toBe(11)
  })

  it('skip marks the state skipped and closes', () => {
    render(<OnboardingOverlay />)
    act(() => openOnboarding())
    fireEvent.click(screen.getByRole('button', { name: /skip tour/i }))
    expect(getOnboardingState().status).toBe('skipped')
    expect(screen.queryByText('Welcome to Jnana')).not.toBeInTheDocument()
  })

  it('does not close on Escape', () => {
    render(<OnboardingOverlay />)
    act(() => openOnboarding())
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.getByText('Welcome to Jnana')).toBeInTheDocument()
    expect(getOnboardingState().status).toBe('pending')
  })

  it('Enter advances when the card itself has focus', () => {
    render(<OnboardingOverlay />)
    act(() => openOnboarding())
    expect(screen.getByText('Welcome to Jnana')).toBeInTheDocument()
    // Mount focuses the card (role="dialog" tabIndex={-1}) — mirror that here.
    screen.getByRole('dialog').focus()
    fireEvent.keyDown(window, { key: 'Enter' })
    expect(screen.getByText('What will you use Jnana for?')).toBeInTheDocument()
  })

  it('Enter does not advance while a choice button has focus', () => {
    render(<OnboardingOverlay />)
    act(() => openOnboarding())
    fireEvent.click(screen.getByRole('button', { name: /next/i }))
    expect(screen.getByText('What will you use Jnana for?')).toBeInTheDocument()
    const studentBtn = screen.getByRole('button', { name: /Student/ })
    studentBtn.focus()
    fireEvent.keyDown(window, { key: 'Enter' })
    // Still on the same card — the overlay left the button's native Enter
    // behaviour alone instead of also calling next().
    expect(screen.getByText('What will you use Jnana for?')).toBeInTheDocument()
  })

  it('ArrowRight advances and ArrowLeft goes back', () => {
    render(<OnboardingOverlay />)
    act(() => openOnboarding())
    expect(screen.getByText('Welcome to Jnana')).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'ArrowRight' })
    expect(screen.getByText('What will you use Jnana for?')).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'ArrowLeft' })
    expect(screen.getByText('Welcome to Jnana')).toBeInTheDocument()
  })

  it('an arrow press with a modifier held does not navigate', () => {
    render(<OnboardingOverlay />)
    act(() => openOnboarding())
    expect(screen.getByText('Welcome to Jnana')).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'ArrowRight', altKey: true })
    expect(screen.getByText('Welcome to Jnana')).toBeInTheDocument()
  })

  it('shows a position counter that follows the deck', () => {
    render(<OnboardingOverlay />)
    act(() => openOnboarding())
    expect(screen.getByText('1 of 6')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /next/i }))
    expect(screen.getByText('2 of 6')).toBeInTheDocument()
  })

  describe('finish card', () => {
    function toFinish() {
      render(
        <MemoryRouter>
          <OnboardingOverlay />
        </MemoryRouter>,
      )
      act(() => setOnboarding({ role: 'student', comfort: 'new' }))
      act(() => openOnboarding())
      for (let i = 0; i < 5; i++) fireEvent.click(screen.getByRole('button', { name: /^next$/i }))
    }

    it('has no Skip, and Write my first note completes and opens the composer', () => {
      toFinish()
      expect(screen.queryByRole('button', { name: /skip/i })).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: /write my first note/i }))
      expect(getOnboardingState().status).toBe('done')
      expect(openComposer).toHaveBeenCalled()
    })
  })
})
