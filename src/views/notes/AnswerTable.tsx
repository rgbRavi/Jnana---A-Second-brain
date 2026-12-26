// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// The gallery's "Table" view: the answers of one template's notes, with its bar
// (template, filters, saved views).

import { useState, useSyncExternalStore } from 'react'
import { ArrowDown, ArrowUp, X } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { cellText, MAX_FILTERS, type AnswerColumn, type AnswerRow, type ViewFilter } from '../../core/templates/answerRows'
import { deleteAnswerView, getAnswerViews, saveAnswerView, subscribeAnswerViews, type AnswerView } from '../../core/templates/answerViews'
import { useAiEnabled } from '../../hooks/useAiEnabled'
import { useNoteTemplates } from '../../hooks/useNoteTemplates'
import { showConfirmDialog, showPromptDialog } from '../../lib/dialog'
import { noteDisplayTitle } from '../../lib/noteTypes'
import { toast } from '../../lib/toast'
import type { Note } from '../../types'
import { armQuiz } from '../../ui/ai/armQuiz'
import { ContextMenu, type MenuItem } from '../../ui/ContextMenu'
import { noteMenuItems } from '../../ui/noteMenuItems'
import { SettingSelect, SettingToggle } from '../../ui/settings/SettingControls'
import { openTemplates } from '../../ui/templates/templateUiStore'
import type { AnswerTableState } from './useAnswerTable'
import NoteStyles from './Notes.module.css'
import styles from './AnswerTable.module.css'

interface Props {
  table: AnswerTableState
  /** The rows to draw: the table's, paged. */
  rows: AnswerRow[]
  /** The vault's notes, unfiltered. */
  vaultNotes: Note[]
  /** For the current title of a linked note. */
  allNotes: Note[]
  selected: Set<string>
  favSet: Set<string>
  bulk: { size: () => number; addToWorkspace: () => void; exportSelected: () => void; deleteSelected: () => void }
  onOpen: (note: Note) => void
  onSelect: (id: string, mode: 'toggle' | 'range') => void
  onRemove: (id: string) => void
  onToggleFavourite: (id: string) => void
  onAddToWorkspace: (id: string) => void
  /** Clears the gallery's search and filters too. */
  onClearFilters: () => void
}

/** A failed write says why, and nothing on screen changes. */
function attempt(work: () => void, failed: string): boolean {
  try {
    work()
    return true
  } catch (e) {
    toast.error(`${failed} ${e instanceof Error ? e.message : String(e)}`)
    return false
  }
}

function FilterControl({ column, options, filter, onChange }: {
  column: AnswerColumn
  options: string[] | undefined
  filter: ViewFilter
  onChange: (patch: Partial<ViewFilter>) => void
}) {
  const { label, type } = column
  if (type === 'choice') {
    return (
      <div className={styles.select}>
        <SettingSelect
          ariaLabel={label}
          value={filter.text ?? ''}
          onChange={(text) => onChange({ text })}
          options={[{ value: '', label: 'Any' }, ...(options ?? []).map((o) => ({ value: o, label: o }))]}
        />
      </div>
    )
  }
  const box = (name: 'text' | 'from' | 'to', aria: string, kind: string) => (
    <input
      className={styles.input}
      type={kind}
      aria-label={aria}
      placeholder={name === 'text' ? 'contains' : name}
      value={filter[name] ?? ''}
      onChange={(e) => onChange({ [name]: e.target.value })}
    />
  )
  if (type === 'number' || type === 'date') return <>{box('from', `${label} from`, type)}{box('to', `${label} to`, type)}</>
  return box('text', `${label} contains`, 'text')
}

