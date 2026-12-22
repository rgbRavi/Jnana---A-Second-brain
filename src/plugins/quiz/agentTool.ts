// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Lets agents make quizzes: staged as quiz notes, reviewed in the review folder.

import { createStagedNote } from '../../core/agentRuns'
import { OUTPUT_CAP, registerOutput } from '../../core/ai/agent/outputRegistry'
import { registerTool, type ToolEnv } from '../../core/ai/agent/toolRegistry'
import { FatalToolError, type AgentTool } from '../../core/ai/agent/tools'
import { generateQuiz } from '../../core/ai/quiz'
import { emptyAttempt, scoringOf } from '../../core/ai/quizGrade'
import { generateOpenQuiz } from '../../core/ai/quizOpen'
import { normUrl } from '../../core/ai/webContext'
import { getQuizSettings } from '../../hooks/useQuizSettings'
import { serializeAttempt } from './quizNote'

const makeTool = (kind: string) => (env: ToolEnv): AgentTool | null => {
  if (env.mode !== 'agent' || !env.staged) return null
  const { folder } = env.staged
  let made = 0
  return {
    def: {
      name: 'create_quiz',
      description: 'Make a quiz for the user to review. It is only kept once they approve it. from "web" builds the quiz from the pages you read with read_page this run (all of them, up to 5, unless you list some in links).',
      parameters: {
        type: 'object',
        properties: {
          topic: { type: 'string' },
          count: { type: 'integer', minimum: 1, maximum: 20, description: 'number of questions' },
          from: { type: 'string', enum: ['notes', 'knowledge', 'web'], description: "'notes' (default) quizzes the user's notes; 'knowledge' uses general knowledge; 'web' uses pages you read" },
          links: { type: 'array', items: { type: ['string', 'number'] }, maxItems: 5, description: "URLs or page numbers of pages read with read_page (only with from 'web'; omit to use all)" },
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
      let links: string[] = []
      if (a.from === 'web') {
        if (!env.web) return "No quiz made: web search isn't set up for this agent."
        // urlN holds the requested and final url of every page read_page read in this run.
        const read = env.web.state.urlN
        // First url per page number is the requested one; Map order is read order.
        const byN = new Map<number, string>()
        for (const [url, num] of read) if (!byN.has(num)) byN.set(num, url)
        const asked: unknown[] = Array.isArray(a.links) ? a.links : []
        links = (asked.length === 0
          ? [...byN.values()]
          : asked.map((l) => byN.get(Number(l)) ?? (typeof l === 'string' && read.has(normUrl(l) ?? '') ? l : '')).filter(Boolean)
        ).slice(0, 5)
        if (links.length === 0) return 'No quiz made: read the pages with read_page first, then pass their links.'
      }
      try {
        const { questions, reason, meta } = a.from === 'knowledge' || a.from === 'web'
          ? await generateOpenQuiz({ origin: a.from === 'web' ? 'web' : 'ai', topic, links }, ctx.config, settings, env.vaultId)
          : await generateQuiz({ mode: 'topic', query: topic }, ctx.config, ctx.notes, settings, env.vaultId)
        if (questions.length === 0) return `No quiz made: ${reason ?? 'nothing to ask about'}.`
        let title = `Quiz — ${topic}`
        const content = serializeAttempt(emptyAttempt(questions, title, scoringOf(settings), meta))
        const folderId = await folder()
        for (let i = 2; ; i++) {
          try {
            await createStagedNote(folderId, title, content, [], kind)
            break
          } catch (e) {
            // Tauri invoke rejects with a plain string.
            if (i > 5 || !(e instanceof Error ? e.message : String(e)).includes('already exists')) throw e
            title = `Quiz — ${topic} (${i})`
          }
        }
        made++
        env.onOutput?.()
        return `Created quiz "${title}" with ${questions.length} questions for review.`
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e)
        if (msg.includes('no longer exists')) throw new FatalToolError(msg)
        return `No quiz made: ${msg}`
      }
    },
  }
}

export function registerQuizAgentParts(kind: string): () => void {
  const offs = [
    registerTool({ id: 'jnana.create_quiz', name: 'create_quiz', label: 'Create quiz', summary: 'Make a quiz for you to review', source: 'Quiz', writes: true, make: makeTool(kind) }),
    registerOutput({ id: 'jnana.quiz', label: 'Quizzes', summary: 'Make quizzes for you to review', icon: 'GraduationCap', tool: 'create_quiz', storage: { note: kind } }),
  ]
  return () => offs.forEach((f) => f())
}
