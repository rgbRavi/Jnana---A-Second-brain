// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// A saved view of template answers on Home.

import { useSyncExternalStore } from 'react'
import { useNavigate } from 'react-router-dom'
import { answerColumns, answerRows, cellText } from '../../../../core/templates/answerRows'
import { getAnswerViews, subscribeAnswerViews } from '../../../../core/templates/answerViews'
import { useNoteFieldRows } from '../../../../hooks/useNoteFieldRows'
import { useNoteTemplates } from '../../../../hooks/useNoteTemplates'
import { noteDisplayTitle } from '../../../../lib/noteTypes'
import { ContextMenu } from '../../../../ui/ContextMenu'
import { showAnswerView } from '../../../notes/useAnswerTable'
import styles from '../Dashboard.module.css'
import { useNoteCardMenu, type SectionProps } from '../sections'
import { SkeletonRows } from './Skeleton'

const MAX_ROWS = 8

export function ViewCard({ viewId, data, actions }: SectionProps & { viewId: string }) {
  const view = useSyncExternalStore(subscribeAnswerViews, getAnswerViews).find((v) => v.id === viewId)
  const template = useNoteTemplates().find((t) => t.id === view?.templateId)
  const saved = useNoteFieldRows()
  const navigate = useNavigate()
  const card = useNoteCardMenu()
  if (!view || !template) return null
  if (data.loading || saved.loading) return <SkeletonRows rows={3} />
  if (saved.failed && !saved.rows.length) return <p className={styles.empty}>Couldn't read the saved answers.</p>

  const rows = answerRows(saved.rows, data.notes, view, template).slice(0, MAX_ROWS)
  const sorted = answerColumns(template, view.rowsOf).find((c) => c.key === view.sort.key && c.type !== 'title')
  const titleOf = (id: string) => {
    const note = data.notes.find((n) => n.id === id)
    return note && noteDisplayTitle(note)
  }
  const open = () => {
    showAnswerView(view.id)
    navigate('/notes')
  }
  return (
    <>
      {rows.length === 0 && <p className={styles.empty}>Nothing here yet.</p>}
      <div className={styles.viewList}>
        {rows.map((row) => (
          <button key={row.id} type="button" className={styles.viewRow} onClick={() => actions.openNote(row.note)} {...card.bind(row.note)}>
            <span className={styles.viewTitle}>{noteDisplayTitle(row.note)}</span>
            {sorted && <span className={styles.viewValue}>{cellText(row, sorted, titleOf)}</span>}
          </button>
        ))}
      </div>
      <button type="button" className={styles.showAll} onClick={open}>Open table</button>
      {card.menu && <ContextMenu x={card.menu.x} y={card.menu.y} items={card.menu.items} onClose={card.close} />}
    </>
  )
}