export function AnswerTable({ table, rows, vaultNotes, allNotes, selected, favSet, bulk, onOpen, onSelect, onRemove, onToggleFavourite, onAddToWorkspace, onClearFilters }: Props) {
  const templates = useNoteTemplates()
  const aiOn = useAiEnabled()
  const navigate = useNavigate()
  const views = useSyncExternalStore(subscribeAnswerViews, getAnswerViews)
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const { template, spec, columns, setSpec } = table
  if (!template) return null

  const view = views.find((v) => v.id === table.viewId)
  const offered = views.filter((v) => templates.some((t) => t.id === v.templateId))
  const filters = spec.filters.flatMap((filter) => {
    const column = columns.find((c) => c.key === filter.key)
    return column ? [{ filter, column }] : []
  })
  const addable = columns.filter((c) => !c.key.startsWith('@') && c.type !== 'table' && !spec.filters.some((f) => f.key === c.key))
  const tables = template.fields.filter((f) => f.type === 'table')
  const patchFilter = (key: string, patch: Partial<ViewFilter>) =>
    setSpec({ filters: spec.filters.map((f) => (f.key === key ? { ...f, ...patch } : f)) })

  const store = (v: Omit<AnswerView, 'id'> & { id?: string }) => {
    let id = ''
    if (attempt(() => { id = saveAnswerView(v).id }, "Couldn't save the view.")) table.openView(id)
  }
  const saveNew = async () => {
    const name = await showPromptDialog({ title: 'Save view', placeholder: 'Name', confirmLabel: 'Save' })
    if (name !== null) store({ ...spec, name, onHome: false })
  }
  // Renaming keeps what the view holds; only "Update" takes what is on screen.
  const rename = async (v: AnswerView) => {
    const name = await showPromptDialog({ title: 'Rename view', defaultValue: v.name, confirmLabel: 'Rename' })
    if (name !== null) attempt(() => saveAnswerView({ ...v, name }), "Couldn't rename the view.")
  }
  const remove = async (v: AnswerView) => {
    const ok = await showConfirmDialog({ title: `Delete the view “${v.name}”?`, message: 'Your notes are not touched.', confirmLabel: 'Delete', danger: true })
    if (ok && attempt(() => deleteAnswerView(v.id), "Couldn't delete the view.")) table.openView(null)
  }

  const titleOf = (id: string) => {
    const note = allNotes.find((n) => n.id === id)
    return note && noteDisplayTitle(note)
  }
  const menuFor = (note: Note): MenuItem[] => {
    const count = bulk.size()
    if (selected.has(note.id) && count > 1) {
      return [
        { label: `Add ${count} to workspace`, onClick: bulk.addToWorkspace },
        { label: `Export ${count} selected`, onClick: bulk.exportSelected },
        { label: `Delete ${count} selected`, danger: true, separator: true, onClick: bulk.deleteSelected },
      ]
    }
    const lead = [
      { label: favSet.has(note.id) ? 'Unfavourite' : 'Favourite', onClick: () => onToggleFavourite(note.id) },
      { label: 'Add to workspace', onClick: () => onAddToWorkspace(note.id) },
    ]
    return noteMenuItems(note, { lead, onDelete: () => onRemove(note.id) })
  }
  const openMenu = (note: Note, x: number, y: number) => setMenu({ x, y, items: menuFor(note) })

  // The selected notes, else every listed one, in table order.
  const quiz = () => {
    const listed = [...new Set(table.rows.map((r) => r.note))]
    const chosen = listed.filter((n) => selected.has(n.id))
    if (armQuiz(chosen.length ? chosen : listed)) navigate('/ai')
  }

  const hasNotes = () => {
    const ids = new Set(vaultNotes.map((n) => n.id))
    return table.savedRows.some((r) => r.templateId === template.id && ids.has(r.noteId))
  }

  const body = () => {
    if (table.failed && !table.savedRows.length) return <div className={NoteStyles.emptyState}><p>Couldn't read the saved answers.</p></div>
    if (table.loading) return <p className={NoteStyles.noteEmpty}>Loading…</p>
    if (!table.rows.length) {
      return hasNotes() ? (
        <div className={NoteStyles.emptyState}>
          <p>No notes match these filters.</p>
          <button type="button" className={NoteStyles.emptyBtn} onClick={() => { setSpec({ filters: [] }); onClearFilters() }}>Clear filters</button>
        </div>
      ) : (
        <div className={NoteStyles.emptyState}>
          <p>{`No notes made from ${template.name} yet.`}</p>
          <button
            type="button"
            className={NoteStyles.emptyBtn}
            onClick={() => openTemplates(template.fields.length ? { view: 'form', template } : { view: 'pick' })}
          >
            New from template
          </button>
        </div>
      )
    }
    return (
      <div className={styles.scroll}>
        <table className={styles.table}>
          <thead>
            <tr>
              {columns.map((c) => {
                const sorted = spec.sort.key === c.key ? spec.sort.order : null
                return (
                  <th key={c.key} scope="col" aria-sort={sorted ? (sorted === 'asc' ? 'ascending' : 'descending') : undefined}>
                    <button type="button" onClick={() => setSpec({ sort: { key: c.key, order: sorted === 'asc' ? 'desc' : 'asc' } })}>
                      {c.label}
                      {sorted && (sorted === 'asc' ? <ArrowUp size={12} aria-hidden /> : <ArrowDown size={12} aria-hidden />)}
                    </button>
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const { note } = row
              const marked = selected.has(note.id)
              return (
                <tr
                  key={row.id}
                  className={marked ? styles.selected : undefined}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    openMenu(note, e.clientX, e.clientY)
                  }}
                >
                  {columns.map((c) => {
                    const shown = cellText(row, c, titleOf)
                    if (c.type !== 'title') {
                      const full = c.type === 'longtext' && shown !== '—' ? String(row.values[c.key]) : shown
                      return <td key={c.key} title={full}>{shown}</td>
                    }
                    return (
                      <td key={c.key}>
                        <button
                          type="button"
                          className={styles.open}
                          title={shown}
                          aria-label={`${shown}${marked ? ', selected' : ''}`}
                          onClick={(e) => {
                            if (e.ctrlKey || e.metaKey) return onSelect(note.id, 'toggle')
                            if (e.shiftKey) {
                              e.preventDefault()
                              return onSelect(note.id, 'range')
                            }
                            onOpen(note)
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
                              e.preventDefault()
                              const r = e.currentTarget.getBoundingClientRect()
                              openMenu(note, r.left, r.bottom)
                            } else if (e.key === ' ') {
                              e.preventDefault()
                              onSelect(note.id, e.shiftKey ? 'range' : 'toggle')
                            }
                          }}
                        >
                          {shown}
                        </button>
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    )
  }

  return (
    <>
      <div className={styles.bar}>
        <div className={styles.select}>
          <SettingSelect
            ariaLabel="Template"
            value={template.id}
            onChange={(templateId) => setSpec({ templateId })}
            options={templates.map((t) => ({ value: t.id, label: `${t.icon} ${t.name}` }))}
          />
        </div>
        {tables.length > 0 && (
          <div className={styles.select}>
            <SettingSelect
              ariaLabel="Rows"
              value={tables.some((f) => f.key === spec.rowsOf) ? spec.rowsOf! : ''}
              onChange={(key) => setSpec({ rowsOf: key || undefined })}
              options={[{ value: '', label: 'One row per note' }, ...tables.map((f) => ({ value: f.key, label: `Every row of ${f.label}` }))]}
            />
          </div>
        )}
        {filters.map(({ filter, column }) => (
          <div key={filter.key} className={styles.filter}>
            <span className={styles.filterLabel}>{column.label}</span>
            <FilterControl
              column={column}
              options={template.fields.find((f) => f.key === column.key)?.options}
              filter={filter}
              onChange={(patch) => patchFilter(filter.key, patch)}
            />
            <button
              type="button"
              className={styles.iconButton}
              title={`Remove ${column.label} filter`}
              aria-label={`Remove ${column.label} filter`}
              onClick={() => setSpec({ filters: spec.filters.filter((f) => f.key !== filter.key) })}
            >
              <X size={14} aria-hidden />
            </button>
          </div>
        ))}
        {filters.length < MAX_FILTERS && addable.length > 0 && (
          <button
            type="button"
            className={styles.button}
            aria-haspopup="menu"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect()
              setMenu({
                x: r.left,
                y: r.bottom + 4,
                // A filter on a removed field is dropped here, so it doesn't count towards the 5.
                items: addable.map((c) => ({ label: c.label, onClick: () => setSpec({ filters: [...filters.map((f) => f.filter), { key: c.key }] }) })),
              })
            }}
          >
            Add filter
          </button>
        )}
        <span className={styles.spacer} />
        {aiOn && table.rows.length > 0 && (
          <button type="button" className={styles.button} onClick={quiz}>Quiz me</button>
        )}
        {offered.length > 0 && (
          <div className={styles.select}>
            <SettingSelect
              ariaLabel="Saved view"
              value={view?.id ?? ''}
              onChange={(id) => table.openView(id || null)}
              options={[{ value: '', label: 'No saved view' }, ...offered.map((v) => ({ value: v.id, label: v.name }))]}
            />
          </div>
        )}
        <button type="button" className={styles.button} onClick={() => void saveNew()}>Save view</button>
        {view && (
          <>
            <div className={styles.filter}>
              <span className={styles.filterLabel}>Show on Home</span>
              <SettingToggle
                ariaLabel="Show on Home"
                checked={view.onHome}
                onChange={(onHome) => attempt(() => saveAnswerView({ ...view, onHome }), "Couldn't change the view.")}
              />
            </div>
            <button type="button" className={styles.button} onClick={() => store({ ...view, ...spec })}>Update</button>
            <button type="button" className={styles.button} onClick={() => void rename(view)}>Rename</button>
            <button type="button" className={styles.button} onClick={() => void remove(view)}>Delete</button>
          </>
        )}
      </div>
      {body()}
      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </>
  )
}
