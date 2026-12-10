// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Right-rail "Agent runs" panel: start a background agent run and follow it.

import { useState, type MouseEvent } from 'react'
import { useAgentRuns } from '../../hooks/useAgentRuns'
import { useFolders } from '../../hooks/useFolders'
import { getActiveVaultId } from '../../hooks/useVaults'
import { BUILTIN_AGENTS, agentById, estimateRunTokens, type AgentRun } from '../../core/ai/agent/agents'
import { cancelRun, discardRun, forgetRun, launchRun, resumeRun } from '../../core/ai/agent/runManager'
import { isReviewFolder } from '../../core/agentRuns'
import { showConfirmDialog } from '../../lib/dialog'
import { toast } from '../../lib/toast'
import { SettingSelect } from '../settings/SettingControls'
import { ReviewNotes } from '../agents/ReviewNotes'
import styles from './AgentRunsPanel.module.css'

const STATUS: Record<AgentRun['status'], string> = {
  queued: 'Queued',
  running: 'Running',
  done: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled',
  interrupted: 'Interrupted',
}

const keepFocus = (e: MouseEvent) => e.preventDefault()

function Btn({ label, onClick, disabled, danger }: { label: string; onClick: () => void; disabled?: boolean; danger?: boolean }) {
  return (
    <button
      className={danger ? `${styles.btn} ${styles.danger}` : styles.btn}
      onMouseDown={keepFocus}
      onClick={onClick}
      disabled={disabled}
    >
      {label}
    </button>
  )
}

function RunRow({ run }: { run: AgentRun }) {
  const { folders } = useFolders()
  const def = agentById(run.agentId)
  const folder = run.reviewFolderId ? folders.find((f) => f.id === run.reviewFolderId) : undefined
  const live = run.status === 'running' || run.status === 'queued'
  const last = run.steps[run.steps.length - 1]

  const attempt = async (fn: () => Promise<unknown>, what: string) => {
    try {
      await fn()
    } catch {
      toast.error(`Couldn't ${what}. Please try again.`)
    }
  }
  const discard = async () => {
    const ok = await showConfirmDialog({
      title: 'Discard this run?',
      message: 'Its unapproved notes move to Trash.',
      confirmLabel: 'Discard',
      danger: true,
    })
    if (ok) await attempt(() => discardRun(run.id), 'discard the run')
  }

  return (
    <li className={styles.run}>
      <div className={styles.runHead}>
        <span className={styles.agent}>{def?.name ?? 'Agent'}</span>
        <span className={styles.status}>{STATUS[run.status]}</span>
      </div>
      <div className={styles.prompt} title={run.prompt}>{run.prompt}</div>
      <div className={styles.meta}>
        step {run.stepCount} / {def?.limits.maxSteps ?? '?'} · {run.noteCount} notes
      </div>
      {run.status === 'running' && last && (
        <div className={styles.meta}>
          {last.tool}: {last.thought.split('\n')[0]}
        </div>
      )}
      {run.status === 'failed' && run.error && <div className={styles.error}>{run.error}</div>}
      {folder && isReviewFolder(folder) && !live && run.status !== 'interrupted' && <ReviewNotes folder={folder} />}
      <div className={styles.actions}>
        {live && <Btn label="Cancel" onClick={() => cancelRun(run.id)} />}
        {run.status === 'interrupted' && (
          <>
            <Btn label="Resume" onClick={() => void attempt(() => resumeRun(run.id), 'resume the run')} />
            <Btn label="Discard" danger onClick={() => void discard()} />
          </>
        )}
        {(run.status === 'done' || run.status === 'failed' || run.status === 'cancelled') && (
          <Btn label="Remove from list" onClick={() => void attempt(() => forgetRun(run.id), 'remove the run')} />
        )}
      </div>
    </li>
  )
}

export function AgentRunsPanel() {
  const runs = useAgentRuns()
  const [agentId, setAgentId] = useState(BUILTIN_AGENTS[0].id)
  const [prompt, setPrompt] = useState('')

  const start = async () => {
    const def = agentById(agentId)
    const text = prompt.trim()
    if (!def || !text) return
    const k = Math.round(estimateRunTokens(def) / 1000)
    const ok = await showConfirmDialog({
      title: `Run ${def.name} in the background?`,
      message: `Up to ${def.limits.maxSteps} steps and ${def.limits.maxNotes} notes — roughly ${k}k tokens on your model. New notes go to a review folder; nothing changes in your vault until you approve it.`,
      confirmLabel: 'Start',
    })
    if (!ok) return
    try {
      await launchRun(agentId, text, getActiveVaultId(), { conversationId: crypto.randomUUID() })
      setPrompt('')
    } catch {
      toast.error("Couldn't start the run. Please try again.")
    }
  }

  return (
    <div className={styles.panel}>
      <SettingSelect
        value={agentId}
        onChange={setAgentId}
        options={BUILTIN_AGENTS.map((a) => ({ value: a.id, label: a.name }))}
        ariaLabel="Agent"
      />
      <textarea
        className={styles.input}
        rows={3}
        value={prompt}
        placeholder="What should it work on?"
        aria-label="Prompt"
        onChange={(e) => setPrompt(e.target.value)}
      />
      <Btn label="Start" disabled={!prompt.trim()} onClick={() => void start()} />
      {runs.length > 0 && (
        <ul className={styles.list}>
          {runs.map((r) => (
            <RunRow key={r.id} run={r} />
          ))}
        </ul>
      )}
    </div>
  )
}
