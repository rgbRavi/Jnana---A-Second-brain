// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// The body of an expanded review folder: its staged notes (which the notes list
// never contains — Rust hides them) plus approve / discard. Rows open a read-only
// peek; the folder-level handlers are exported so FolderTree's menu can reuse them.

import { useCallback, useEffect, useState } from 'react'
import { FileText, GraduationCap } from 'lucide-react'
import { useNotesContext } from '../../context/NotesContext'
import { useAgentRuns } from '../../hooks/useAgentRuns'
import {
  approveReviewFolder,
  approveReviewItems,
  deleteStagedItem,
  listStagedItems,
  type StagedItem,
  discardReviewFolder,
  discardStagedNote,
  listStagedNotes,
  titleClashes,
} from '../../core/agentRuns'
import { findOutput, type PreviewSpec } from '../../core/ai/agent/outputRegistry'
import { agentIcon } from './agentIcon'
import { StagedItemPreview } from './StagedItemPreview'
import { changeOf, StagedChanges } from './StagedChanges'
import { showHidden } from '../../core/ai/agent/changeText'
import { isRunActive } from '../../core/ai/agent/runManager'
import { notesLinkingTo } from '../../lib/noteLinks'
import { eventBus } from '../../lib/eventBus'
import { useApproving, whileApproving } from '../../lib/approving'
import { plural } from '../../lib/plural'
import { toast } from '../../lib/toast'
import { showConfirmDialog } from '../../lib/dialog'
import { log } from '../../lib/logger'
import { DEFAULT_VAULT_ID, type Folder, type Note } from '../../types'
import { NoteModal } from '../NoteModal'
import styles from './ReviewNotes.module.css'

export const APPROVE_WAIT = 'Wait for the run to finish (or cancel it) before approving.'

const NO_PREVIEW: PreviewSpec = { type: 'fields', rows: [{ label: 'Details', value: 'This item can no longer be previewed.' }] }
const LOADING: PreviewSpec = { type: 'markdown', text: 'Loading preview…' }

/** Approve a review folder, confirming first before changing existing notes or if staged titles clash with live ones. */
export async function approveFolder(folder: Folder, live: Note[]): Promise<boolean> {
  try {
    const [staged, items] = await Promise.all([listStagedNotes(folder.id), listStagedItems(folder.id)])
    const changes = items.flatMap((i) => changeOf(i) ?? [])
    if (
      changes.length > 0 &&
      !(await showConfirmDialog({
        title: `Apply ${plural(changes.length, 'change')} to ${plural(new Set(changes.map((c) => c.noteId)).size, 'note')}?`,
        message: staged.length > 0 || items.length > changes.length ? 'Everything else in this folder is approved too.' : undefined,
        confirmLabel: 'Apply',
      }))
    )
      return false
    const clashes = titleClashes(staged, live)
    if (
      clashes.length > 0 &&
      !(await showConfirmDialog({
        title: 'Approve this review folder?',
        message: clashes.length === 1
          ? '1 note shares a title with a note you already have. Approve anyway?'
          : `${clashes.length} notes share a title with notes you already have. Approve anyway?`,
        confirmLabel: 'Approve',
      }))
    )
      return false
    try {
      return await approveReviewItems(folder.id, () => approveReviewFolder(folder.id))
    } catch (e) {
      log.error('Approve review folder failed', e)
      toast.error(e instanceof Error ? e.message : 'Could not approve the folder.')
      return false
    }
  } catch (e) {
    log.error('Approve review folder failed', e)
    toast.error('Could not approve the folder.')
    return false
  }
}

export async function discardFolder(folder: Folder): Promise<void> {
  const ok = await showConfirmDialog({
    title: 'Discard this review folder?',
    message: 'Its new notes move to Trash and its proposed changes are dropped.',
    confirmLabel: 'Discard',
    danger: true,
  })
  if (!ok) return
  try {
    // Not while it is being approved: changes already read would still be applied.
    if (!(await whileApproving(folder.id, () => discardReviewFolder(folder.id)))) toast.info('This folder is being approved. Try again in a moment.')
  } catch (e) {
    log.error('Discard review folder failed', e)
    toast.error('Could not discard the folder.')
  }
}

