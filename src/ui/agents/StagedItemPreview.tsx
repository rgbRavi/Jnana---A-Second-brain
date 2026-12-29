// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Read-only peek at a staged item (agent / skill / quiz draft ...), rendered from its output's PreviewSpec.

import { glassFloat } from '../../lib/glass/glass'
import { useEscapeKey } from '../../hooks/useEscapeKey'
import type { PreviewSpec } from '../../core/ai/agent/outputRegistry'
import { MarkdownLite } from '../editor/MarkdownLite'
import styles from './StagedItemPreview.module.css'

interface Props {
  title: string
  spec: PreviewSpec
  approveDisabledReason?: string
  onDiscard: () => void
  onApproveFolder: () => void
  onClose: () => void
}

export function StagedItemPreview({ title, spec, approveDisabledReason, onDiscard, onApproveFolder, onClose }: Props) {
  useEscapeKey(onClose)
  return (
    <div data-fx-overlay className={styles.overlay} role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={glassFloat} className={styles.modal} role="dialog" aria-modal="true" aria-label={title}>
        <h2 className={styles.title}>{title}</h2>
        <div className={styles.body}>
          {spec.type === 'markdown' && <MarkdownLite content={spec.text} inert />}
          {spec.type === 'fields' && spec.rows.map((r, i) => (
            <div key={i} className={styles.field}>
              <div className={styles.label}>{r.label}</div>
              <div className={styles.value}>{r.value || '—'}</div>
            </div>
          ))}
        </div>
        <div className={styles.footer}>
          <button type="button" className={styles.btn} onClick={onDiscard}>Discard</button>
          <button type="button" className={styles.btn} disabled={!!approveDisabledReason} title={approveDisabledReason} onClick={onApproveFolder}>Approve folder</button>
        </div>
      </div>
    </div>
  )
}
