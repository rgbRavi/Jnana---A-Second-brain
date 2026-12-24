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
import { answerAsk, discardRun, resumeRun, undoRunChange, undoRunFile } from '../../core/ai/agent/runManager'
import { openPath, type SavedFile } from '../../core/apps'
import { listStagedItems, listStagedNotes, reviewSummary } from '../../core/agentRuns'
import { changedPart, showHidden } from '../../core/ai/agent/changeText'
import type { AgentRun, AppliedChange } from '../../core/ai/agent/agents'
import type { Note } from '../../types'
import { eventBus } from '../../lib/eventBus'
import { useApproving } from '../../lib/approving'
import { noteDisplayTitle } from '../../lib/noteTypes'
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
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))
const baseName = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p

const PREVIEW_LINES = 20
const PREVIEW_CAP = 200 * 1024
const CHANGES_SHOWN = 5

// Cut by code points, so a surrogate pair is never split.
const short = (s: string) => {
  const chars = Array.from(showHidden(s).replace(/[\r\n]+/g, ' ').trim())
  return chars.length > 40 ? `${chars.slice(0, 40).join('')}…` : chars.join('')
}

const formatBytes = (n: number): string =>
  n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / (1024 * 1024)).toFixed(1)} MB`

/** What a save would write, as plain text: the first lines, with Show all for the rest. */
function ContentPreview({ text, bytes }: { text: string; bytes: number }) {
  const [all, setAll] = useState(false)
  const lines = text.replace(/\n$/, '').split('\n')
  const more = lines.length > PREVIEW_LINES
  let shown = all || !more ? text : lines.slice(0, PREVIEW_LINES).join('\n')
  if (shown.length > PREVIEW_CAP) shown = `${shown.slice(0, PREVIEW_CAP)}\n… (truncated)`
  return (
    <div className={styles.preview}>
      <pre className={styles.previewText}>{shown}</pre>
      <div className={styles.previewMeta}>
        <span>{`${plural(lines.length, 'line')} · ${formatBytes(bytes)}`}</span>
        {more && (
          <button type="button" className={styles.textBtn} onMouseDown={keepFocus} aria-expanded={all} onClick={() => setAll((a) => !a)}>
            {all ? 'Show less' : 'Show all'}
          </button>
        )}
      </div>
    </div>
  )
}

function FileRow({ runId, stepIndex, file, busy }: { runId: string; stepIndex: number; file: SavedFile; busy: boolean }) {
  const name = baseName(file.path)
  const open = () => openPath(file.path).catch((e) => toast.error(errText(e)))
  const undo = async () => {
    const ok = await showConfirmDialog(file.created
      ? { title: `Delete ${name}?`, message: 'This deletes the file the agent saved.', confirmLabel: 'Delete', danger: true }
      : { title: `Restore the previous ${name}?`, message: 'This puts back the file as it was before the agent saved over it.', confirmLabel: 'Restore' })
    if (!ok) return
    try { await undoRunFile(runId, stepIndex) } catch (e) { toast.error(errText(e)) }
  }
  return (
    <div className={styles.file}>
      <span className={styles.fileName} title={file.path}>{name}</span>
      <span className={styles.tag}>{file.created ? 'new' : 'replaced'}</span>
      {file.undone ? <span className={styles.muted}>Undone</span> : (
        <div className={styles.actions}>
          <button type="button" className={styles.btn} onMouseDown={keepFocus} onClick={() => void open()}>Open</button>
          {!busy && <button type="button" className={styles.btn} onMouseDown={keepFocus} onClick={() => void undo()}>Undo</button>}
        </div>
      )}
    </div>
  )
}

function ChangeRow({ runId, change, note }: { runId: string; change: AppliedChange; note: Note | undefined }) {
  const [busy, setBusy] = useState(false)
  const title = note ? noteDisplayTitle(note) : change.title
  const { from, to } = change.edit
  // Start just before the difference, or both sides of a long one would read the same.
  const part = changedPart(from, to)
  const lead = part.start.length > 15 ? `…${part.start.slice(-15).replace(/^[\uDC00-\uDFFF]/, '')}` : part.start
  const text = /^\n*$/.test(from) ? `Added: ${short(to)}` : `${short(lead + part.from + part.end)} → ${short(lead + part.to + part.end)}`
  const undo = async () => {
    setBusy(true)
    try {
      if (await showConfirmDialog({ title: `Undo this change to ${title}?`, confirmLabel: 'Undo' })) await undoRunChange(runId, change.id)
    } catch (e) {
      toast.error(errText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className={styles.file}>
      <span className={styles.fileName} title={title}>{title}</span>
      <span className={styles.change}>{text}</span>
      {!note ? <span className={styles.muted}>Note deleted</span> : change.undone ? <span className={styles.muted}>Undone</span> : (
        <div className={styles.actions}>
          <button type="button" className={styles.btn} onMouseDown={keepFocus} aria-label={`Undo change to ${title}`} title="Put the old text back" disabled={busy} onClick={() => void undo()}>Undo</button>
        </div>
      )}
    </div>
  )
}

export function AgentRunMessage({ runId }: { runId: string }) {
  const runs = useAgentRuns()
  const run = runs.find((r) => r.id === runId)
  const agents = useAgents()
  const { folders } = useFolders()
  const { notes } = useNotesContext()
  const [staged, setStaged] = useState('')
  const [open, setOpen] = useState(false)
  const [allChanges, setAllChanges] = useState(false)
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
  const approving = useApproving(folderId ?? '')

  const load = useCallback(async () => {
    if (!folderId) return
    try {
      const [n, i] = await Promise.all([listStagedNotes(folderId), listStagedItems(folderId)])
      setStaged(reviewSummary(n, i))
    } catch {
      setStaged('')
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
    const ok = await showConfirmDialog({ title: 'Discard this run?', message: 'Its new notes move to Trash and its proposed changes are dropped.', confirmLabel: 'Discard', danger: true })
    if (ok) await attempt(() => discardRun(run.id), 'discard the run')
  }

  const files = run.steps.flatMap((s, i) => (s.file ? [{ i, file: s.file }] : []))
  // recordChange appends to the last step, so step order is the order approved.
  const changes = run.steps.flatMap((s) => s.changes ?? [])
  const changedIds = new Set(changes.map((c) => c.noteId))
  const changedNotes = notes.filter((n) => changedIds.has(n.id))
  // What was approved. `notes` holds live notes only, so waiting and trashed ones never show.
  // Runs from before notes were recorded fall back to what sits in their folder.
  const madeIds = new Set(run.steps.flatMap((s) => s.noteIds ?? []))
  const approvedFolder = folder && folder.reviewExpiresAt == null ? folder : undefined
  const approved = notes.filter((n) => (madeIds.size ? madeIds.has(n.id) : !!approvedFolder && n.folderId === approvedFolder.id))
  const askId = run.ask?.id ?? ''
  const answer = (choice: 'once' | 'always' | 'deny') => attempt(() => answerAsk(run.id, askId, choice), 'send your answer')

  return (
    <div className={styles.root}>
      <div className={styles.head}>
        <Icon size={15} aria-hidden />
        <span className={styles.name}>{def?.name ?? 'Agent'}</span>
        <span className={run.status === 'failed' ? `${styles.status} ${styles.error}` : styles.status} data-status>{awaited ? `Waiting for ${awaitedName}…` : statusText(run)}</span>
      </div>
      {!def && <div className={styles.muted}>{run.agentId.startsWith('user:') ? 'This agent was deleted.' : "This agent isn't available. Its plugin may be off."}</div>}
      {run.ask && (
        <div className={styles.ask} role="group" aria-label="Permission request">
          <span>{def?.name ?? 'Agent'} wants to {run.ask.action}.{run.ask.sends && ` ${run.ask.sends}`}</span>
          {run.ask.target?.preview && <ContentPreview key={run.ask.id} {...run.ask.target.preview} />}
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
      {files.length > 0 && (
        <div className={styles.files} role="group" aria-label="Saved files">
          <span className={styles.filesHead}>Files</span>
          {files.map(({ i, file }) => (
            <FileRow key={i} runId={run.id} stepIndex={i} file={file} busy={live || run.status === 'waiting'} />
          ))}
        </div>
      )}
      {approved.length > 0 && (
        <div className={styles.files} role="group" aria-label="Approved notes">
          <div className={styles.file}>
            <span className={styles.filesHead}>{plural(approved.length, 'note')} approved</span>
            {approvedFolder && (
              <div className={styles.actions}>
                <button type="button" className={styles.btn} onMouseDown={keepFocus} title={`Show "${approvedFolder.name}" in the file explorer`}
                  onClick={() => eventBus.emit('explorer:reveal', { folderId: approvedFolder.id, vaultId: approvedFolder.vaultId })}>Show folder</button>
              </div>
            )}
          </div>
          {approved.map((n) => (
            <div key={n.id} className={styles.file}>
              <span className={styles.fileName} title={noteDisplayTitle(n)}>{noteDisplayTitle(n)}</span>
              <div className={styles.actions}>
                <button type="button" className={styles.btn} onMouseDown={keepFocus} aria-label={`Open ${noteDisplayTitle(n)}`} onClick={() => eventBus.emit('note:navigate', n)}>Open</button>
              </div>
            </div>
          ))}
        </div>
      )}
      {changes.length > 0 && (
        <div className={styles.files} role="group" aria-label="Approved changes">
          <span className={styles.filesHead}>{plural(changes.length, 'change')} approved</span>
          {(allChanges ? changes : changes.slice(0, CHANGES_SHOWN)).map((c) => (
            <ChangeRow key={c.id} runId={run.id} change={c} note={notes.find((n) => n.id === c.noteId)} />
          ))}
          {changes.length > CHANGES_SHOWN && (
            <button type="button" className={`${styles.textBtn} ${styles.showAll}`} onMouseDown={keepFocus} aria-expanded={allChanges} onClick={() => setAllChanges((a) => !a)}>
              {allChanges ? 'Show less' : 'Show all'}
            </button>
          )}
          {changedNotes.length > 0 && (
            <div className={`${styles.actions} ${styles.openNotes}`}>
              {changedNotes.map((n) => (
                <button key={n.id} type="button" className={styles.btn} onMouseDown={keepFocus} onClick={() => eventBus.emit('note:navigate', n)}>
                  {changedNotes.length === 1 ? 'Open note' : `Open note: ${noteDisplayTitle(n)}`}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {folder && !!staged && (
        <div className={styles.review}>
          <span>{staged} waiting for review</span>
          <div className={styles.actions}>
            <button type="button" className={styles.btn} onMouseDown={keepFocus} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              {open ? 'Hide' : 'Show'}
              {open ? <ChevronDown size={13} aria-hidden /> : <ChevronRight size={13} aria-hidden />}
            </button>
            <button type="button" className={styles.btn} onMouseDown={keepFocus} disabled={live || run.status === 'waiting' || approving} title={live || run.status === 'waiting' ? 'Wait for the run to finish.' : undefined} onClick={() => void approveFolder(folder, notes)}>Approve all</button>
          </div>
        </div>
      )}
      {folder && open && !!staged && <div ref={inlineRef} className={styles.inline}><ReviewNotes folder={folder} /></div>}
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
