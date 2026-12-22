// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn(() => Promise.resolve(null)) }))

import { findTrigger, listTriggers, onTrigger } from '../../core/ai/agent/triggerRegistry'
import { emptyAttempt } from '../../core/ai/quizGrade'
import { onQuizFinished } from '../../core/ai/quizFinished'
import { eventBus } from '../../lib/eventBus'
import { pluginRegistry } from '../../lib/pluginRegistry'
import type { AiConfig, QuizAttempt, QuizQuestion, QuizSettings } from '../../types'
import { QuizRunner } from '../../ui/ai/QuizRunner'
import { QUIZ_PLUGIN_ID, quizPlugin } from './index'
import { quizToExportMarkdown, serializeAttempt } from './quizNote'

const question: QuizQuestion = {
  kind: 'recall', format: 'mcq', question: 'Which one?', options: ['Alpha', 'Beta'], correct: [1],
  answer: 'Beta is correct.', explanation: 'The notes say so.', marks: 1,
}
const settings: QuizSettings = {
  count: 1, formats: { mcq: true, mcma: true, descriptive: true }, weights: { mcq: 1, mcma: 1, descriptive: 1 },
  negativeMarking: false, negativeFraction: 0.25, mcmaRule: 'partial', feedback: 'end', source: 'raw', difficulty: 'mix', verify: true,
}

let latest: QuizAttempt
function Harness({ initial }: { initial: QuizAttempt }) {
  const [attempt, setAttempt] = useState(initial)
  latest = attempt
  return <QuizRunner attempt={attempt} settings={settings} config={{} as AiConfig} onChange={setAttempt} />
}
function finish() {
  const view = render(<Harness initial={emptyAttempt([question], 'Greek')} />)
  fireEvent.click(screen.getByLabelText('Beta'))
  fireEvent.click(screen.getByRole('button', { name: 'Submit answers' }))
  return view
}

const fired = vi.fn()
const offs: Array<() => void> = []
beforeEach(() => {
  pluginRegistry.register(quizPlugin)
  offs.push(onTrigger((part, text) => fired(part.id, text)))
})
afterEach(() => {
  offs.splice(0).forEach((off) => off())
  pluginRegistry.unregister(QUIZ_PLUGIN_ID)
  fired.mockClear()
})

describe('the quiz trigger', () => {
  it('is listed only while the Quiz plugin is on', () => {
    expect(findTrigger('jnana.quizFinished')).toEqual({
      id: 'jnana.quizFinished', label: 'You finish a quiz', summary: 'Sends it your score, answers and marks', source: 'Quiz',
    })
    pluginRegistry.unregister(QUIZ_PLUGIN_ID)
    expect(listTriggers().some((t) => t.id === 'jnana.quizFinished')).toBe(false)
    finish()
    expect(fired).not.toHaveBeenCalled()
  })

  it('fires once with the marked quiz, and the shared event still carries only the score', () => {
    const completed = vi.fn()
    eventBus.on('quiz:completed', completed)
    offs.push(() => eventBus.off('quiz:completed', completed))
    finish()
    expect(latest.marks).toEqual([1])
    expect(fired.mock.calls).toEqual([['jnana.quizFinished', quizToExportMarkdown(serializeAttempt(latest))]])
    expect(completed.mock.calls).toEqual([[{ total: 1, max: 1 }]])
  })

  it('does not fire when a finished quiz is opened again', () => {
    finish().unmount()
    fired.mockClear()
    render(<Harness initial={latest} />)
    expect(screen.getByText('Beta is correct.')).toBeInTheDocument()
    expect(fired).not.toHaveBeenCalled()
  })

  it('a listener that throws does not stop the quiz or the other listeners', () => {
    const next = vi.fn()
    offs.push(onQuizFinished(() => { throw new Error('bad') }), onQuizFinished(next))
    finish()
    expect(screen.getByText('Beta is correct.')).toBeInTheDocument()
    expect(next).toHaveBeenCalledExactlyOnceWith(latest)
  })
})
