// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { glassFloat, useGlass } from '../../../lib/glass/glass'
import { useEffect, useRef, useState } from 'react'
import {
  ChevronDown,
  Download,
  Eraser,
  Hand,
  ImageUp,
  Maximize,
  MoreHorizontal,
  Minus,
  MousePointer2,
  Pen,
  Pencil,
  Plus,
  Redo2,
  RotateCcw,
  Undo2,
} from 'lucide-react'
import type { EraserMode } from './useCanvasPrefs'
import type { CanvasBackground } from '../../../core/canvas'
import { CANVAS_PALETTE } from './palette'
import { formatChord } from '../../../lib/pluginHotkeys'
import { useEscapeKey } from '../../../hooks/useEscapeKey'
import { SettingSlider, SettingToggle } from '../../../ui/settings/SettingControls'
import styles from './canvas.module.css'

export type CanvasMode = 'select' | 'pan' | 'draw'
export type DrawTool = 'pen' | 'eraser'

interface Props {
  mode: CanvasMode
  onSetMode: (m: CanvasMode) => void
  drawTool: DrawTool
  onSetDrawTool: (t: DrawTool) => void
  color: string
  onColor: (c: string) => void
  penSize: number
  onPenSize: (s: number) => void
  eraserMode: EraserMode
  onEraserMode: (m: EraserMode) => void
  eraserSize: number
  onEraserSize: (s: number) => void
  interactWhileDrawing: boolean
  onInteractWhileDrawing: (v: boolean) => void
  snapEnabled: boolean
  onToggleSnap: (v: boolean) => void
  showWikilinkEdges: boolean
  onToggleWikilinkEdges: (v: boolean) => void
  onExport: () => void
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  onAddText: () => void
  onAddNote: () => void
  onAddMedia: () => void
  onAddWeb: () => void
  scale: number
  onZoom: (dir: 1 | -1) => void
  onFit: () => void
  background?: CanvasBackground
  onSetBackgroundColor: (color: string) => void
  onUploadBackgroundImage: () => void
  onResetBackground: () => void
}

type PopoverKey = 'color' | 'size' | 'eraser' | 'add' | 'more'

