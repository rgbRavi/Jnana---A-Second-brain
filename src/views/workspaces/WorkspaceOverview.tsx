// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { noteDisplayTitle } from '../../lib/noteTypes'
import { useCallback, useEffect, useMemo, useState } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'
import { BrainCircuit, ChevronRight, FileText, Image, Link2, Music, Sprout, Tag, Video } from 'lucide-react'
import { useNotesContext } from '../../context/NotesContext'
import { useWorkspaceNotes } from '../../hooks/useWorkspaceNotes'
import { useActiveVaultId } from '../../hooks/useVaults'
import { getLastOpened } from '../../hooks/useSaveLastOpened'
import { getAllLinks } from '../../core/notes'
import { recentMedia } from '../../core/media'
import { getIndexStats, getIndexTimes, loadAiConfig, staleNotes } from '../../core/ai'
import { eventBus } from '../../lib/eventBus'
import { scopedLog } from '../../lib/logger'
import { NoteModal } from '../../ui/NoteModal'
import { ContextMenu, type MenuItem } from '../../ui/ContextMenu'
import { noteMenuItems } from '../../ui/noteMenuItems'
import { openNoteInWorking } from '../notes/working/useWorkingLayout'
import { relativeTime } from '../home/dashboard/format'
import type { Note, RecentMedia } from '../../types'
import { pickUp, tidyUp } from './overviewModel'
import styles from './Workspaces.module.css'
import panel from './WorkspacePanels.module.css'

const wsLog = scopedLog('workspaces')

/** Open in the Working Notes desk: the note:navigate handler in AppLayout also switches to /notes. */
function openInWorking(note: Note) {
  openNoteInWorking(note.id, note.vaultId ?? undefined)
  eventBus.emit('note:navigate', note)
}

interface Props {
  workspaceId: string
  /** Switch the page to the Notes tab (used by empty-state / section links). */
  onGotoNotes: () => void
}

const SHOWN = 12
const IMPORTS_SHOWN = 5

const TYPE_ICON: Record<string, typeof Image> = {
  image: Image,
  video: Video,
  audio: Music,
  pdf: FileText,
  document: FileText,
}

/**
 * One calm page per workspace: what to pick up next, then what needs tidying.
 * Everything is derived from this workspace's notes only; links count only when
 * both endpoints are in the workspace.
 */
