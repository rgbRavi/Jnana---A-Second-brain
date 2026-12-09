// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { useRef, useState, type ReactNode } from 'react'
import type { SplitNode, PaneNode } from './layout'
import { MIN_PANE_FRACTION, minPaneFraction, resizePair } from './layout'
import { equalizeWorkingSplit, setWorkingSplitSizes } from './useWorkingLayout'
import Styles from './WorkingNotes.module.css'

/**
 * Lays out a split node's children with flex `sizes` and a draggable divider
 * between each. Hand-rolled pointer events (not react-resizable — React 19
 * breaks its findDOMNode wiring), same gesture pattern as DashboardGrid / the
 * Canvas board. Sizes update locally during the drag and commit to the layout
 * store on release. Double-click a divider to equalize the siblings.
 */
export function SplitContainer({
  split,
  renderNode,
}: {
  split: SplitNode
  renderNode: (node: PaneNode) => ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [dragSizes, setDragSizes] = useState<number[] | null>(null)
  const sizes = dragSizes ?? split.sizes
  const horizontal = split.dir === 'row'

  // Container length along the split axis, in px (0 before layout / in jsdom).
  const measure = () => {
    const rect = ref.current?.getBoundingClientRect()
    if (!rect) return 0
    return horizontal ? rect.width : rect.height
  }

  const onDividerDown = (index: number) => (e: React.PointerEvent) => {
    e.preventDefault()
    ;(e.target as HTMLElement).setPointerCapture(e.pointerId)
    const total = measure()
    if (!total) return
    const min = minPaneFraction(total, split.children.length)
    const start = horizontal ? e.clientX : e.clientY
    const base = split.sizes.slice()

    const onMove = (ev: PointerEvent) => {
      const pos = horizontal ? ev.clientX : ev.clientY
      const delta = (pos - start) / total
      setDragSizes(resizePair(base, index, base[index] + delta, min))
    }
    const onUp = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      ;(e.target as HTMLElement).releasePointerCapture?.(ev.pointerId)
      setDragSizes((cur) => {
        if (cur) setWorkingSplitSizes(split.id, cur)
        return null
      })
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  // Keyboard resize: same clamp + commit as the pointer drag's release.
  const onDividerKey = (index: number) => (e: React.KeyboardEvent) => {
    const base = split.sizes
    const pair = base[index] + base[index + 1]
    const min = minPaneFraction(measure(), split.children.length)
    const step = e.shiftKey ? 0.01 : 0.05
    const dec = horizontal ? 'ArrowLeft' : 'ArrowUp'
    const inc = horizontal ? 'ArrowRight' : 'ArrowDown'
    let first: number
    if (e.key === dec) first = base[index] - step * pair
    else if (e.key === inc) first = base[index] + step * pair
    else if (e.key === 'Home') first = min
    else if (e.key === 'End') first = pair - min
    else return
    e.preventDefault()
    setWorkingSplitSizes(split.id, resizePair(base, index, first, min))
  }

  return (
    <div
      ref={ref}
      className={horizontal ? Styles.splitRow : Styles.splitCol}
    >
      {split.children.map((child, i) => (
        <div className={Styles.splitChild} style={{ flexGrow: sizes[i] ?? 1, flexBasis: 0 }} key={child.id}>
          {renderNode(child)}
          {i < split.children.length - 1 && (
            <div
              className={horizontal ? Styles.dividerV : Styles.dividerH}
              onPointerDown={onDividerDown(i)}
              onDoubleClick={() => equalizeWorkingSplit(split.id)}
              title="Double-click to equalize"
              role="separator"
              tabIndex={0}
              aria-label="Resize panes"
              aria-orientation={horizontal ? 'vertical' : 'horizontal'}
              aria-valuenow={Math.round(((sizes[i] ?? 1) / ((sizes[i] ?? 1) + (sizes[i + 1] ?? 1))) * 100)}
              aria-valuemin={Math.round((MIN_PANE_FRACTION / ((sizes[i] ?? 1) + (sizes[i + 1] ?? 1))) * 100)}
              aria-valuemax={Math.round((1 - MIN_PANE_FRACTION / ((sizes[i] ?? 1) + (sizes[i + 1] ?? 1))) * 100)}
              onKeyDown={onDividerKey(i)}
            />
          )}
        </div>
      ))}
    </div>
  )
}
