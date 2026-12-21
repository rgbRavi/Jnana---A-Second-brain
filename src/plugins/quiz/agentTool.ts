// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Lets agents make quizzes: staged as quiz notes, reviewed in the review folder.

import { createStagedNote } from '../../core/agentRuns'
import { OUTPUT_CAP, registerOutput } from '../../core/ai/agent/outputRegistry'
import { registerTool, type ToolEnv } from '../../core/ai/agent/toolRegistry'
import type { AgentTool } from '../../core/ai/agent/tools'
import { generateQuiz } from '../../core/ai/quiz'
import { emptyAttempt, scoringOf } from '../../core/ai/quizGrade'
import { generateOpenQuiz } from '../../core/ai/quizOpen'
import { getQuizSettings } from '../../hooks/useQuizSettings'
import { QUIZ_NOTE_KIND } from './index'
import { serializeAttempt } from './quizNote'

function make(env: ToolEnv): AgentTool | null {
  if (env.mode !== 'agent' || !env.staged) return null
  const folderId = env.staged.folderId
  let made = 0
  return {
    def: {
      name: 'create_quiz',
      description: 'Make a quiz for the user to review. It is only kept once they approve it.',
      parameters: {
        type: 'object',
        properties: {
          topic: { type: 'string' },
          count: { type: 'integer', minimum: 1, maximum: 20, description: 'number of questions' },
          from: { type: 'string', enum: ['notes', 'knowledge'], description: "'notes' (default) quizzes the user's notes; 'knowledge' uses general knowledge" },
        },
        required: ['topic'],
      },
    },
    run: async (a, ctx) => {
      if (made >= OUTPUT_CAP) return `Limit reached (${OUTPUT_CAP}). Stop creating these and give your final answer.`
      if (!env.vaultId) return 'No quiz made: no vault is open.'
      const topic = typeof a.topic === 'string' ? a.topic.trim() : ''
      if (!topic) return 'No quiz made: a quiz needs a topic.'
      const n = Number(a.count)
      const settings = { ...getQuizSettings(), ...(n >= 1 && n <= 20 ? { count: Math.floor(n) } : {}) }
      const { questions, reason, meta } = a.from === 'knowledge'
        ? await generateOpenQuiz({ origin: 'ai', topic, links: [] }, ctx.config, settings, env.vaultId)
        : await generateQuiz({ mode: 'topic', query: topic }, ctx.config, ctx.notes, settings, env.vaultId)
      if (questions.length === 0) return `No quiz made: ${reason ?? 'nothing to ask about'}.`
      const title = `Quiz — ${topic}`
      await createStagedNote(folderId, title, serializeAttempt(emptyAttempt(questions, title, scoringOf(settings), meta)), [], QUIZ_NOTE_KIND)
      made++
      env.onOutput?.()
      return `Created quiz "${title}" with ${questions.length} questions for review.`
    },
  }
}

export function registerQuizAgentParts(): () => void {
  const offs = [
    registerTool({ id: 'jnana.create_quiz', name: 'create_quiz', label: 'Create quiz', summary: 'Make a quiz for you to review', source: 'Quiz', writes: true, make }),
    registerOutput({ id: 'jnana.quiz', label: 'Quizzes', summary: 'Make quizzes for you to review', icon: 'GraduationCap', tool: 'create_quiz', storage: { note: QUIZ_NOTE_KIND } }),
  ]
  return () => offs.forEach((f) => f())
}