export function WorkspaceOverview({ workspaceId, onGotoNotes }: Props) {
  const { update, updateTags } = useNotesContext()
  const { notes, pinnedIds, loading: notesLoading } = useWorkspaceNotes(workspaceId)
  const activeVaultId = useActiveVaultId()

  // null = not loaded yet (or failed); link-dependent lines wait for it.
  const [links, setLinks] = useState<[string, string][] | null>(null)
  const [staleIds, setStaleIds] = useState<Set<string>>(new Set())
  const [indexed, setIndexed] = useState(0)
  const [aiEnabled, setAiEnabled] = useState(false)
  const [imports, setImports] = useState<RecentMedia[]>([])
  const [importsFailed, setImportsFailed] = useState(false)
  const [openNote, setOpenNote] = useState<Note | null>(null)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  /** Right-click, or ContextMenu / Shift+F10 on the row itself, opens the note menu. */
  const cardMenu = (note: Note) => {
    const build = () =>
      noteMenuItems(note, { open: true, extra: [{ label: 'Open in Working Notes', onClick: () => openInWorking(note) }] })
    return {
      onContextMenu: (e: MouseEvent) => {
        e.preventDefault()
        setMenu({ x: e.clientX, y: e.clientY, items: build() })
      },
      onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
        if (e.target !== e.currentTarget || !(e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) return
        e.preventDefault()
        const r = e.currentTarget.getBoundingClientRect()
        setMenu({ x: r.left, y: r.bottom, items: build() })
      },
    }
  }

  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const retry = useCallback(() => { setFailed(false); setReloadKey((k) => k + 1) }, [])

  useEffect(() => {
    let active = true
    const refresh = () => {
      Promise.all([
        getAllLinks(),
        getIndexStats(activeVaultId).catch(() => ({ chunkCount: 0, indexedNoteCount: 0 })),
        getIndexTimes().catch(() => []),
        loadAiConfig().then((c) => c.enabled).catch(() => false),
      ])
        .then(([l, stats, times, ai]) => {
          if (!active) return
          setAiEnabled(ai)
          setLinks(l)
          setIndexed(stats.indexedNoteCount)
          setStaleIds(new Set(staleNotes(notes, times).map((n) => n.id)))
          setFailed(false)
          setLoaded(true)
        })
        .catch((err) => {
          if (!active) return
          wsLog.warn('overview load failed', err)
          setFailed(true)
          setLoaded(true)
        })
    }
    // Imports load on their own so a failed links load doesn't hide them.
    const loadImports = () => {
      recentMedia(40, activeVaultId)
        .then((m) => { if (active) { setImports(m); setImportsFailed(false) } })
        .catch((err) => {
          if (!active) return
          wsLog.warn('overview imports load failed', err)
          setImportsFailed(true)
        })
    }
    refresh()
    loadImports()
    const events = ['note:saved', 'note:deleted', 'link:created', 'link:removed', 'workspace:changed']
    events.forEach((e) => eventBus.on(e, refresh))
    events.forEach((e) => eventBus.on(e, loadImports))
    return () => {
      active = false
      events.forEach((e) => eventBus.off(e, refresh))
      events.forEach((e) => eventBus.off(e, loadImports))
    }
    // notes identity drives staleNotes; refresh re-reads the latest
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes, activeVaultId, reloadKey])

  const tidy = useMemo(() => tidyUp(notes, links ?? [], staleIds), [notes, links, staleIds])

  const picks = useMemo(() => {
    const byId = new Map(notes.map((n) => [n.id, n]))
    return pickUp({
      pinned: notes.filter((n) => pinnedIds.has(n.id)),
      inProgress: getLastOpened()
        .map(({ id }) => byId.get(id))
        .filter((n): n is Note => !!n),
      recent: [...notes].sort((a, b) => b.updatedAt - a.updatedAt),
    })
  }, [notes, pinnedIds])

  const recentImports = useMemo(() => {
    const ids = new Set(notes.map((n) => n.id))
    return imports.filter((m) => ids.has(m.noteId)).slice(0, IMPORTS_SHOWN)
  }, [notes, imports])

  const linkCount = useMemo(() => {
    if (!links) return null
    const ids = new Set(notes.map((n) => n.id))
    return links.filter(([f, t]) => ids.has(f) && ids.has(t)).length
  }, [notes, links])

  if (notesLoading && notes.length === 0) {
    return (
      <div className={styles.dashScroll}>
        <p className={panel.status}>Loading…</p>
      </div>
    )
  }

  if (notes.length === 0) {
    return (
      <div className={styles.dashScroll}>
        <div className={panel.emptyState}>
          <p>Notes you add to this workspace show up here with their links and recent activity.</p>
          <button className={styles.primaryBtn} onClick={onGotoNotes}>Add notes</button>
        </div>
      </div>
    )
  }

  const open = (n: Note) => {
    eventBus.emit('note:opened', n)
    setOpenNote(n)
  }

  const count = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`
  const has = (tag: string) => notes.filter((n) => n.tags.includes(tag)).length
  const pdfs = has('has:pdf')
  const audio = has('has:audio')
  const images = has('has:image')
  const metaLine = [
    count(notes.length, 'note'),
    linkCount !== null && count(linkCount, 'link'),
    pdfs > 0 && count(pdfs, 'PDF'),
    audio > 0 && `${audio} audio`,
    images > 0 && count(images, 'image'),
  ].filter(Boolean).join(' · ')

  const reasonText = (r: string, n: Note) =>
    r === 'pinned' ? 'Pinned' : r === 'in-progress' ? 'In progress' : `Edited ${relativeTime(n.updatedAt)}`

  const title = (n: Note) => noteDisplayTitle(n)

  type Line = { id: string; icon: typeof Tag; label: string; items: { key: string; label: string; hint: string; note: Note }[] }
  const lines: Line[] = []
  if (links) {
    lines.push({
      id: 'orphans', icon: Sprout, label: 'Orphans',
      items: tidy.orphans.map((n) => ({ key: n.id, label: title(n), hint: 'No links within this workspace', note: n })),
    })
  }
  lines.push({
    id: 'untagged', icon: Tag, label: 'Untagged',
    items: tidy.untagged.map((n) => ({ key: n.id, label: title(n), hint: 'Add tags to make it findable', note: n })),
  })
  if (indexed > 0) {
    lines.push({
      id: 'index', icon: BrainCircuit, label: 'Not yet searchable by AI',
      items: tidy.needsIndexing.map((n) => ({ key: n.id, label: title(n), hint: 'Changed since AI last read it', note: n })),
    })
  }
  if (links) {
    lines.push({
      id: 'suggested', icon: Link2, label: 'Suggested links',
      items: tidy.suggested.map(({ a, b, tag }) => ({
        key: `${a.id}|${b.id}`, label: `${title(a)} ↔ ${title(b)}`, hint: `Both tagged ${tag} but not linked`, note: a,
      })),
    })
  }
  const visible = lines.filter((l) => l.items.length > 0)

  return (
    <div className={styles.dashScroll}>
      <p className={panel.meta}>{metaLine}</p>
      {!loaded && <p className={panel.status}>Loading…</p>}

      <section aria-labelledby="ov-pick">
        <h2 id="ov-pick" className={panel.heading}>Pick up</h2>
        <div className={panel.rows}>
          {picks.map(({ note, reason }) => (
            <button key={note.id} className={panel.row} onClick={() => open(note)} {...cardMenu(note)}>
              <span className={panel.rowTitle}>{title(note)}</span>
              <span className={panel.rowReason}>{reasonText(reason, note)}</span>
            </button>
          ))}
        </div>
        {notes.length > picks.length && (
          <button className={panel.retry} onClick={onGotoNotes}>Show all in Notes</button>
        )}
      </section>

      {(recentImports.length > 0 || importsFailed) && (
        <section aria-labelledby="ov-imports">
          <h2 id="ov-imports" className={panel.heading}>Recent imports</h2>
          {importsFailed && (
            <p className={panel.status}>
              Couldn’t load recent imports. <button className={panel.retry} onClick={retry}>Retry</button>
            </p>
          )}
          <div className={panel.rows}>
            {recentImports.map((m) => {
              const Icon = TYPE_ICON[m.mediaType] ?? FileText
              const note = notes.find((n) => n.id === m.noteId)
              return (
                <button key={`${m.noteId}:${m.filename}`} className={panel.row} onClick={() => note && open(note)} {...(note ? cardMenu(note) : {})}>
                  <span className={panel.rowTitle}>
                    <Icon size={14} aria-hidden className={panel.mediaIcon} />
                    {m.noteTitle || 'Untitled'}
                  </span>
                  <span className={panel.rowReason}>{m.mediaType} · {relativeTime(m.createdAt)}</span>
                </button>
              )
            })}
          </div>
        </section>
      )}

      <section aria-labelledby="ov-tidy">
        <h2 id="ov-tidy" className={panel.heading}>Tidy up</h2>
        {failed && (
          <p className={panel.status}>
            Couldn’t load links. <button className={panel.retry} onClick={retry}>Retry</button>
          </p>
        )}
        {loaded && !failed && visible.length === 0 && (
          <p className={panel.quiet}>Nothing to tidy — this workspace is in good shape.</p>
        )}
        {visible.map((l) => {
          const isOpen = expanded === l.id
          const Icon = l.icon
          return (
            <div key={l.id}>
              <button
                className={panel.tidyLine}
                aria-expanded={isOpen}
                onClick={() => setExpanded(isOpen ? null : l.id)}
              >
                <ChevronRight size={14} aria-hidden className={`${panel.chevron} ${isOpen ? panel.chevronOpen : ''}`} />
                <Icon size={14} aria-hidden className={panel.titleIcon} />
                <span className={panel.tidyLabel}>{l.label}</span>
                <span className={panel.tidyCount}>{l.items.length}</span>
              </button>
              {isOpen && (
                <div className={panel.rows}>
                  {l.items.slice(0, SHOWN).map((it) => (
                    <button key={it.key} className={panel.row} onClick={() => open(it.note)} {...cardMenu(it.note)}>
                      <span className={panel.rowTitle}>{it.label}</span>
                      <span className={panel.rowReason}>{it.hint}</span>
                    </button>
                  ))}
                  {l.items.length > SHOWN && (
                    <p className={panel.quiet}>and {l.items.length - SHOWN} more</p>
                  )}
                </div>
              )}
            </div>
          )
        })}
        {loaded && !failed && aiEnabled && indexed === 0 && (
          <p className={panel.quiet}>AI search isn’t set up — enable it in Settings → AI setup.</p>
        )}
      </section>

      {openNote && (
        <NoteModal
          note={openNote}
          isOpen={!!openNote}
          onClose={() => setOpenNote(null)}
          onUpdate={update}
          onUpdateTags={updateTags}
        />
      )}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={closeMenu} />}
    </div>
  )
}
