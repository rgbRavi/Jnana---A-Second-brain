// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { glassRow } from '../../../../lib/glass/glass'
import type { ReactNode } from 'react'
import styles from '../Dashboard.module.css'

interface Props {
  icon: ReactNode
  label: string
  title?: string
  onClick: () => void
}

export function QuickActionButton({ icon, label, title, onClick }: Props) {
  return (
    <button ref={glassRow} type="button" className={styles.quickAction} title={title} onClick={onClick}>
      <span className={styles.quickIcon} aria-hidden="true">
        {icon}
      </span>
      <span className={styles.quickLabel}>{label}</span>
    </button>
  )
}
