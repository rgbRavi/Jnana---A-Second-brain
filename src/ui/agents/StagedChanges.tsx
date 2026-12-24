// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// The proposed changes in a review folder, grouped by note: each is approved or skipped on its own.
// What shows is text only, with hidden characters spelled out: it comes from an agent or a note.

import type { MouseEvent, ReactNode } from 'react'
import { approveReviewItem, deleteStagedItem, type StagedItem } from '../../core/agentRuns'
import { changedPart, fitChange, showHidden } from '../../core/ai/agent/changeText'
import { CHANGE_KIND, NOTE_GONE, OUTDATED, readChange, type ChangePayload } from '../../core/ai/agent/changeOutput'
import { useApproving } from '../../lib/approving'
import { eventBus } from '../../lib/eventBus'
import { noteDisplayTitle } from '../../lib/noteTypes'
import { plural } from '../../lib/plural'
import { toast } from '../../lib/toast'
import { log } from '../../lib/logger'
import type { Note } from '../../types'
import styles from './StagedChanges.module.css'

/** The item's change; null for anything else, or a payload that can't be read. */
export function changeOf(item: StagedItem): ChangePayload | null {
  if (item.kind !== CHANGE_KIND) return null
  try {
    return readChange(JSON.parse(item.payload))
  } catch {
    return null
  }
}

const CONTEXT = 60
// Cut between characters, never inside a surrogate pair.
const lastOf = (s: string) => (s.length > CONTEXT ? `…${s.slice(-CONTEXT).replace(/^[\uDC00-\uDFFF]/, '')}` : s)
const firstOf = (s: string) => (s.length > CONTEXT ? `${s.slice(0, CONTEXT).replace(/[\uD800-\uDBFF]$/, '')}…` : s)

const keepFocus = (e: MouseEvent) => e.preventDefault()

function Part({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div className={styles.label}>{label}</div>
      {/* Focusable so the keyboard can scroll a long one. */}
      <div className={styles.text} tabIndex={0}>{children}</div>
    </div>
  )
}

interface RowProps {
  item: StagedItem
  change: ChangePayload
  note: Note | undefined
  name: string
  blocked?: string
  approving: boolean
  onDone: () => void
}

function ChangeRow({ item, change, note, name, blocked, approving, onDone }: RowProps) {
  const { find, replace, reason } = change
  const fit = note && !note.kind ? fitChange(note.content, change) : null
  const problem = !note ? NOTE_GONE : !fit || fit.state === 'outdated' ? OUTDATED : null

  // The rest of the line the change is on, from the note as it is now.
  let before = ''
  let after = ''
  if (note && fit?.state === 'fits') {
    const { at, from, to } = fit.edit
    before = lastOf(note.content.slice(0, at).split('\n').pop() ?? '')
    after = firstOf(note.content.slice(at + from.length).split('\n', 1)[0])
    if (!find) before += to.slice(0, to.length - replace.length)
  }
  const part = changedPart(find, replace)
  const marked = (changed: string) => (
    <>
      <span className={styles.context}>{showHidden(before)}</span>
      {showHidden(part.start)}
      {changed && <mark className={styles.mark}>{showHidden(changed)}</mark>}
      {showHidden(part.end)}
      <span className={styles.context}>{showHidden(after)}</span>
    </>
  )

  const approve = async () => {
    try {
      if (await approveReviewItem(item)) onDone()
    } catch (e) {
      // The message can name the note, so it stays out of the log.
      log.warn('Approve change failed')
      toast.error(e instanceof Error ? e.message : 'Could not approve the change.')
    }
  }
  const skip = async () => {
    try {
      await deleteStagedItem(item.id, item.folderId)
    } catch (e) {
      log.error('Skip change failed', e)
      toast.error('Could not skip the change.')
      return
    }
    onDone()
  }

  return (
    <li className={styles.change}>
      {find && <Part label="Before">{marked(part.from)}</Part>}
      <Part label={find ? 'After' : 'Added at the end'}>{marked(part.to)}</Part>
      <Part label="Why">{showHidden(reason)}</Part>
      {problem && <div className={styles.problem}>{problem}</div>}
      <div className={styles.actions}>
        {!problem && (
          <button type="button" className={styles.btn} aria-label={`Approve change ${name}`} title={blocked} disabled={!!blocked}
            onMouseDown={keepFocus} onClick={() => void approve()}>Approve</button>
        )}
        {/* Skip stays on during a run, but not while the folder is being approved: that would still apply it. */}
        <button type="button" className={styles.btn} aria-label={`Skip change ${name}`} disabled={approving}
          onMouseDown={keepFocus} onClick={() => void skip()}>Skip</button>
      </div>
    </li>
  )
}

export function StagedChanges({ items, notes, blocked, onDone }: { items: StagedItem[]; notes: Note[]; blocked?: string; onDone(): void }) {
  const approving = useApproving(items[0]?.folderId ?? '')
  const groups = new Map<string, { item: StagedItem; change: ChangePayload }[]>()
  for (const item of items) {
    const change = changeOf(item)
    if (change) groups.set(change.noteId, [...(groups.get(change.noteId) ?? []), { item, change }])
  }
  return (
    <>
      {[...groups].map(([noteId, changes]) => {
        const note = notes.find((n) => n.id === noteId)
        const title = showHidden(note ? noteDisplayTitle(note) : changes[0].item.title)
        return (
          <section key={noteId} className={styles.group}>
            <div className={styles.head}>
              <h4 className={styles.title}>{title}</h4>
              <span className={styles.count}>{plural(changes.length, 'change')}</span>
              {note && (
                <button type="button" className={styles.btn} aria-label={`Open note ${title}`}
                  onMouseDown={keepFocus} onClick={() => eventBus.emit('note:navigate', note)}>Open note</button>
              )}
            </div>
            <ol className={styles.changes}>
              {changes.map(({ item, change }, i) => (
                <ChangeRow key={item.id} item={item} change={change} note={note} name={`${i + 1} to ${title}`}
                  blocked={blocked} approving={approving} onDone={onDone} />
              ))}
            </ol>
          </section>
        )
      })}
    </>
  )
}
