// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useCallback, useEffect, useMemo, useState } from 'react'
import { BookOpen, Clock, FileText, Image, Inbox, Music, Pin, Video } from 'lucide-react'
import { useNotesContext } from '../../context/NotesContext'
import { useWorkspaceNotes } from '../../hooks/useWorkspaceNotes'
import { useActiveVaultId } from '../../hooks/useVaults'
import { getLastOpened } from '../../hooks/useSaveLastOpened'
import { getAllLinks } from '../../core/notes'
import { recentMedia } from '../../core/media'
import { eventBus } from '../../lib/eventBus'
import { scopedLog } from '../../lib/logger'

const wsLog = scopedLog('workspaces')
import { NoteModal } from '../../ui/NoteModal'
import { relativeTime, preview } from '../home/dashboard/format'
import type { Note, RecentMedia } from '../../types'
import styles from './Workspaces.module.css'
import panel from './WorkspacePanels.module.css'

interface Props {
  workspaceId: string
  /** Switch the page to the Notes tab (used by empty-state / section links). */
  onGotoNotes: () => void
}

const TYPE_ICON: Record<string, typeof Image> = {
  image: Image,
  video: Video,
  audio: Music,
  pdf: FileText,
  document: FileText,
}

const Title = ({ icon: Icon, children }: { icon: typeof Pin; children: string }) => (
  <h3 className={panel.title}>
    <Icon size={14} aria-hidden className={panel.titleIcon} />
    {children}
  </h3>
)

/**
 * A per-workspace home — the same widgets as the global dashboard, but every
 * metric is derived from this workspace's notes only. Links are counted only
 * when *both* endpoints are in the workspace; imports / continue-learning are
 * intersected with membership. All data is already bulk-loaded elsewhere.
 */
