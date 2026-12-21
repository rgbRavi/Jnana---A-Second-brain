// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// A named-agent run inside a chat: rendered live from the run store, which is the
// run's record (the chat message only carries its id).

import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useAgentRuns } from '../../hooks/useAgentRuns'
import { useAgents } from '../../hooks/useAgents'
import { useFolders } from '../../hooks/useFolders'
import { useNotesContext } from '../../context/NotesContext'
import { answerAsk, discardRun, resumeRun } from '../../core/ai/agent/runManager'
import { listStagedNotes } from '../../core/agentRuns'
import type { AgentRun } from '../../core/ai/agent/agents'
import { eventBus } from '../../lib/eventBus'
import { plural } from '../../lib/plural'
import { toast } from '../../lib/toast'
import { showConfirmDialog } from '../../lib/dialog'
import { agentIcon } from '../agents/agentIcon'
import { ReviewNotes, approveFolder } from '../agents/ReviewNotes'
import { MarkdownLite } from '../editor/MarkdownLite'
import { AgentSteps } from './AgentSteps'
import styles from './AgentRunMessage.module.css'

const statusText = (r: AgentRun): string =>
  ({
    queued: 'Queued',
    running: 'Running…',
    done: 'Done',
    cancelled: 'Stopped',
    failed: `Failed: ${r.error ?? 'unknown error'}`,
    interrupted: 'Interrupted',
    waiting: 'Waiting for your OK',
  })[r.status]

const keepFocus = (e: MouseEvent) => e.preventDefault()

export function AgentRunMessage({ runId }: { runId: string }) {
  const runs = useAgentRuns()
  const run = runs.find((r) => r.id === runId)
  const agents = useAgents()
  const { folders } = useFolders()
  const { notes } = useNotesContext()
  const [staged, setStaged] = useState(0)
  const [open, setOpen] = useState(false)
  const inlineRef = useRef<HTMLDivElement>(null)
  // The list opens below the card, often past the fold: glide it into view (instantly when the user prefers less motion).
  // ReviewNotes loads its list after mounting, so follow the list as it grows for the first moment.
  useEffect(() => {
    const el = inlineRef.current
    if (!open || !el) return
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
    const reveal = () => el.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'nearest' })
    reveal()
    const ro = new ResizeObserver(reveal)
    ro.observe(el)
    const stop = window.setTimeout(() => ro.disconnect(), 1000)
    return () => { window.clearTimeout(stop); ro.disconnect() }
  }, [open])
  const folder = run?.reviewFolderId ? folders.find((f) => f.id === run.reviewFolderId) : undefined
  const folderId = folder?.id
  const status = run?.status

  const load = useCallback(async () => {
    if (!folderId) return
    try {
      setStaged((await listStagedNotes(folderId)).length)
    } catch {
      setStaged(0)
    }
  }, [folderId])
  useEffect(() => {
    void load()
    const onChange = (p?: { folderId?: string }) => { if (!p || p.folderId === folderId) void load() }
    eventBus.on('review:changed', onChange)
    return () => eventBus.off('review:changed', onChange)
  }, [load, folderId, status])

  if (!run) return <div className={styles.muted}>This run was removed.</div>
  const def = agents.find((a) => a.id === run.agentId)
  const Icon = agentIcon(def?.icon ?? '')
  const live = run.status === 'running' || run.status === 'queued'
  // Runs this one started render nested below it; one it is waiting on names itself in the status.
  const children = runs.filter((r) => r.parentRunId === run.id)
  const awaited = run.status === 'running'
    ? children.find((c) => c.waitedOn && (c.status === 'queued' || c.status === 'running' || c.status === 'waiting'))
    : undefined
  const awaitedName = awaited && (agents.find((a) => a.id === awaited.agentId)?.name ?? 'another agent')

  const attempt = async (fn: () => Promise<unknown>, what: string) => {
    try { await fn() } catch { toast.error(`Couldn't ${what}. Please try again.`) }
  }
  const discard = async () => {
    const ok = await showConfirmDialog({ title: 'Discard this run?', message: 'Its unapproved notes move to Trash.', confirmLabel: 'Discard', danger: true })
    if (ok) await attempt(() => discardRun(run.id), 'discard the run')
  }

  const askId = run.ask?.id ?? ''
  const answer = (choice: 'once' | 'always' | 'deny') => attempt(() => answerAsk(run.id, askId, choice), 'send your answer')

  return (
    <div className={styles.root}>
      <div className={styles.head}>
        <Icon size={15} aria-hidden />
        <span className={styles.name}>{def?.name ?? 'Agent'}</span>
        <span className={run.status === 'failed' ? `${styles.status} ${styles.error}` : styles.status} data-status>{awaited ? `Waiting for ${awaitedName}…` : statusText(run)}</span>
      </div>
      {!def && <div className={styles.muted}>This agent was deleted.</div>}
      {run.ask && (
        <div className={styles.ask} role="group" aria-label="Permission request">
          <span>{def?.name ?? 'Agent'} wants to {run.ask.action}.</span>
          <div className={styles.actions}>
            <button type="button" className={styles.btn} onMouseDown={keepFocus} onClick={() => void answer('once')}>Allow once</button>
            {run.ask.canAlways && <button type="button" className={styles.btn} onMouseDown={keepFocus} onClick={() => void answer('always')}>Always allow</button>}
            <button type="button" className={`${styles.btn} ${styles.danger}`} onMouseDown={keepFocus} onClick={() => void answer('deny')}>Deny</button>
          </div>
        </div>
      )}
      {run.steps.length > 0 && (
        <AgentSteps steps={run.steps.map((s) => ({ tool: s.tool, thought: s.thought, args: {}, result: '', label: s.label }))} live={live} />
      )}
      {run.answer && <MarkdownLite content={run.answer} />}
      {folder && staged > 0 && (
        <div className={styles.review}>
          <span>{plural(staged, 'note')} waiting for review</span>
          <div className={styles.actions}>
            <button type="button" className={styles.btn} onMouseDown={keepFocus} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              {open ? 'Hide' : 'Show'}
              {open ? <ChevronDown size={13} aria-hidden /> : <ChevronRight size={13} aria-hidden />}
            </button>
            <button type="button" className={styles.btn} onMouseDown={keepFocus} disabled={live} title={live ? 'Wait for the run to finish.' : undefined} onClick={() => void approveFolder(folder, notes)}>Approve all</button>
          </div>
        </div>
      )}
      {folder && open && staged > 0 && <div ref={inlineRef} className={styles.inline}><ReviewNotes folder={folder} /></div>}
      {children.length > 0 && (
        <div className={styles.children}>
          {[...children].reverse().map((c) => <AgentRunMessage key={c.id} runId={c.id} />)}
        </div>
      )}
      {run.status === 'interrupted' && (
        <div className={styles.actions}>
          <button type="button" className={styles.btn} onMouseDown={keepFocus} disabled={!def} onClick={() => void attempt(() => resumeRun(run.id), 'resume the run')}>Resume</button>
          <button type="button" className={styles.btn} onMouseDown={keepFocus} onClick={() => void discard()}>Discard</button>
        </div>
      )}
    </div>
  )
}