export function ReviewNotes({ folder }: { folder: Folder }) {
  const { notes: live } = useNotesContext()
  useAgentRuns() // re-render when the run finishes so Approve enables
  const [staged, setStaged] = useState<Note[]>([])
  const [items, setItems] = useState<StagedItem[]>([])
  const [open, setOpen] = useState<Note | null>(null)
  const [openItem, setOpenItem] = useState<StagedItem | null>(null)

  const load = useCallback(async () => {
    try {
      const [n, i] = await Promise.all([listStagedNotes(folder.id), listStagedItems(folder.id)])
      setStaged(n)
      setItems(i)
    } catch (e) {
      log.error('Load staged notes failed', e)
    }
  }, [folder.id])

  useEffect(() => {
    void load()
    const onChange = (p?: { folderId?: string }) => {
      if (!p || p.folderId === folder.id) void load()
    }
    eventBus.on('review:changed', onChange)
    return () => eventBus.off('review:changed', onChange)
  }, [folder.id, load])

  const active = isRunActive(folder.agentRunId)
  const approving = useApproving(folder.id)
  const blocked = active ? APPROVE_WAIT : approving ? 'Approving…' : undefined

  // A change approved or skipped on its own: once nothing waits, approving the folder removes it.
  const finishIfEmpty = async () => {
    if (isRunActive(folder.agentRunId)) return
    try {
      await whileApproving(folder.id, async () => {
        const [n, i] = await Promise.all([listStagedNotes(folder.id), listStagedItems(folder.id)])
        if (n.length === 0 && i.length === 0 && !isRunActive(folder.agentRunId)) await approveReviewFolder(folder.id)
      })
    } catch (e) {
      log.error('Remove emptied review folder failed', e)
      toast.error('Could not remove the empty review folder.')
    }
  }

  const discardNote = async (note: Note) => {
    const links = notesLinkingTo(note.title, note.vaultId ?? DEFAULT_VAULT_ID, staged, note.id).length
    if (
      links > 0 &&
      !(await showConfirmDialog({
        title: 'Discard this note?',
        message: links === 1
          ? '1 note in this review links here. Discard anyway?'
          : `${links} notes in this review link here. Discard anyway?`,
        confirmLabel: 'Discard',
        danger: true,
      }))
    )
      return
    try {
      await discardStagedNote(note.id, folder.id)
      setOpen(null)
    } catch (e) {
      log.error('Discard staged note failed', e)
      toast.error('Could not discard the note.')
    }
  }

  const discardItem = async (item: StagedItem) => {
    try {
      await deleteStagedItem(item.id, folder.id)
      setOpenItem(null)
    } catch (e) {
      log.error('Discard staged item failed', e)
      toast.error('Could not discard the item.')
    }
  }

  // A plugin's preview can be async; keyed on the item so a late or old result never shows.
  const [preview, setPreview] = useState<{ item: StagedItem; spec: PreviewSpec } | null>(null)
  useEffect(() => {
    if (!openItem) return
    let ignore = false
    const build = async () => {
      const out = findOutput(openItem.kind)
      const v = await out?.validate?.(JSON.parse(openItem.payload))
      return v?.ok ? out?.preview?.(v.value) : undefined
    }
    void build()
      .catch((e) => void log.warn('Preview staged item failed', e))
      .then((spec) => {
        if (!ignore) setPreview({ item: openItem, spec: spec || NO_PREVIEW })
      })
    return () => {
      ignore = true
    }
  }, [openItem])

  return (
    <div className={styles.list}>
      <div className={styles.bar}>
        <button
          type="button"
          className={styles.approve}
          disabled={!!blocked}
          title={blocked}
          onClick={() => void approveFolder(folder, live)}
        >
          Approve folder
        </button>
      </div>
      {staged.length === 0 && items.length === 0 && <div className={styles.empty}>Nothing yet.</div>}
      {staged.map((n) => (
        <button key={n.id} type="button" className={styles.row} onClick={() => setOpen(n)} title={n.title || 'Untitled'}>
          {n.kind === 'quiz' ? <GraduationCap size={16} aria-hidden /> : <FileText size={16} aria-hidden />}
          <span className={styles.name}>{n.title || 'Untitled'}</span>
        </button>
      ))}
      <StagedChanges items={items.filter((i) => changeOf(i))} notes={live} blocked={blocked} onDone={() => void finishIfEmpty()} />
      {items.filter((i) => !changeOf(i)).map((it) => {
        const Icon = agentIcon(findOutput(it.kind)?.icon ?? '')
        return (
          <button key={it.id} type="button" className={styles.row} onClick={() => setOpenItem(it)} title={showHidden(it.title)}>
            <Icon size={16} aria-hidden />
            <span className={styles.name}>{showHidden(it.title)}</span>
          </button>
        )
      })}
      {openItem && (
        <StagedItemPreview
          title={openItem.title}
          spec={preview?.item === openItem ? preview.spec : LOADING}
          approveDisabledReason={blocked}
          onDiscard={() => void discardItem(openItem)}
          onApproveFolder={() => void approveFolder(folder, live).then((ok) => { if (ok) setOpenItem(null) })}
          onClose={() => setOpenItem(null)}
        />
      )}
      {open && (
        <NoteModal
          note={open}
          isOpen
          onClose={() => setOpen(null)}
          reviewActions={{
            onDiscard: () => void discardNote(open),
            onApproveFolder: () => void approveFolder(folder, live).then((ok) => { if (ok) setOpen(null) }),
            approveDisabledReason: blocked,
          }}
        />
      )}
    </div>
  )
}