export function WorkspaceDashboard({ workspaceId, onGotoNotes }: Props) {
  const { update, updateTags } = useNotesContext()
  const { notes, pinnedIds } = useWorkspaceNotes(workspaceId)
  const activeVaultId = useActiveVaultId()

  const [links, setLinks] = useState<[string, string][]>([])
  const [imports, setImports] = useState<RecentMedia[]>([])
  const [openNote, setOpenNote] = useState<Note | null>(null)

  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const retry = useCallback(() => { setFailed(false); setReloadKey((k) => k + 1) }, [])

  useEffect(() => {
    let active = true
    const refresh = () => {
      Promise.all([getAllLinks(), recentMedia(40, activeVaultId)])
        .then(([l, m]) => {
          if (!active) return
          setLinks(l)
          setImports(m)
          setFailed(false)
          setLoaded(true)
        })
        .catch((err) => {
          if (!active) return
          wsLog.warn('dashboard load failed', err)
          setFailed(true)
          setLoaded(true)
        })
    }
    refresh()
    const events = ['note:saved', 'note:deleted', 'link:created', 'link:removed']
    events.forEach((e) => eventBus.on(e, refresh))
    return () => {
      active = false
      events.forEach((e) => eventBus.off(e, refresh))
    }
  }, [activeVaultId, reloadKey])

  const scopeIds = useMemo(() => new Set(notes.map((n) => n.id)), [notes])

  const stats = useMemo(() => {
    const within = links.filter(([f, t]) => scopeIds.has(f) && scopeIds.has(t)).length
    const has = (tag: string) => notes.filter((n) => n.tags.includes(tag)).length
    return {
      notes: notes.length,
      links: within,
      pdfs: has('has:pdf'),
      audio: has('has:audio'),
      images: has('has:image'),
    }
  }, [notes, links, scopeIds])

  const metaLine = [
    `${stats.notes} note${stats.notes === 1 ? '' : 's'}`,
    `${stats.links} link${stats.links === 1 ? '' : 's'}`,
    stats.pdfs > 0 && `${stats.pdfs} PDF${stats.pdfs === 1 ? '' : 's'}`,
    stats.audio > 0 && `${stats.audio} audio`,
    stats.images > 0 && `${stats.images} image${stats.images === 1 ? '' : 's'}`,
  ].filter(Boolean).join(' · ')

  const pinned = useMemo(() => notes.filter((n) => pinnedIds.has(n.id)), [notes, pinnedIds])

  const recent = useMemo(
    () => [...notes].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 6),
    [notes],
  )

  const continueLearning = useMemo(() => {
    const byId = new Map(notes.map((n) => [n.id, n]))
    return getLastOpened()
      .map(({ id, at }) => {
        const note = byId.get(id)
        return note ? { note, at } : null
      })
      .filter((x): x is { note: Note; at: number } => x !== null)
      .slice(0, 6)
  }, [notes])

  const recentImports = useMemo(
    () => imports.filter((m) => scopeIds.has(m.noteId)).slice(0, 6),
    [imports, scopeIds],
  )

  if (notes.length === 0) {
    return (
      <div className={styles.dashScroll}>
        <div className={panel.emptyState}>
          <p>Notes you add to this workspace show up here with their links, recent activity and imports.</p>
          <button className={styles.primaryBtn} onClick={onGotoNotes}>Add notes</button>
        </div>
      </div>
    )
  }

  const openById = (id: string) => {
    const n = notes.find((x) => x.id === id)
    if (n) {
      eventBus.emit('note:opened', n)
      setOpenNote(n)
    }
  }

  return (
    <div className={styles.dashScroll}>
      <p className={panel.meta}>{metaLine}</p>
      {!loaded && <p className={panel.status}>Loading…</p>}
      {failed && (
        <p className={panel.status}>
          Couldn’t load links and imports. <button className={panel.retry} onClick={retry}>Retry</button>
        </p>
      )}

      <div className={styles.panels}>
        <section className={styles.panel}>
          <Title icon={Pin}>Pinned</Title>
          {pinned.length === 0 ? (
            <p className={styles.panelEmpty}>Pin a note to keep it here.</p>
          ) : (
            <div className={styles.noteList}>
              {pinned.map((n) => (
                <button key={n.id} className={styles.noteRow} onClick={() => openById(n.id)}>
                  <span className={styles.noteRowTitle}>{n.title || 'Untitled'}</span>
                  <span className={styles.noteRowMeta}>{preview(n.content, 60) || 'No content'}</span>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className={styles.panel}>
          <Title icon={Clock}>Recent activity</Title>
          <div className={styles.noteList}>
            {recent.map((n) => (
              <button key={n.id} className={styles.noteRow} onClick={() => openById(n.id)}>
                <span className={styles.noteRowTitle}>{n.title || 'Untitled'}</span>
                <span className={styles.noteRowMeta}>Edited {relativeTime(n.updatedAt)}</span>
              </button>
            ))}
          </div>
        </section>

        <section className={styles.panel}>
          <Title icon={BookOpen}>Continue learning</Title>
          {continueLearning.length === 0 ? (
            <p className={styles.panelEmpty}>Open a note to start a session — it shows up here.</p>
          ) : (
            <div className={styles.noteList}>
              {continueLearning.map(({ note, at }) => (
                <button key={note.id} className={styles.noteRow} onClick={() => openById(note.id)}>
                  <span className={styles.noteRowTitle}>{note.title || 'Untitled'}</span>
                  <span className={styles.noteRowMeta}>Opened {relativeTime(at)}</span>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className={styles.panel}>
          <Title icon={Inbox}>Recent imports</Title>
          {recentImports.length === 0 ? (
            <p className={styles.panelEmpty}>No imported files in this workspace yet.</p>
          ) : (
            <div className={styles.noteList}>
              {recentImports.map((m) => (
                <button key={m.filename} className={styles.noteRow} onClick={() => openById(m.noteId)}>
                  <span className={styles.noteRowTitle}>
                    {(() => {
                      const Icon = TYPE_ICON[m.mediaType] ?? FileText
                      return <Icon size={14} aria-hidden className={panel.mediaIcon} />
                    })()}
                    {m.noteTitle || 'Untitled'}
                  </span>
                  <span className={styles.noteRowMeta}>
                    {m.mediaType} · {relativeTime(m.createdAt)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      {openNote && (
        <NoteModal
          note={openNote}
          isOpen={!!openNote}
          onClose={() => setOpenNote(null)}
          onUpdate={update}
          onUpdateTags={updateTags}
        />
      )}
    </div>
  )
}