export function CanvasToolbar({
  mode, onSetMode, drawTool, onSetDrawTool, color, onColor, penSize, onPenSize,
  eraserMode, onEraserMode, eraserSize, onEraserSize, interactWhileDrawing, onInteractWhileDrawing,
  snapEnabled, onToggleSnap, showWikilinkEdges, onToggleWikilinkEdges, onExport,
  canUndo, canRedo, onUndo, onRedo,
  onAddText, onAddNote, onAddMedia, onAddWeb, scale, onZoom, onFit,
  background, onSetBackgroundColor, onUploadBackgroundImage, onResetBackground,
}: Props) {
  const [openPopover, setOpenPopover] = useState<PopoverKey | null>(null)

  // Close any open popover on outside press (Esc handled by useEscapeKey below).
  useEffect(() => {
    if (!openPopover) return
    const onDown = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest('[data-popover]')) setOpenPopover(null)
    }
    window.addEventListener('pointerdown', onDown, true)
    return () => window.removeEventListener('pointerdown', onDown, true)
  }, [openPopover])
  useEscapeKey(() => setOpenPopover(null))

  // Add menu: arrows move focus between items, Enter/Space activates (native button); focus lands on item 1 on open.
  const addMenuRef = useRef<HTMLDivElement>(null)
  useGlass(addMenuRef, 'float', openPopover === 'add')
  useEffect(() => {
    if (openPopover === 'add') addMenuRef.current?.querySelector<HTMLElement>('[role=menuitem]')?.focus()
  }, [openPopover])
  const onAddMenuKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const items = Array.from(addMenuRef.current?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? [])
    const i = items.indexOf(document.activeElement as HTMLElement)
    items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus()
  }
  const addItem = (fn: () => void) => () => { setOpenPopover(null); fn() }

  const togglePopover = (key: PopoverKey) => setOpenPopover((cur) => (cur === key ? null : key))

  return (
    <div ref={glassFloat} data-fx-host className={styles.toolbar}>
      <button className={styles.toolBtn} onClick={onUndo} disabled={!canUndo} title={`Undo (${formatChord('mod+z')})`} aria-label="Undo"><Undo2 size={16} /></button>
      <button className={styles.toolBtn} onClick={onRedo} disabled={!canRedo} title={`Redo (${formatChord('mod+shift+z')})`} aria-label="Redo"><Redo2 size={16} /></button>

      <span className={styles.toolSep} />

      <div className={styles.toolGroup} role="group" aria-label="Tools">
      <button
        className={`${styles.toolBtn} ${mode === 'select' ? styles.toolBtnOn : ''}`}
        onClick={() => onSetMode('select')}
        title="Select / move (V)"
        aria-pressed={mode === 'select'}
      >
        <MousePointer2 size={15} /> Select
      </button>
      <button
        className={`${styles.toolBtn} ${mode === 'pan' ? styles.toolBtnOn : ''}`}
        onClick={() => onSetMode('pan')}
        title="Pan (H)"
        aria-pressed={mode === 'pan'}
      >
        <Hand size={15} /> Pan
      </button>
      <button
        className={`${styles.toolBtn} ${mode === 'draw' ? styles.toolBtnOn : ''}`}
        onClick={() => onSetMode('draw')}
        title="Draw (D)"
        aria-pressed={mode === 'draw'}
      >
        <Pencil size={15} /> Draw
      </button>
      </div>

      {mode === 'draw' && (
        <>
          <button
            className={`${styles.toolBtn} ${drawTool === 'pen' ? styles.toolBtnOn : ''}`}
            onClick={() => onSetDrawTool('pen')}
            title="Pen"
            aria-label="Pen"
            aria-pressed={drawTool === 'pen'}
          >
            <Pen size={15} />
          </button>
          <button
            className={`${styles.toolBtn} ${drawTool === 'eraser' ? styles.toolBtnOn : ''}`}
            onClick={() => onSetDrawTool('eraser')}
            title="Eraser"
            aria-label="Eraser"
            aria-pressed={drawTool === 'eraser'}
          >
            <Eraser size={15} />
          </button>

          {drawTool === 'pen' && (
            <>
              <div className={styles.popoverWrap} data-popover>
                <button className={styles.toolBtn} onClick={() => togglePopover('color')} title="Stroke color" aria-label="Stroke color" aria-haspopup="true" aria-expanded={openPopover === 'color'}>
                  <span className={styles.colorSwatchBtn} style={{ background: color }} />
                </button>
                {openPopover === 'color' && (
                  <div ref={glassFloat} className={styles.popover} data-popover>
                    <div className={styles.swatchGrid}>
                      {CANVAS_PALETTE.map((c) => (
                        <button
                          key={c.value}
                          type="button"
                          className={`${styles.swatch} ${color === c.value ? styles.swatchOn : ''}`}
                          style={{ background: c.value }}
                          title={c.label}
                          aria-label={c.label}
                          aria-pressed={color === c.value}
                          onClick={() => onColor(c.value)}
                        />
                      ))}
                      <label className={`${styles.swatch} ${styles.swatchCustom}`} title="Custom color">
                        <input type="color" aria-label="Custom stroke color" value={color} onChange={(e) => onColor(e.target.value)} />
                      </label>
                    </div>
                  </div>
                )}
              </div>

              <div className={styles.popoverWrap} data-popover>
                <button className={styles.toolBtn} onClick={() => togglePopover('size')} title="Pen size" aria-label={`Pen size ${penSize}px`} aria-haspopup="true" aria-expanded={openPopover === 'size'}>
                  {penSize}px <ChevronDown size={13} />
                </button>
                {openPopover === 'size' && (
                  <div ref={glassFloat} className={styles.popover} data-popover>
                    <div className={styles.popoverRow}>
                      <SettingSlider value={penSize} min={2} max={200} onChange={onPenSize} ariaLabel="Pen size" formatValue={(v) => `${v}px`} />
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {drawTool === 'eraser' && (
            <div className={styles.popoverWrap} data-popover>
              <button className={styles.toolBtn} onClick={() => togglePopover('eraser')} title="Eraser options" aria-label="Eraser options" aria-haspopup="true" aria-expanded={openPopover === 'eraser'}>
                {eraserMode === 'touch' ? 'Touch' : 'Stroke'} · {eraserSize}px <ChevronDown size={13} />
              </button>
              {openPopover === 'eraser' && (
                <div ref={glassFloat} className={styles.popover} data-popover>
                  <label className={styles.popoverRow}>
                    <input
                      type="radio"
                      name="canvas-eraser-mode"
                      checked={eraserMode === 'touch'}
                      onChange={() => onEraserMode('touch')}
                    />
                    Touch — erases only what it passes over
                  </label>
                  <label className={styles.popoverRow}>
                    <input
                      type="radio"
                      name="canvas-eraser-mode"
                      checked={eraserMode === 'stroke'}
                      onChange={() => onEraserMode('stroke')}
                    />
                    Stroke — removes the whole stroke
                  </label>
                  <div className={styles.popoverSep} />
                  <div className={styles.popoverRow}>
                    <SettingSlider value={eraserSize} min={8} max={300} onChange={onEraserSize} ariaLabel="Eraser size" formatValue={(v) => `${v}px`} />
                  </div>
                </div>
              )}
            </div>
          )}
        </>
      )}

      <span className={styles.toolSep} />

      <div className={styles.popoverWrap} data-popover>
        <button
          className={styles.toolBtn}
          onClick={() => togglePopover('add')}
          title="Add to canvas"
          aria-label="Add to canvas"
          aria-haspopup="menu"
          aria-expanded={openPopover === 'add'}
        >
          <Plus size={15} /> Add <ChevronDown size={13} />
        </button>
        {openPopover === 'add' && (
          <div className={styles.popover} data-popover role="menu" aria-label="Add to canvas" ref={addMenuRef} onKeyDown={onAddMenuKey}>
            <button role="menuitem" className={styles.popoverBtn} onClick={addItem(onAddText)}>Text card</button>
            <button role="menuitem" className={styles.popoverBtn} onClick={addItem(onAddNote)}>Note card</button>
            <button role="menuitem" className={styles.popoverBtn} onClick={addItem(onAddMedia)}>Image / media</button>
            <button role="menuitem" className={styles.popoverBtn} onClick={addItem(onAddWeb)}>Web page</button>
          </div>
        )}
      </div>

      <span className={styles.toolSep} />

      <button className={styles.toolBtn} onClick={() => onZoom(-1)} title="Zoom out" aria-label="Zoom out"><Minus size={16} /></button>
      <span className={styles.zoomLabel}>{Math.round(scale * 100)}%</span>
      <button className={styles.toolBtn} onClick={() => onZoom(1)} title="Zoom in" aria-label="Zoom in"><Plus size={16} /></button>
      <button className={styles.toolBtn} onClick={onFit} title="Fit to content" aria-label="Fit to content"><Maximize size={15} /> Fit</button>

      <span className={styles.toolSep} />

      <div className={styles.popoverWrap} data-popover>
        <button className={styles.toolBtn} onClick={() => togglePopover('more')} title="More options" aria-label="More options" aria-haspopup="true" aria-expanded={openPopover === 'more'}><MoreHorizontal size={16} /></button>
        {openPopover === 'more' && (
          <div ref={glassFloat} className={styles.popover} data-popover>
            <button className={styles.popoverBtn} onClick={() => { setOpenPopover(null); onExport() }}><Download size={15} /> Export as PNG</button>
            <div className={styles.popoverSep} />
            <SettingToggle checked={interactWhileDrawing} onChange={onInteractWhileDrawing} label="Move & resize while drawing" />
            <SettingToggle checked={snapEnabled} onChange={onToggleSnap} label="Snap & align while dragging" />
            <SettingToggle checked={showWikilinkEdges} onChange={onToggleWikilinkEdges} label="Show wikilink connections" />

            <div className={styles.popoverSep} />
            <div className={styles.popoverLabel}>Background</div>
            <div className={styles.swatchGrid}>
              {CANVAS_PALETTE.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  className={`${styles.swatch} ${background?.type === 'color' && background.value === c.value ? styles.swatchOn : ''}`}
                  style={{ background: c.value }}
                  title={c.label}
                  aria-label={`Background ${c.label}`}
                  aria-pressed={background?.type === 'color' && background.value === c.value}
                  onClick={() => onSetBackgroundColor(c.value)}
                />
              ))}
              <label className={`${styles.swatch} ${styles.swatchCustom}`} title="Custom color">
                <input
                  type="color"
                  aria-label="Custom background color"
                  value={background?.type === 'color' ? background.value : '#1e1e2a'}
                  onChange={(e) => onSetBackgroundColor(e.target.value)}
                />
              </label>
            </div>
            <button className={styles.popoverBtn} onClick={onUploadBackgroundImage}><ImageUp size={15} /> Upload image…</button>
            <button className={styles.popoverBtn} onClick={onResetBackground} disabled={!background}>
              <RotateCcw size={15} /> Revert to original background
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
