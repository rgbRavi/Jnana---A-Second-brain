// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Lets agents make quizzes: staged as quiz notes, reviewed in the review folder.

import { loadAiConfig } from '../../core/ai/config'
import { generateQuiz } from '../../core/ai/quiz'
import { emptyAttempt, scoringOf } from '../../core/ai/quizGrade'
import { onQuizFinished } from '../../core/ai/quizFinished'
import { generateOpenQuiz } from '../../core/ai/quizOpen'
import { normUrl } from '../../core/ai/webContext'
import { getQuizSettings } from '../../hooks/useQuizSettings'
import type { PluginAgentRun, PluginAiApi } from '../../lib/pluginApi'
import { quizToExportMarkdown, serializeAttempt } from './quizNote'

async function createQuiz(a: Record<string, unknown>, run: PluginAgentRun): Promise<string> {
  const topic = typeof a.topic === 'string' ? a.topic.trim() : ''
  if (!topic) return 'No quiz made: a quiz needs a topic.'
  const n = Number(a.count)
  const settings = { ...getQuizSettings(), ...(n >= 1 && n <= 20 ? { count: Math.floor(n) } : {}) }
  let links: string[] = []
  if (a.from === 'web') {
    if (!run.pages) return "No quiz made: web search isn't set up for this agent."
    // Every requested and final url of the pages read_page read in this run.
    const read = new Set(run.pages.map((p) => p.url))
    // First url per page number is the requested one; the list is in read order.
    const byN = new Map<number, string>()
    for (const p of run.pages) if (!byN.has(p.n)) byN.set(p.n, p.url)
    const asked: unknown[] = Array.isArray(a.links) ? a.links : []
    links = (asked.length === 0
      ? [...byN.values()]
      : asked.map((l) => byN.get(Number(l)) ?? (typeof l === 'string' && read.has(normUrl(l) ?? '') ? l : '')).filter(Boolean)
    ).slice(0, 5)
    if (links.length === 0) return 'No quiz made: read the pages with read_page first, then pass their links.'
  }
  try {
    const config = await loadAiConfig()
    const { questions, reason, meta } = a.from === 'knowledge' || a.from === 'web'
      ? await generateOpenQuiz({ origin: a.from === 'web' ? 'web' : 'ai', topic, links }, config, settings, run.vaultId)
      : await generateQuiz({ mode: 'topic', query: topic }, config, await run.notes!.getAll(), settings, run.vaultId)
    if (questions.length === 0) return `No quiz made: ${reason ?? 'nothing to ask about'}.`
    const title = `Quiz — ${topic}`
    const content = serializeAttempt(emptyAttempt(questions, title, scoringOf(settings), meta))
    // The host numbers a taken title, so quote the one it settled on.
    const made = await run.emit('jnana.quiz', { title, content })
    return `Created quiz "${made.title}" with ${questions.length} questions for review.`
  } catch (e) {
    return `No quiz made: ${e instanceof Error ? e.message : String(e)}`
  }
}

export function registerQuizAgentParts(ai: PluginAiApi, kind: string): void {
  ai.registerTool({
    id: 'jnana.create_quiz',
    name: 'create_quiz',
    label: 'Create quiz',
    summary: 'Make a quiz for you to review',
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
    run: createQuiz,
  })
  ai.registerOutput({ id: 'jnana.quiz', label: 'Quizzes', summary: 'Make quizzes for you to review', icon: 'GraduationCap', tool: 'create_quiz', storage: { note: kind } })
}

/** Lets the user have an agent start when they finish a quiz. Returns how to stop listening. */
export function registerQuizTrigger(ai: PluginAiApi): () => void {
  // `?.`: a test hands the plugin a partial `ai`; Jnana's own always has it.
  ai.registerTrigger?.({ id: 'jnana.quizFinished', label: 'You finish a quiz', summary: 'Sends it your score, answers and marks' })
  return onQuizFinished((attempt) =>
    ai.fireTrigger('jnana.quizFinished', { text: quizToExportMarkdown(serializeAttempt(attempt)) }))
}
