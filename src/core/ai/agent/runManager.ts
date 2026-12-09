// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Module-level manager for background agent runs (no React): runs survive route
// changes, execute one at a time, and persist every change via saveAgentRun.

import { createReviewFolder, deleteAgentRun, discardReviewFolder, listAgentRuns, listStagedNotes, markInterruptedRuns, saveAgentRun } from '../../agentRuns'
import { getAllNotes } from '../../notes'
import { DEFAULT_VAULT_ID } from '../../../types'
import { getAdvancedAiSettings } from '../../../hooks/useAdvancedAiSettings'
import { eventBus } from '../../../lib/eventBus'
import { log } from '../../../lib/logger'
import { toast } from '../../../lib/toast'
import { loadAiConfig } from '../config'
import { agentById, type AgentRun } from './agents'
import { backgroundTools } from './backgroundTools'
import { runAgent } from './run'

let runs: AgentRun[] = []
let queue: string[] = []
let active: string | null = null
let inited = false
let controllers = new Map<string, AbortController>()
let saves = new Map<string, Promise<void>>()
const listeners = new Set<() => void>()

export const subscribeRuns = (l: () => void): (() => void) => {
  listeners.add(l)
  return () => { listeners.delete(l) }
}
export const getRuns = (): AgentRun[] => runs
export const isRunActive = (id: string | null | undefined): boolean => {
  const s = runs.find((r) => r.id === id)?.status
  return s === 'queued' || s === 'running'
}

export function __resetRunManagerForTests(): void {
  runs = []; queue = []; active = null; inited = false
  controllers = new Map(); saves = new Map()
}

const emit = () => listeners.forEach((l) => l())
const find = (id: string) => runs.find((r) => r.id === id)

// Replace the run (new array + new object), notify, and persist after the previous save for it.
function patch(id: string, p: Partial<AgentRun>): AgentRun | undefined {
  const cur = find(id)
  if (!cur) return undefined
  const next = { ...cur, ...p, updatedAt: Date.now() }
  runs = runs.map((r) => (r.id === id ? next : r))
  emit()
  const prev = saves.get(id) ?? Promise.resolve()
  saves.set(id, prev.then(() => saveAgentRun(next)).catch((e) => log.error('Saving agent run failed', e)))
  return next
}

export async function initRunManager(): Promise<void> {
  if (inited) return
  inited = true
  await markInterruptedRuns()
  runs = await listAgentRuns()
  emit()
}

function pump(): void {
  if (active) return
  const id = queue.shift()
  if (id) void execute(id)
}

export async function launchRun(agentId: string, prompt: string, vaultId: string): Promise<AgentRun> {
  const now = Date.now()
  const run: AgentRun = {
    id: crypto.randomUUID(), agentId, vaultId, prompt, status: 'queued', steps: [], transcript: [],
    answer: '', error: null, reviewFolderId: null, stepCount: 0, noteCount: 0, createdAt: now, updatedAt: now,
  }
  runs = [run, ...runs]
  emit()
  const prev = saves.get(run.id) ?? Promise.resolve()
  saves.set(run.id, prev.then(() => saveAgentRun(run)).catch((e) => log.error('Saving agent run failed', e)))
  queue.push(run.id)
  pump()
  return run
}

export function cancelRun(id: string): void {
  const run = find(id)
  if (!run) return
  if (run.status === 'queued') {
    queue = queue.filter((q) => q !== id)
    patch(id, { status: 'cancelled' })
  } else if (run.status === 'running') controllers.get(id)?.abort()
}

export async function resumeRun(id: string): Promise<void> {
  if (find(id)?.status !== 'interrupted') return
  patch(id, { status: 'queued', error: null })
  queue.push(id)
  pump()
}

export async function discardRun(id: string): Promise<void> {
  const run = find(id)
  if (run?.reviewFolderId && (await listStagedNotes(run.reviewFolderId)).length > 0) await discardReviewFolder(run.reviewFolderId)
  await forgetRun(id)
}

export async function forgetRun(id: string): Promise<void> {
  await deleteAgentRun(id)
  runs = runs.filter((r) => r.id !== id)
  emit()
}

async function execute(id: string): Promise<void> {
  active = id
  const ctrl = new AbortController()
  controllers.set(id, ctrl)
  patch(id, { status: 'running' })
  const def = agentById(find(id)!.agentId)
  let error: string | null = null
  try {
    if (!def) throw new Error('Unknown agent.')
    const config = await loadAiConfig()
    if (!config.enabled) throw new Error('AI is turned off. Turn it on in Settings → AI.')
    const run = find(id)!
    const notes = (await getAllNotes()).filter((n) => (n.vaultId ?? DEFAULT_VAULT_ID) === run.vaultId)
    let folderId = run.reviewFolderId
    if (!folderId) {
      folderId = (await createReviewFolder(run.vaultId, run.prompt.trim().slice(0, 48), id)).id
      patch(id, { reviewFolderId: folderId })
    }
    const { tools, systemExtra } = backgroundTools(
      def,
      config,
      {
        folderId,
        maxNotes: def.limits.maxNotes ?? Infinity,
        written: () => find(id)?.noteCount ?? 0,
        onCreated: () => { patch(id, { noteCount: (find(id)?.noteCount ?? 0) + 1 }) },
      },
      getAdvancedAiSettings().noteContextTokens,
    )
    const resume = run.transcript.length ? run.transcript : undefined
    await runAgent(config, run.prompt, [], notes, {
      tools, systemExtra, system: def.instructions, signal: ctrl.signal, resume,
      maxSteps: def.limits.maxSteps - run.stepCount,
      onStep: (s) => {
        const cur = find(id)
        if (cur) patch(id, { steps: [...cur.steps, { tool: s.tool, thought: s.thought, at: Date.now() }], stepCount: cur.stepCount + 1 })
      },
      onCheckpoint: (messages) => { patch(id, { transcript: messages }) },
    }).then((res) => { if (!ctrl.signal.aborted) patch(id, { answer: res.answer }) })
  } catch (e) {
    if (!ctrl.signal.aborted) error = e instanceof Error ? e.message : String(e)
  }
  const cur = find(id)
  if (cur) {
    if (error != null) patch(id, { status: 'failed', error })
    else if (ctrl.signal.aborted) patch(id, { status: 'cancelled' })
    else {
      const bare = cur.stepCount === 0 && cur.noteCount === 0
      patch(id, {
        status: 'done',
        answer: bare ? `The model answered without using tools — it may not support tool calling.\n\n${cur.answer}` : cur.answer,
      })
    }
    const name = def?.name ?? 'Agent'
    if (error != null) toast.error(`${name} stopped: ${error}`)
    else if (!ctrl.signal.aborted) {
      if (cur.noteCount === 0) toast.success(`${name} finished \u2014 no notes were written.`)
      else {
        toast.success(`${name} finished \u2014 ${cur.noteCount === 1 ? '1 note' : `${cur.noteCount} notes`} to review`, undefined, {
          label: 'Review',
          onClick: () => eventBus.emit('rail:open', { id: 'agent-runs' }),
        })
      }
    }
  }
  controllers.delete(id)
  active = null
  pump()
}
