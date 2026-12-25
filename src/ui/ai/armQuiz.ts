// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Sets a quiz up over chosen notes in AI chat: the state FreeChat's own
// starters set. The user sends it.

import { emptyFocus, type FocusState } from '../../core/ai/focusedScope'
import { goToAiMode } from '../../hooks/aiNav'
import { setViewState } from '../../hooks/useViewState'
import { openFocusPanel } from '../../lib/activeFocus'
import { toast } from '../../lib/toast'
import type { Note } from '../../types'
import { openRailPanel } from '../rail/RightRail'
import { FOCUSED_PANEL_ID } from './FocusedMenu'

export const MAX_QUIZ_NOTES = 40

/** Sends nothing. False when there was nothing to arm; the caller navigates to /ai. */
export function armQuiz(notes: Note[]): boolean {
  // A typed note's content is JSON, not text to quiz on.
  const usable = notes.filter((n) => !n.kind)
  if (!usable.length) {
    toast.info('None of these notes has text to quiz on.')
    return false
  }
  if (usable.length > MAX_QUIZ_NOTES) toast.info(`A quiz can use ${MAX_QUIZ_NOTES} notes at most, so it uses the first ${MAX_QUIZ_NOTES}.`)
  setViewState<FocusState>('ai.free.focus', {
    ...emptyFocus(),
    action: 'quiz',
    scopeKind: 'note',
    selectedNotes: usable.slice(0, MAX_QUIZ_NOTES).map((n) => ({ id: n.id, title: n.title.trim() || 'Untitled' })),
  })
  goToAiMode('chat')
  openFocusPanel()
  openRailPanel(FOCUSED_PANEL_ID)
  return true
}
