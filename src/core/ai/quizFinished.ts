// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Tells Jnana's own code that a quiz was finished, with the attempt. Not on eventBus: any plugin
// can listen there without a permission, and the attempt holds the user's questions and answers.

import { log } from '../../lib/logger'
import type { QuizAttempt } from '../../types'

const listeners = new Set<(attempt: QuizAttempt) => void>()

export function onQuizFinished(l: (attempt: QuizAttempt) => void): () => void {
  listeners.add(l)
  return () => void listeners.delete(l)
}

/** Never throws: finishing the quiz comes first. */
export function notifyQuizFinished(attempt: QuizAttempt): void {
  for (const l of [...listeners]) {
    try {
      l(attempt)
    } catch (e) {
      // the message may quote the quiz
      log.error('A quiz listener failed', { error: e instanceof Error ? e.name : typeof e })
    }
  }
}
