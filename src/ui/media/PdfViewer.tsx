// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// src/ui/media/PdfViewer.tsx
import { glassFloat } from '../../lib/glass/glass'
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, Eraser, File, GalleryVertical, Highlighter, MapPin, MousePointer2, Pen, Pencil, Redo2, TableOfContents, Type, Undo2, X, ZoomIn, ZoomOut } from 'lucide-react'
import * as pdfjsLib from 'pdfjs-dist'
import { listPdfRefs, usePdfAnnotations } from '../../hooks/usePdfAnnotations'
import { useAnnotations } from '../../hooks/useAnnotations'
import { useAnnotationHistory } from '../../hooks/useAnnotationHistory'
import { useCtrlWheelZoom } from '../../hooks/useCtrlWheelZoom'
import { useEscapeKey } from '../../hooks/useEscapeKey'
import { toast } from '../../lib/toast'
import { strokePath } from '../../core/ink'
import { buildDocRefToken } from '../../core/markdown/pdfRef'
import { getPageLinks, resolveLinkPage, type PdfLink } from '../../core/media/pdfLinks'
import { openWebPage } from '../../core/ai/web'
import { ContextMenu, type MenuItem } from '../ContextMenu'
import styles from './PdfViewer.module.css'
import { bindTextSelection } from './pdfTextSelection'
import { clampScale, readSavedPage, readSavedZoom, savePage, saveZoom, type Scale } from './pdfZoom'

// Use Vite's asset import to bundle the worker correctly for offline use
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { assetUrl } from '../../core/notes'
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl

type Tool = 'select' | 'highlight' | 'pen' | 'eraser' | 'text' | 'ref'
/** `single` = one page with Previous/Next; `scroll` = every page stacked. */
type ViewMode = 'single' | 'scroll'
type MenuState = { x: number; y: number; items: MenuItem[] } | null
type Unit = { width: number; height: number }

const VIEW_MODE_KEY = 'jnana.pdf.viewMode'
const OUTLINE_OPEN_KEY = 'jnana.pdf.outlineOpen'
const REFS_OPEN_KEY = 'jnana.pdf.refsOpen'

/** A remembered on/off panel toggle. */
function useStoredFlag(key: string): [boolean, () => void] {
  const [on, setOn] = useState(() => {
    try { return localStorage.getItem(key) === '1' } catch { return false }
  })
  const toggle = () => {
    setOn(!on)
    try { localStorage.setItem(key, on ? '0' : '1') } catch { /* private mode */ }
  }
  return [on, toggle]
}
/** A PDF bookmark (pdf.js `getOutline`): internal `dest` or external `url`. */
type OutlineNode = { title: string; dest: unknown; url?: string | null; items: OutlineNode[] }
// Canvas backing-store cap (~16 MP, ~64 MB) — past it a page renders below
// device resolution instead of exhausting memory at high zoom.
const MAX_CANVAS_PIXELS = 16_777_216

function readViewMode(): ViewMode {
  try { return localStorage.getItem(VIEW_MODE_KEY) === 'scroll' ? 'scroll' : 'single' } catch { return 'single' }
}

/** Nearest scrolling ancestor — the viewer is hosted in different scrollers
 *  (fullscreen overlay, canvas node), so it doesn't own its scroll. */
function scrollParent(el: Element | null): HTMLElement | null {
  for (let p = el?.parentElement; p; p = p.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(p)
    if (/auto|scroll/.test(overflowX + overflowY)) return p
  }
  return null
}

// Pen defaults mirror the canvas board (useCanvasPrefs).
const PEN_COLORS = ['#7c6af7', '#e5484d', '#f5a623', '#30a46c', '#111111']
const DEFAULT_PEN_COLOR = '#7c6af7'
const DEFAULT_PEN_SIZE = 4
// Text box default size, in PDF points, so it zooms with the page.
const DEFAULT_FONT_PT = 14

// Right-click "Text colour" choices; `value: undefined` reverts to auto-contrast.
const TEXT_COLORS: { label: string; value: string | undefined }[] = [
  { label: 'Auto (contrast)', value: undefined },
  { label: 'White', value: '#ffffff' },
  { label: 'Black', value: '#111111' },
  { label: 'Red', value: '#e5484d' },
  { label: 'Blue', value: '#4c6ef5' },
  { label: 'Green', value: '#30a46c' },
  { label: 'Yellow', value: '#f5a623' },
]

/** Relative luminance (0–1) of a #rrggbb colour. */
function luminance(r: number, g: number, b: number): number {
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255
}

function isLightColor(hex: string): boolean {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex)
  if (!m) return true
  return luminance(parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)) > 0.5
}

interface PdfViewerProps {
  filename: string
  noteId: string
  /** 0-based index of this PDF among the note's `![pdf]` embeds — encoded into
   *  a `[D<index>::…]` reference token so it can be resolved back to this file. */
  pdfIndex?: number
  /** Called once so the parent can jump this viewer to a specific page */
  onRegisterPageSetter?: (setter: (page: number) => void) => void
  /** Called once so the parent can jump to a page AND pulse a normalized
   *  (0-1) point on it — used by the `pdf:open` jump-back host. */
  onRegisterReveal?: (fn: (page: number, x: number, y: number) => void) => void
  /** Called with a `[D<index>::p<page>@x,y]` token when the user chooses
   *  "Append to note" from a reference pin's popover. */
  onAppendRef?: (token: string) => void
  /** Render-only: hide the markup tools + overlay interactions (e.g. on the
   *  canvas, where there is no note to scope annotations to). Also disables
   *  Ctrl+wheel zoom — the canvas board owns the wheel there. */
  readOnly?: boolean
  /** Fullscreen hosts: shows a × in the (sticky) toolbar and closes on Esc. */
  onClose?: () => void
}

export function PdfViewer({ filename, noteId, pdfIndex = 0, onRegisterPageSetter, onRegisterReveal, onAppendRef, readOnly = false, onClose }: PdfViewerProps) {
  const [pdf, setPdf] = useState<pdfjsLib.PDFDocumentProxy | null>(null)
  // Page 1's unscaled size: the placeholder size of not-yet-loaded pages and
  // the base for turning 'fit-width' into a number when zooming from it.
  const [baseUnit, setBaseUnit] = useState<Unit | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [pageNumber, setPageNumber] = useState(1)
  const [numPages, setNumPages] = useState(0)
  // Canvas nodes (readOnly) keep their own zoom — they're far smaller.
  const [scale, setScale] = useState<Scale>(() => (readOnly ? 'fit-width' : readSavedZoom(filename)))
  const [mode, setModeState] = useState<ViewMode>(readViewMode)
  const [containerWidth, setContainerWidth] = useState(0)
  // Scroll mode: pages within a screen of the viewport get a canvas; the rest
  // are sized placeholders, so a 300-page PDF doesn't hold 300 bitmaps.
  const [range, setRange] = useState<[number, number]>([1, 2])

  const containerRef = useRef<HTMLDivElement>(null)
  const pageEls = useRef(new Map<number, HTMLDivElement>())
  // Scroll mode: page to bring into view once its element exists (a jump can
  // arrive before the document has loaded).
  const pendingScrollRef = useRef<number | null>(null)
  // Ctrl+wheel anchor: keep the point under the cursor fixed across the zoom.
  const anchorRef = useRef<{ el: HTMLElement; fx: number; fy: number; cx: number; cy: number } | null>(null)

  // Markup tool + pen prefs (shared by every page)
  const [tool, setTool] = useState<Tool>('select')
  const [penColor, setPenColor] = useState(DEFAULT_PEN_COLOR)
  const [penSize, setPenSize] = useState(DEFAULT_PEN_SIZE)
  const [menu, setMenu] = useState<MenuState>(null)
  // Esc closes the viewer — unless a right-click menu is open (its own Esc
  // listener is on window, which fires after this document one). Text box /
  // highlight-note inputs preventDefault their Esc, which useEscapeKey honours.
  const menuOpenRef = useRef(false)
  menuOpenRef.current = menu !== null
  useEscapeKey(() => { if (onClose && !menuOpenRef.current) onClose() })
  // Jump-back pulse target (`pdf:open`), rendered by its page once loaded.
  const [reveal, setReveal] = useState<{ page: number; nx: number; ny: number } | null>(null)

  // One annotation fetch for the whole document, shared by every page, wrapped
  // so every markup change (ink, text, highlight, pin) is undoable.
  const history = useAnnotationHistory(useAnnotations(noteId))
  const annotations = history.base
  const runHistory = (dir: 'undo' | 'redo') => {
    void (dir === 'undo' ? history.undo() : history.redo()).catch(() => toast.error(`Couldn't ${dir} that change.`))
  }

  // Reference names live in the pin's `content`; a rename is undoable like any edit.
  const renameAnnotation = (id: string, name: string) => {
    void annotations.update(id, name).catch(() => toast.error("Couldn't rename that reference."))
  }

  // Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z while focus is in the viewer — but not while
  // typing in a text box or highlight note (those keep their native undo).
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (readOnly || !(e.ctrlKey || e.metaKey)) return
    const t = e.target as HTMLElement
    if (((t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) && !t.readOnly) || t.isContentEditable) return
    const k = e.key.toLowerCase()
    if (k === 'z' && !e.shiftKey) runHistory('undo')
    else if (k === 'y' || (k === 'z' && e.shiftKey)) runHistory('redo')
    else return
    e.preventDefault()
  }

  const fitWidth = Math.max(1, containerWidth - 40) // minus padding
  const effectiveScale = scale === 'fit-width' ? (baseUnit ? fitWidth / baseUnit.width : 1) : scale
  const effectiveScaleRef = useRef(effectiveScale)
  effectiveScaleRef.current = effectiveScale

  // Mode switches keep every page mounted (no reload) and just show/hide the
  // non-current pages; `switching` turns on the CSS fade for that one change
  // only (Next/Previous in single mode must not cross-fade).
  const [switching, setSwitching] = useState(false)
  const switchTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pageNumberRef = useRef(pageNumber)
  pageNumberRef.current = pageNumber
  const finishSwitch = useCallback(() => {
    if (switchTimer.current) clearTimeout(switchTimer.current)
    switchTimer.current = null
    setSwitching(false)
    // Into single mode: the faded-out pages have now collapsed — put the
    // current page back at the top (next frame, after the collapse lays out).
    if (modeRef.current === 'single') {
      requestAnimationFrame(() => pageEls.current.get(pageNumberRef.current)?.scrollIntoView({ block: 'start' }))
    }
  }, [])
  const modeRef = useRef(mode)
  modeRef.current = mode
  useEffect(() => () => { if (switchTimer.current) clearTimeout(switchTimer.current) }, [])

  const setMode = (m: ViewMode) => {
    if (m === mode) return
    setModeState(m)
    try { localStorage.setItem(VIEW_MODE_KEY, m) } catch { /* private mode */ }
    if (m === 'scroll') pendingScrollRef.current = pageNumber
    setSwitching(true)
    if (switchTimer.current) clearTimeout(switchTimer.current)
    // Fallback if no transitionend arrives (nothing to fade, motion off).
    switchTimer.current = setTimeout(finishSwitch, 800)
  }

  // Outline (bookmarks) panel, toggled from the toolbar's left corner.
  const [outline, setOutline] = useState<OutlineNode[] | null>(null)
  const [outlineOpen, toggleOutline] = useStoredFlag(OUTLINE_OPEN_KEY)
  useEffect(() => {
    if (!pdf || readOnly) return
    let live = true
    pdf.getOutline()
      .then((o) => { if (live) setOutline(o ?? []) })
      .catch(() => { if (live) setOutline([]) })
    return () => { live = false }
  }, [pdf, readOnly])
  const openOutlineItem = (item: OutlineNode) => {
    if (item.url) {
      void openWebPage(item.url).catch(() => toast.error("Couldn't open that link."))
      return
    }
    if (!pdf) return
    void resolveLinkPage(pdf, item.dest).then((p) => {
      if (p) goToPage(p)
      else toast.error("Couldn't find that section's page.")
    })
  }
  const hasOutline = !!outline?.length

  // References panel: every reference pin in this PDF, nameable, beside the outline.
  const [refsOpen, toggleRefs] = useStoredFlag(REFS_OPEN_KEY)
  const pdfRefs = useMemo(
    () => (readOnly ? [] : listPdfRefs(annotations.annotations, filename)),
    [readOnly, annotations.annotations, filename],
  )
  const openRef = (r: { page: number; x: number; y: number }) => {
    goToPage(r.page)
    // Pulse the pin: reveal wants the point normalized to the page's own size.
    void pdf?.getPage(r.page).then((pg) => {
      const u = pg.getViewport({ scale: 1 })
      setReveal({ page: r.page, nx: r.x / u.width, ny: r.y / u.height })
    }).catch(() => { /* the jump itself already landed */ })
  }

  // An outside jump (reference link, `pdf:open`) beats the remembered page.
  const jumpedRef = useRef(false)

  const goToPage = useCallback((p: number) => {
    setPageNumber(p)
    if (mode === 'scroll') pendingScrollRef.current = p
  }, [mode])

  // Register the page setter for external control (e.g., [D1::Page 4] jumps)
  useEffect(() => {
    if (onRegisterPageSetter) {
      onRegisterPageSetter((p: number) => {
        if (p >= 1 && (numPages === 0 || p <= numPages)) { jumpedRef.current = true; goToPage(p) }
      })
    }
  }, [onRegisterPageSetter, numPages, goToPage])

  // Register the reveal fn for the `pdf:open` jump-back host: jumps to a page
  // and arms the pulse; the target page computes the point from its OWN
  // viewport once it has loaded (correct for non-uniform page sizes).
  useEffect(() => {
    if (!onRegisterReveal) return
    onRegisterReveal((p: number, nx: number, ny: number) => {
      if (!(p >= 1 && (numPages === 0 || p <= numPages))) return
      jumpedRef.current = true
      goToPage(p)
      setReveal({ page: p, nx, ny })
    })
  }, [onRegisterReveal, numPages, goToPage])

  // 1. Load the PDF Document
  useEffect(() => {
    let active = true
    setLoading(true)
    pdfjsLib.getDocument(assetUrl(filename)).promise
      .then(async (pdfDoc) => {
        const first = await pdfDoc.getPage(1)
        if (!active) return
        const u = first.getViewport({ scale: 1 })
        setBaseUnit({ width: u.width, height: u.height })
        setPdf(pdfDoc)
        setNumPages(pdfDoc.numPages)
        // Reopen on the page the reader was last on.
        const saved = readOnly ? null : readSavedPage(filename)
        if (saved && saved <= pdfDoc.numPages && !jumpedRef.current) {
          setPageNumber(saved)
          if (modeRef.current === 'scroll') pendingScrollRef.current = saved
        }
        setLoading(false)
      })
      .catch((err) => {
        console.error('Failed to load PDF:', err)
        if (active) {
          setError('Failed to load PDF document.')
          setLoading(false)
        }
      })
    return () => { active = false }
  }, [filename])

  // Remember the zoom (debounced — Ctrl+wheel fires a burst of changes).
  useEffect(() => {
    if (readOnly) return
    const t = setTimeout(() => saveZoom(filename, scale), 300)
    return () => clearTimeout(t)
  }, [filename, scale, readOnly])

  // Remember the page on every change (not on close), so quitting the app or a
  // power cut mid-read still reopens here.
  useEffect(() => {
    if (!readOnly && !loading && !error) savePage(filename, pageNumber)
  }, [filename, pageNumber, loading, error, readOnly])

  // Track the viewer's width for 'fit-width'.
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    setContainerWidth(el.clientWidth)
    const ro = new ResizeObserver(() => setContainerWidth(el.clientWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Ctrl+wheel / pinch zoom. Remember where the cursor sits on its page so the
  // layout effect below can scroll that spot back under the cursor.
  useCtrlWheelZoom(containerRef, (factor, e) => {
    const el = e.target instanceof Element ? e.target.closest<HTMLElement>('[data-pdf-page]') : null
    if (el) {
      const r = el.getBoundingClientRect()
      anchorRef.current = { el, fx: (e.clientX - r.left) / r.width, fy: (e.clientY - r.top) / r.height, cx: e.clientX, cy: e.clientY }
    }
    setScale(clampScale(effectiveScaleRef.current * factor))
  }, !readOnly)

  // Page shells are sized during render, so by layout time the anchored page
  // already has its new size — correct the scroll before paint.
  useLayoutEffect(() => {
    const a = anchorRef.current
    anchorRef.current = null
    if (!a || !a.el.isConnected) return
    const r = a.el.getBoundingClientRect()
    const dx = r.left + a.fx * r.width - a.cx
    const dy = r.top + a.fy * r.height - a.cy
    ;(scrollParent(a.el) ?? window).scrollBy(dx, dy)
  }, [scale])

  // Scroll mode: a pending jump lands as soon as its page element exists.
  useLayoutEffect(() => {
    const p = pendingScrollRef.current
    if (p == null || mode !== 'scroll') return
    const el = pageEls.current.get(p)
    if (!el) return
    pendingScrollRef.current = null
    el.scrollIntoView({ block: 'start' })
  })

  // Scroll mode: follow the scroll — the page crossing the middle of the
  // scroller is the current page; pages within a screen get rendered.
  useEffect(() => {
    if (mode !== 'scroll' || !numPages) return
    const scroller = scrollParent(containerRef.current)
    const target: HTMLElement | Window = scroller ?? window
    let raf = 0
    const measure = () => {
      raf = 0
      const top = scroller ? scroller.getBoundingClientRect().top : 0
      const height = scroller ? scroller.clientHeight : window.innerHeight
      const mid = top + height / 2
      let lo = Infinity, hi = 0, cur = 0
      for (const [n, el] of pageEls.current) {
        const r = el.getBoundingClientRect()
        if (r.bottom >= top - height && r.top <= top + 2 * height) { lo = Math.min(lo, n); hi = Math.max(hi, n) }
        if (r.top <= mid && r.bottom >= mid) cur = n
      }
      if (hi) setRange((prev) => (prev[0] === lo && prev[1] === hi ? prev : [lo, hi]))
      if (cur) setPageNumber(cur)
    }
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(measure) }
    measure()
    target.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      target.removeEventListener('scroll', onScroll)
      if (raf) cancelAnimationFrame(raf)
    }
  }, [mode, numPages, effectiveScale])

  const registerPageEl = useCallback((n: number, el: HTMLDivElement | null) => {
    if (el) pageEls.current.set(n, el)
    else pageEls.current.delete(n)
  }, [])

  const clearReveal = useCallback(() => setReveal(null), [])

  if (error) {
    return <div className="pdf-error">{error}</div>
  }

  // Highlight / Pen / Eraser / Text box share one "Markup" dropdown; the button
  // shows whichever of them is active.
  const markupTools: { tool: Tool; icon: React.ReactNode; label: string }[] = [
    { tool: 'highlight', icon: <Highlighter size={16} />, label: 'Highlight (drag over the page)' },
    { tool: 'pen', icon: <Pen size={16} />, label: 'Pen (draw freehand)' },
    { tool: 'eraser', icon: <Eraser size={16} />, label: 'Eraser (erase pen strokes)' },
    { tool: 'text', icon: <Type size={16} />, label: 'Text box (click to place)' },
  ]
  const activeMarkup = markupTools.find((m) => m.tool === tool)
  const openMarkupMenu = (e: React.MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    setMenu({
      x: r.left,
      y: r.bottom + 4,
      items: [{
        label: 'Markup tools',
        hideLabel: true,
        icons: markupTools.map((m) => ({ label: m.label, icon: m.icon, active: m.tool === tool, onClick: () => setTool(m.tool) })),
      }],
    })
  }

  const renderPage = (n: number, active: boolean, hidden: boolean) => pdf && baseUnit && (
    <PdfPage
      key={n}
      pdf={pdf}
      pageNumber={n}
      active={active}
      scale={scale}
      fitWidth={fitWidth}
      fallbackUnit={baseUnit}
      annotations={annotations}
      noteId={noteId}
      filename={filename}
      pdfIndex={pdfIndex}
      tool={tool}
      setTool={setTool}
      penColor={penColor}
      penSize={penSize}
      setMenu={setMenu}
      readOnly={readOnly}
      onAppendRef={onAppendRef}
      reveal={reveal && reveal.page === n ? reveal : null}
      onRevealDone={clearReveal}
      registerEl={registerPageEl}
      onGoToPage={goToPage}
      hidden={hidden}
    />
  )

  return (
    // tabIndex -1: a click anywhere in the viewer takes focus (off the note
    // editor behind the overlay), so Ctrl+Z lands here, not in the note.
    <div
      ref={containerRef}
      data-fx-solid
      className={`pdf-viewer-container ${styles.viewer} ${switching ? styles.switching : ''}`}
      tabIndex={-1}
      onKeyDown={onKeyDown}
      onTransitionEnd={(e) => {
        if (switching && e.propertyName === 'opacity' && (e.target as HTMLElement).dataset.pdfPage) finishSwitch()
      }}
    >
      {/* Controls Bar — sticky so it stays reachable while scrolling pages */}
      <div className={`pdf-controls ${styles.controls}`}>
        {!readOnly && (
          <button
            className={`${styles.outlineBtn} ${outlineOpen && hasOutline ? styles.outlineBtnActive : ''}`}
            onClick={toggleOutline}
            disabled={!hasOutline}
            title={hasOutline ? (outlineOpen ? 'Hide outline' : 'Show outline') : 'This PDF has no outline'}
            aria-label={outlineOpen ? 'Hide outline' : 'Show outline'}
            aria-expanded={outlineOpen && hasOutline}
            aria-controls="pdf-outline"
          >
            <TableOfContents size={16} />
          </button>
        )}
        {!readOnly && (
          <button
            className={`${styles.outlineBtn} ${styles.refsBtn} ${refsOpen ? styles.outlineBtnActive : ''}`}
            onClick={toggleRefs}
            title={refsOpen ? 'Hide references' : 'Show references'}
            aria-label={refsOpen ? 'Hide references' : 'Show references'}
            aria-expanded={refsOpen}
            aria-controls="pdf-refs"
          >
            <MapPin size={16} />
          </button>
        )}
        {!readOnly && ((outlineOpen && hasOutline) || refsOpen) && (
          <div className={styles.sidePanels}>
            {outlineOpen && hasOutline && (
              <nav id="pdf-outline" className={styles.outline} aria-label="PDF outline">
                <div className={styles.panelHeading}>Outline</div>
                <OutlineList items={outline!} onOpen={openOutlineItem} />
              </nav>
            )}
            {refsOpen && (
              <nav id="pdf-refs" className={styles.outline} aria-label="References">
                <div className={styles.panelHeading}>References</div>
                {pdfRefs.length ? (
                  <ul className={styles.outlineList}>
                    {pdfRefs.map((r) => (
                      <RefRow key={r.id} name={r.name} page={r.page} onOpen={() => openRef(r)} onRename={(name) => renameAnnotation(r.id, name)} />
                    ))}
                  </ul>
                ) : (
                  <p className={styles.panelEmpty}>No references yet. Drop one with the Reference pin tool.</p>
                )}
              </nav>
            )}
          </div>
        )}
        {onClose && (
          <button className={styles.closeBtn} onClick={onClose} title="Close (Esc)" aria-label="Close PDF">
            <X size={18} />
          </button>
        )}
        {/* Icon pill; the thumb slides to the active option. */}
        <span className={styles.segmented} role="radiogroup" aria-label="Page layout" data-mode={mode}>
          <span className={styles.segThumb} aria-hidden="true" />
          <button
            role="radio"
            aria-checked={mode === 'single'}
            className={`${styles.segBtn} ${mode === 'single' ? styles.segBtnActive : ''}`}
            onClick={() => setMode('single')}
            title="Single page" aria-label="Single page"
          >
            <File size={14} />
          </button>
          <button
            role="radio"
            aria-checked={mode === 'scroll'}
            className={`${styles.segBtn} ${mode === 'scroll' ? styles.segBtnActive : ''}`}
            onClick={() => setMode('scroll')}
            title="Scroll through all pages" aria-label="Scroll through all pages"
          >
            <GalleryVertical size={14} />
          </button>
        </span>

        <div className={styles.divider} />

        <button
          className={styles.toolBtn}
          onClick={() => goToPage(Math.max(1, pageNumber - 1))}
          disabled={pageNumber <= 1 || loading}
          title="Previous page" aria-label="Previous page"
        >
          <ChevronLeft size={14} />
        </button>
        <span className={styles.label}>
          Page{' '}
          <NumberField
            value={pageNumber}
            digits={String(numPages || 1).length}
            disabled={loading}
            ariaLabel={`Page number, 1 to ${numPages}`}
            onCommit={(n) => goToPage(Math.min(numPages, Math.max(1, Math.round(n))))}
          />
          {' '}of {numPages || '-'}
        </span>
        <button
          className={styles.toolBtn}
          onClick={() => goToPage(Math.min(numPages, pageNumber + 1))}
          disabled={pageNumber >= numPages || loading}
          title="Next page" aria-label="Next page"
        >
          <ChevronRight size={14} />
        </button>

        <div className={styles.divider} />

        <button className={styles.toolBtn} onClick={() => setScale(clampScale(effectiveScale / 1.25))} title="Zoom out (Ctrl+scroll)" aria-label="Zoom out">
          <ZoomOut size={14} />
        </button>
        <span className={styles.label}>
          <NumberField
            value={Math.round(effectiveScale * 100)}
            digits={3}
            ariaLabel="Zoom percent"
            onCommit={(n) => setScale(clampScale(n / 100))}
          />
          %
        </span>
        <button className={styles.toolBtn} onClick={() => setScale(clampScale(effectiveScale * 1.25))} title="Zoom in (Ctrl+scroll)" aria-label="Zoom in">
          <ZoomIn size={14} />
        </button>
        <button
          className={`${styles.toolBtn} ${scale === 'fit-width' ? styles.toolBtnActive : ''}`}
          onClick={() => setScale('fit-width')}
        >
          Fit Width
        </button>

        {!readOnly && (
          <>
            <div className={styles.divider} />
            <button className={styles.toolBtn} onClick={() => runHistory('undo')} disabled={!history.canUndo} title="Undo (Ctrl+Z)" aria-label="Undo">
              <Undo2 size={14} />
            </button>
            <button className={styles.toolBtn} onClick={() => runHistory('redo')} disabled={!history.canRedo} title="Redo (Ctrl+Y)" aria-label="Redo">
              <Redo2 size={14} />
            </button>
            <button
              title="Select, and edit annotations" aria-label="Select" aria-pressed={tool === 'select'}
              onClick={() => setTool('select')}
              className={`${styles.toolBtn} ${tool === 'select' ? styles.toolBtnActive : ''}`}
            >
              <MousePointer2 size={16} />
            </button>
            <button
              title={activeMarkup ? `Markup: ${activeMarkup.label}` : 'Markup: highlight, pen, eraser, text box'}
              aria-label={activeMarkup ? `Markup tools, ${activeMarkup.label} selected` : 'Markup tools'}
              aria-haspopup="menu"
              onClick={openMarkupMenu}
              className={`${styles.toolBtn} ${styles.toolBtnTight} ${activeMarkup ? styles.toolBtnActive : ''}`}
            >
              {activeMarkup ? activeMarkup.icon : <Pen size={16} />}
              <ChevronDown size={12} />
            </button>
            <button
              title="Reference pin (click to drop)" aria-label="Reference pin" aria-pressed={tool === 'ref'}
              onClick={() => setTool('ref')}
              className={`${styles.toolBtn} ${tool === 'ref' ? styles.toolBtnActive : ''}`}
            >
              <MapPin size={16} />
            </button>
            {tool === 'pen' && (
              <span className={styles.penControls}>
                {PEN_COLORS.map((c) => (
                  <button
                    key={c}
                    title={`Pen colour ${c}`} aria-label={`Pen colour ${c}`}
                    onClick={() => setPenColor(c)}
                    className={`${styles.swatch} ${penColor === c ? styles.swatchActive : ''}`}
                    style={{ background: c }}
                  />
                ))}
                <input
                  type="range"
                  min={1}
                  max={16}
                  value={penSize}
                  onChange={(e) => setPenSize(Number(e.target.value))}
                  title={`Pen size: ${penSize}`}
                />
              </span>
            )}
          </>
        )}
      </div>

      {loading && <div className={styles.loading}>Loading PDF Document...</div>}

      {/* One page list in both modes (same keys → the current page survives a
          mode switch); single mode just hides the others. */}
      {!loading && Array.from({ length: numPages }, (_, i) => {
        const n = i + 1
        const inRange = n >= range[0] && n <= range[1]
        return mode === 'single'
          // While fading out of scroll mode, keep the visible pages painted.
          ? renderPage(n, n === pageNumber || (switching && inRange), n !== pageNumber)
          : renderPage(n, inRange, false)
      })}

      {menu && <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />}
    </div>
  )
}

/** Nested bookmarks; entries with children collapse (native <details>). The
 *  title is its own button, so clicking it jumps without toggling the entry. */
function OutlineList({ items, onOpen }: { items: OutlineNode[]; onOpen: (item: OutlineNode) => void }) {
  return (
    <ul className={styles.outlineList}>
      {items.map((item, i) => {
        const title = (
          <button
            className={styles.outlineTitle}
            title={item.title}
            onClick={(e) => { e.preventDefault(); onOpen(item) }}
          >
            {item.title || 'Untitled'}
          </button>
        )
        return (
          <li key={i}>
            {item.items.length ? (
              <details>
                <summary className={styles.outlineRow}>
                  <ChevronRight size={12} className={styles.outlineChevron} aria-hidden="true" />
                  {title}
                </summary>
                <OutlineList items={item.items} onOpen={onOpen} />
              </details>
            ) : (
              <div className={styles.outlineRow}>
                <span className={styles.outlineChevron} aria-hidden="true" />
                {title}
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}

/** One reference in the panel: click jumps to the pin; the pencil (or a
 *  double-click) renames it in place. */
function RefRow({ name, page, onOpen, onRename }: { name: string; page: number; onOpen: () => void; onRename: (name: string) => void }) {
  const [editing, setEditing] = useState(false)
  return (
    <li className={styles.outlineRow}>
      {editing ? (
        <NameField name={name} autoFocus onSave={onRename} onDone={() => setEditing(false)} onCancel={() => setEditing(false)} />
      ) : (
        <>
          <button
            className={`${styles.outlineTitle} ${name ? '' : styles.unnamed}`}
            title={`${name || 'Unnamed reference'} (page ${page})`}
            onClick={onOpen}
            onDoubleClick={() => setEditing(true)}
          >
            {name || 'Unnamed reference'}
          </button>
          <span className={styles.refPage}>p. {page}</span>
          <button className={styles.refRename} onClick={() => setEditing(true)} title="Rename reference" aria-label={`Rename ${name || 'unnamed reference'}`}>
            <Pencil size={12} />
          </button>
        </>
      )}
    </li>
  )
}

/** Inline reference-name box. Typing saves on Enter, on blur, or when the box
 *  unmounts mid-edit (e.g. its popover closed by a click on the page); ''
 *  clears the name. Esc drops the edit — preventDefault'ed so the viewer stays. */
function NameField({ name, autoFocus, onSave, onDone, onCancel }: {
  name: string
  autoFocus?: boolean
  onSave: (name: string) => void
  /** After Enter / blur. */
  onDone?: () => void
  onCancel: () => void
}) {
  const [draft, setDraft] = useState(name)
  // Trimmed edit not yet saved (null = nothing to save).
  const pending = useRef<string | null>(null)
  const saveRef = useRef(onSave)
  saveRef.current = onSave
  const save = () => {
    const n = pending.current
    pending.current = null
    if (n !== null) onSave(n)
  }
  useEffect(() => () => {
    const n = pending.current
    pending.current = null
    if (n !== null) saveRef.current(n)
  }, [])
  return (
    <input
      className={styles.nameField}
      value={draft}
      placeholder="Name this reference"
      aria-label="Reference name"
      autoFocus={autoFocus}
      maxLength={120}
      onChange={(e) => {
        setDraft(e.target.value)
        const n = e.target.value.trim()
        pending.current = n === name ? null : n
      }}
      onBlur={() => { save(); onDone?.() }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); save(); onDone?.() }
        else if (e.key === 'Escape') { e.preventDefault(); pending.current = null; onCancel() }
      }}
    />
  )
}

/** Toolbar number box (page / zoom %): shows the live value; while focused the
 *  typed draft wins. Enter or blur commits (caller clamps); Esc or a non-number
 *  reverts — and Esc is preventDefault'ed so it doesn't close the viewer. */
function NumberField({ value, digits, ariaLabel, disabled, onCommit }: {
  value: number
  digits: number
  ariaLabel: string
  disabled?: boolean
  onCommit: (n: number) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const commit = () => {
    const n = draft === null ? NaN : parseFloat(draft)
    if (Number.isFinite(n) && n > 0) onCommit(n)
    setDraft(null)
  }
  return (
    <input
      className={styles.numberField}
      style={{ width: `${digits + 1.5}ch` }}
      type="text"
      inputMode="numeric"
      aria-label={ariaLabel}
      title={ariaLabel}
      disabled={disabled}
      value={draft ?? String(value)}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setDraft(e.target.value.replace(/[^\d.]/g, ''))}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); commit() }
        else if (e.key === 'Escape') { e.preventDefault(); setDraft(null) }
      }}
    />
  )
}

interface PdfPageProps {
  pdf: pdfjsLib.PDFDocumentProxy
  pageNumber: number
  /** False → just a sized placeholder (no page load, canvas or overlay). */
  active: boolean
  scale: Scale
  fitWidth: number
  fallbackUnit: Unit
  annotations: ReturnType<typeof useAnnotations>
  noteId: string
  filename: string
  pdfIndex: number
  tool: Tool
  setTool: (t: Tool) => void
  penColor: string
  penSize: number
  setMenu: (m: MenuState) => void
  readOnly: boolean
  onAppendRef?: (token: string) => void
  reveal: { nx: number; ny: number } | null
  onRevealDone: () => void
  /** Single mode: a non-current page — kept mounted, not displayed. */
  hidden: boolean
  registerEl: (n: number, el: HTMLDivElement | null) => void
  /** Internal PDF link clicked → jump the viewer to that page. */
  onGoToPage: (page: number) => void
}

/** One PDF page: canvas + markup overlay. Everything page-scoped lives here so
 *  single-page and scroll mode share it. */
function PdfPage({
  pdf, pageNumber, active, scale, fitWidth, fallbackUnit, annotations, noteId, filename, pdfIndex,
  tool, setTool, penColor, penSize, setMenu, readOnly, onAppendRef, reveal, onRevealDone, registerEl, onGoToPage, hidden,
}: PdfPageProps) {
  const [page, setPage] = useState<pdfjsLib.PDFPageProxy | null>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const overlayRef = useRef<HTMLDivElement>(null)
  const textLayerRef = useRef<HTMLDivElement>(null)
  const pulseRef = useRef<HTMLDivElement>(null)

  // Highlight drag-selection state (overlay-pixel coords)
  const [isSelecting, setIsSelecting] = useState(false)
  const [startPos, setStartPos] = useState<{ x: number; y: number } | null>(null)
  const [currentRect, setCurrentRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null)

  // Live freehand stroke (overlay-pixel coords) while drawing
  const [liveStroke, setLiveStroke] = useState<{ points: [number, number, number][]; color: string; size: number } | null>(null)
  const gestureRef = useRef<'none' | 'highlight' | 'pen' | 'erase'>('none')

  const [editingTextId, setEditingTextId] = useState<string | null>(null)
  // Inline highlight-note editor (positioned over the highlight, inside the
  // viewer) — replaces the old centred prompt dialog.
  const [editingHl, setEditingHl] = useState<{ id: string; left: number; top: number; draft: string; orig: string } | null>(null)
  // Reference-pin popover (Copy / Append / Delete), anchored over the pin.
  const [pinMenu, setPinMenu] = useState<{ left: number; top: number; token: string; id: string; name: string; fresh?: boolean } | null>(null)

  const {
    highlights,
    inks,
    texts,
    refs,
    createHighlight,
    createInk,
    createText,
    createRef,
    updateText,
    writeText,
    remove,
  } = usePdfAnnotations(annotations, noteId, filename, pageNumber)

  // Load the page the first time it becomes active (kept after that — the
  // proxy is light; only the canvas is dropped when inactive).
  useEffect(() => {
    if (!active || page?.pageNumber === pageNumber) return
    let live = true
    pdf.getPage(pageNumber).then((p) => {
      if (live) setPage(p)
    }).catch(console.error)
    return () => { live = false }
  }, [pdf, pageNumber, active, page])

  // The page's hyperlinks (pdf.js draws them as plain pixels on the canvas).
  const [links, setLinks] = useState<PdfLink[]>([])
  useEffect(() => {
    if (!page) return
    let live = true
    getPageLinks(page).then((l) => { if (live) setLinks(l) }).catch(() => {})
    return () => { live = false }
  }, [page])

  const followLink = (link: PdfLink) => {
    if (link.url) {
      void openWebPage(link.url).catch(() => toast.error("Couldn't open that link."))
      return
    }
    void resolveLinkPage(pdf, link.dest).then((p) => {
      if (p) onGoToPage(p)
      else toast.error("Couldn't find that link's page.")
    })
  }

  // Size is derived during render (not in an effect) so the shell already has
  // its new size when the viewer's zoom-anchor layout effect measures it.
  const unit = useMemo(() => (page ? page.getViewport({ scale: 1 }) : null), [page])
  const u = unit ?? fallbackUnit
  const s = clampScale(scale === 'fit-width' ? fitWidth / u.width : scale)
  const viewport = useMemo(() => (page ? page.getViewport({ scale: s }) : null), [page, s])
  const shellW = u.width * s
  const shellH = u.height * s

  // Bumped once the canvas has actually painted, so text-colour auto-contrast
  // (which samples canvas pixels) re-runs against the finished page, not a
  // blank/stale bitmap.
  const [renderTick, setRenderTick] = useState(0)
  const paintedRef = useRef(false)

  // Render the page to canvas. After the first paint, re-renders (zoom) wait a
  // beat: the old bitmap stretches to the new size meanwhile, so a pinch or a
  // run of Ctrl+wheel ticks doesn't flash blank on every step.
  useEffect(() => {
    if (!active || !viewport || !page || !canvasRef.current) return
    const canvas = canvasRef.current
    let cancelled = false
    let task: ReturnType<pdfjsLib.PDFPageProxy['render']> | null = null
    const timer = setTimeout(() => {
      const context = canvas.getContext('2d')
      if (!context || cancelled) return
      // Render at device resolution (HiDPI / Windows display scaling), or the
      // page is upscaled by the WebView and looks soft.
      const ratio = Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_CANVAS_PIXELS / (viewport.width * viewport.height)))
      canvas.width = Math.floor(viewport.width * ratio)
      canvas.height = Math.floor(viewport.height * ratio)
      task = page.render({ canvasContext: context, viewport, canvas, transform: ratio === 1 ? undefined : [ratio, 0, 0, ratio, 0, 0] })
      task.promise.then(() => {
        if (cancelled) return
        paintedRef.current = true
        setRenderTick((t) => t + 1)
      }).catch(() => {})
    }, paintedRef.current ? 120 : 0)
    return () => {
      cancelled = true
      clearTimeout(timer)
      task?.cancel()
    }
  }, [active, page, viewport])

  // Selectable text: pdf.js lays transparent spans over the canvas. Built once
  // per page at scale 1; zoom just updates `--total-scale-factor` (below).
  useEffect(() => {
    const el = textLayerRef.current
    if (!active || !page || !el) return
    const layer = new pdfjsLib.TextLayer({ textContentSource: page.streamTextContent(), container: el, viewport: page.getViewport({ scale: 1 }) })
    let unbind: (() => void) | null = null
    let live = true
    layer.render().then(() => { if (live) unbind = bindTextSelection(el) }).catch(() => {})
    return () => {
      live = false
      layer.cancel()
      unbind?.()
      el.replaceChildren()
    }
  }, [active, page])

  // An inactive page drops its canvas; the next activation paints immediately.
  useEffect(() => { if (!active) paintedRef.current = false }, [active])

  // Jump-back pulse: scroll the point into view, then clear after the animation.
  useEffect(() => {
    if (!reveal || !viewport) return
    pulseRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    const t = setTimeout(onRevealDone, 1600)
    return () => clearTimeout(t)
  }, [reveal, viewport, onRevealDone])

  // --- Coordinate helpers -----------------------------------------------------

  const overlayXY = (e: React.PointerEvent): { x: number; y: number } => {
    const rect = overlayRef.current!.getBoundingClientRect()
    return { x: e.clientX - rect.left, y: e.clientY - rect.top }
  }

  /** Nearest ink annotation whose stroke passes within a small radius of a PDF
   *  point — used by the eraser and the right-click "delete drawing". */
  const inkAtPoint = (pdfX: number, pdfY: number): string | null => {
    if (!viewport) return null
    const thresh = 12 / viewport.scale
    for (const ink of inks) {
      const r = thresh + ink.size / 2
      for (const [px, py] of ink.points) {
        if (Math.hypot(px - pdfX, py - pdfY) <= r) return ink.id
      }
    }
    return null
  }

  // Sample the rendered page under a box (canvas pixels) and return a text
  // colour that contrasts the average background there. `renderTick` is read so
  // callers recompute after the canvas repaints.
  const contrastColorAt = (x: number, y: number, w: number, h: number): string => {
    void renderTick
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d', { willReadFrequently: true } as CanvasRenderingContext2DSettings)
    if (!canvas || !ctx) return '#111111'
    // Callers pass CSS px; the backing store is device px.
    const k = viewport ? canvas.width / viewport.width : 1
    x *= k; y *= k; w *= k; h *= k
    const sx = Math.max(0, Math.min(Math.round(x), canvas.width - 1))
    const sy = Math.max(0, Math.min(Math.round(y), canvas.height - 1))
    const sw = Math.max(1, Math.min(Math.round(w), canvas.width - sx))
    const sh = Math.max(1, Math.min(Math.round(h), canvas.height - sy))
    let data: Uint8ClampedArray
    try {
      data = ctx.getImageData(sx, sy, sw, sh).data
    } catch {
      return '#111111'
    }
    let r = 0, g = 0, b = 0, count = 0
    // Stride over pixels (every 8th) — plenty for an average, far cheaper.
    for (let i = 0; i < data.length; i += 4 * 8) {
      r += data[i]; g += data[i + 1]; b += data[i + 2]; count++
    }
    if (!count) return '#111111'
    return luminance(r / count, g / count, b / count) > 0.5 ? '#111111' : '#f5f5f5'
  }

  const createTextAt = (overlayX: number, overlayY: number) => {
    if (!viewport) return
    const [pdfX, pdfY] = viewport.convertToPdfPoint(overlayX, overlayY)
    createText(pdfX, pdfY, '', DEFAULT_FONT_PT).then((ann) => {
      setTool('select')
      setEditingTextId(ann.id)
    })
  }

  // Drop a reference pin at an overlay click, then arm its Copy/Append/Delete
  // popover with a `[D<index>::p<page>@x,y]` token. Normalizes against the
  // page's unscaled (1.0) viewport so the token survives zoom changes.
  const createRefAt = (overlayX: number, overlayY: number) => {
    if (!viewport || !unit) return
    const [pdfX, pdfY] = viewport.convertToPdfPoint(overlayX, overlayY)
    const nx = pdfX / unit.width
    const ny = pdfY / unit.height
    createRef(pdfX, pdfY).then((ann) => {
      const token = buildDocRefToken(pdfIndex, pageNumber, nx, ny)
      setTool('select')
      setPinMenu({ left: overlayX, top: overlayY, token, id: ann.id, name: '', fresh: true })
    })
  }

  const eraseAtOverlay = (overlayX: number, overlayY: number) => {
    if (!viewport) return
    const [pdfX, pdfY] = viewport.convertToPdfPoint(overlayX, overlayY)
    const id = inkAtPoint(pdfX, pdfY)
    if (id) void remove(id)
  }

  // --- Overlay pointer handling (tool-dependent) ------------------------------

  const onOverlayPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (readOnly || e.button !== 0 || !viewport) return
    const { x, y } = overlayXY(e)
    if (pinMenu) setPinMenu(null)
    if (tool === 'ref') {
      createRefAt(x, y)
      return
    }
    if (tool === 'highlight') {
      gestureRef.current = 'highlight'
      overlayRef.current?.setPointerCapture(e.pointerId)
      setIsSelecting(true)
      setStartPos({ x, y })
      setCurrentRect({ x, y, w: 0, h: 0 })
    } else if (tool === 'pen') {
      gestureRef.current = 'pen'
      overlayRef.current?.setPointerCapture(e.pointerId)
      setLiveStroke({ points: [[x, y, e.pressure || 0.5]], color: penColor, size: penSize })
    } else if (tool === 'eraser') {
      gestureRef.current = 'erase'
      overlayRef.current?.setPointerCapture(e.pointerId)
      eraseAtOverlay(x, y)
    } else if (tool === 'text') {
      createTextAt(x, y)
    }
    // 'select': let annotations handle their own clicks
  }

  const onOverlayPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current
    if (g === 'none') return
    const { x, y } = overlayXY(e)
    if (g === 'highlight' && startPos) {
      setCurrentRect({
        x: Math.min(x, startPos.x),
        y: Math.min(y, startPos.y),
        w: Math.abs(x - startPos.x),
        h: Math.abs(y - startPos.y),
      })
    } else if (g === 'pen') {
      setLiveStroke((prev) => (prev ? { ...prev, points: [...prev.points, [x, y, e.pressure || 0.5]] } : prev))
    } else if (g === 'erase') {
      eraseAtOverlay(x, y)
    }
  }

  const onOverlayPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current
    gestureRef.current = 'none'
    overlayRef.current?.releasePointerCapture(e.pointerId)
    if (g === 'highlight') void commitHighlight()
    else if (g === 'pen') void commitStroke()
  }

  const commitHighlight = async () => {
    setIsSelecting(false)
    if (!currentRect || !viewport || currentRect.w < 10 || currentRect.h < 10) {
      setCurrentRect(null)
      return
    }
    const [pdfX1, pdfY1] = viewport.convertToPdfPoint(currentRect.x, currentRect.y)
    const [pdfX2, pdfY2] = viewport.convertToPdfPoint(currentRect.x + currentRect.w, currentRect.y + currentRect.h)
    const rectBox: [number, number, number, number] = [
      Math.min(pdfX1, pdfX2),
      Math.min(pdfY1, pdfY2),
      Math.abs(pdfX2 - pdfX1),
      Math.abs(pdfY2 - pdfY1),
    ]
    try {
      await createHighlight(rectBox)
    } catch (err) {
      console.error('Failed to create annotation:', err)
      toast.error('Failed to save highlight.')
    } finally {
      setCurrentRect(null)
    }
  }

  const commitStroke = async () => {
    const stroke = liveStroke
    setLiveStroke(null)
    if (!stroke || !viewport || stroke.points.length < 2) return
    // Store points + size in PDF space so the stroke stays anchored + scales with zoom.
    const pdfPoints = stroke.points.map(([px, py, pr]) => {
      const [X, Y] = viewport.convertToPdfPoint(px, py)
      return [X, Y, pr] as [number, number, number]
    })
    try {
      await createInk(pdfPoints, stroke.color, stroke.size / viewport.scale)
    } catch (err) {
      console.error('Failed to save ink:', err)
      toast.error('Failed to save drawing.')
    }
  }

  // --- Context menus ----------------------------------------------------------

  const onOverlayContextMenu = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault()
    if (readOnly || !viewport || !overlayRef.current) return
    const rect = overlayRef.current.getBoundingClientRect()
    const ox = e.clientX - rect.left
    const oy = e.clientY - rect.top
    const [pdfX, pdfY] = viewport.convertToPdfPoint(ox, oy)
    const inkId = inkAtPoint(pdfX, pdfY)
    // The native menu is suppressed app-wide, so offer Copy for selected text.
    const selected = window.getSelection()?.toString() ?? ''
    const items: MenuItem[] = [
      ...(selected.trim()
        ? [{ label: 'Copy', onClick: () => { void navigator.clipboard.writeText(selected).then(() => toast.success('Copied'), () => toast.error("Couldn't copy.")) } }]
        : []),
      { label: 'Add text box here', separator: !!selected.trim(), onClick: () => createTextAt(ox, oy) },
      { label: 'Add reference here', onClick: () => createRefAt(ox, oy) },
      { label: 'Pen', separator: true, onClick: () => setTool('pen') },
      { label: 'Highlighter', onClick: () => setTool('highlight') },
      { label: 'Eraser', onClick: () => setTool('eraser') },
      { label: 'Select', onClick: () => setTool('select') },
    ]
    if (inkId) {
      items.push({ label: 'Delete drawing', separator: true, danger: true, onClick: () => void remove(inkId) })
    }
    setMenu({ x: e.clientX, y: e.clientY, items })
  }

  const setTextColor = (id: string, color: string | undefined) => {
    const t = texts.find((x) => x.id === id)
    if (t) void writeText(t.id, t.x, t.y, t.fontSize, color)
  }

  const onTextContextMenu = (e: React.MouseEvent, id: string) => {
    e.preventDefault()
    e.stopPropagation()
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { label: 'Edit text', onClick: () => setEditingTextId(id) },
        { label: 'Text colour', children: TEXT_COLORS.map((c) => ({ label: c.label, onClick: () => setTextColor(id, c.value) })) },
        { label: 'Delete', danger: true, onClick: () => void remove(id) },
      ],
    })
  }

  // --- Derived render data -----------------------------------------------------

  // Committed ink paths, converted PDF-space → current-viewport pixels.
  const committedInk = useMemo(() => {
    if (!viewport) return [] as { id: string; color: string; d: string }[]
    return inks.map((ink) => {
      const pts = ink.points.map(([X, Y, pr]) => {
        const [px, py] = viewport.convertToViewportPoint(X, Y)
        return [px, py, pr] as [number, number, number]
      })
      return { id: ink.id, color: ink.color, d: strokePath(pts, ink.size * viewport.scale) }
    })
  }, [inks, viewport])

  // Open the inline note editor anchored just below the clicked highlight,
  // clamped to stay within the page so it never spills outside the viewer.
  const openHighlightEditor = (id: string, content: string, hlLeft: number, hlBottom: number) => {
    if (!viewport) return
    const left = Math.max(0, Math.min(hlLeft, viewport.width - 220))
    const top = Math.max(0, Math.min(hlBottom + 6, viewport.height - 40))
    setEditingHl({ id, left, top, draft: content, orig: content })
  }

  const commitHighlightNote = () => {
    setEditingHl((cur) => {
      if (cur && cur.draft !== cur.orig) void updateText(cur.id, cur.draft)
      return null
    })
  }

  const overlayCursor: Record<Tool, string> = {
    select: 'default',
    highlight: 'crosshair',
    pen: 'crosshair',
    eraser: 'cell',
    text: 'text',
    ref: 'crosshair',
  }

  const pulsePos = reveal && viewport && unit
    ? viewport.convertToViewportPoint(reveal.nx * unit.width, reveal.ny * unit.height)
    : null

  return (
    <div
      ref={(el) => registerEl(pageNumber, el)}
      data-pdf-page={pageNumber}
      className={`${styles.page} ${hidden ? styles.pageHidden : ''}`}
      style={{ width: shellW, height: shellH }}
    >
      {active && viewport && (
        <>
          <canvas ref={canvasRef} className={styles.pageCanvas} />

          <div
            ref={overlayRef}
            onPointerDown={readOnly ? undefined : onOverlayPointerDown}
            onPointerMove={readOnly ? undefined : onOverlayPointerMove}
            onPointerUp={readOnly ? undefined : onOverlayPointerUp}
            onContextMenu={readOnly ? undefined : onOverlayContextMenu}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              height: '100%',
              cursor: readOnly ? 'default' : overlayCursor[tool],
              pointerEvents: readOnly ? 'none' : 'auto',
              zIndex: 20,
              touchAction: 'none',
              // Drawing tools drag across text — don't select it meanwhile.
              userSelect: tool === 'select' ? 'text' : 'none',
            }}
          >
            {/* Selectable text (pdf.js-owned children; no React children here) */}
            <div
              ref={textLayerRef}
              className={styles.textLayer}
              style={{ '--total-scale-factor': viewport.scale, pointerEvents: tool === 'select' ? 'auto' : 'none' } as React.CSSProperties}
            />

            {/* Ink layer (below annotation hit-targets; pointer passes through) */}
            <svg
              className={styles.inkLayer}
              width={viewport.width}
              height={viewport.height}
              style={{ position: 'absolute', top: 0, left: 0, pointerEvents: 'none' }}
            >
              {committedInk.map((s) => (
                <path key={s.id} d={s.d} fill={s.color} />
              ))}
              {liveStroke && <path d={strokePath(liveStroke.points, liveStroke.size)} fill={liveStroke.color} />}
            </svg>

            {/* Hyperlinks — clickable in Select mode (below highlights/text, so
                a mark drawn over a link still gets its own clicks). */}
            {links.map((link, i) => {
              const [x1, y1, x2, y2] = viewport.convertToViewportRectangle(link.rect)
              return (
                <button
                  key={i}
                  type="button"
                  className={styles.pdfLink}
                  title={link.url ?? 'Go to linked page'}
                  aria-label={link.url ? `Open ${link.url}` : 'Go to linked page'}
                  style={{
                    left: Math.min(x1, x2),
                    top: Math.min(y1, y2),
                    width: Math.abs(x2 - x1),
                    height: Math.abs(y2 - y1),
                    pointerEvents: tool === 'select' ? 'auto' : 'none',
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => { e.stopPropagation(); followLink(link) }}
                />
              )
            })}

            {/* Highlights */}
            {highlights.map((h) => {
              const [domX1, domY1] = viewport.convertToViewportPoint(h.rect[0], h.rect[1])
              const [domX2, domY2] = viewport.convertToViewportPoint(h.rect[0] + h.rect[2], h.rect[1] + h.rect[3])
              return (
                <div
                  key={h.id}
                  title={h.content || 'Highlight'}
                  style={{
                    position: 'absolute',
                    left: Math.min(domX1, domX2),
                    top: Math.min(domY1, domY2),
                    width: Math.abs(domX2 - domX1),
                    height: Math.abs(domY2 - domY1),
                    backgroundColor: 'rgba(255, 230, 0, 0.4)',
                    border: '2px solid rgba(255, 210, 0, 0.8)',
                    borderRadius: '3px',
                    cursor: 'pointer',
                    zIndex: 10,
                    pointerEvents: tool === 'select' ? 'auto' : 'none',
                  }}
                  onClick={(e) => {
                    e.stopPropagation()
                    openHighlightEditor(h.id, h.content, Math.min(domX1, domX2), Math.max(domY1, domY2))
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault(); e.stopPropagation()
                    setMenu({ x: e.clientX, y: e.clientY, items: [{ label: 'Delete highlight', danger: true, onClick: () => void remove(h.id) }] })
                  }}
                />
              )
            })}

            {/* Text boxes */}
            {texts.map((t) => {
              const [domX, domY] = viewport.convertToViewportPoint(t.x, t.y)
              const fontSizePx = t.fontSize * viewport.scale
              // Explicit colour wins; otherwise contrast the page bg under the box.
              const color = t.color ?? contrastColorAt(domX, domY, Math.max(fontSizePx * 6, 40), Math.max(fontSizePx * 1.4, 16))
              return (
                <PdfTextBox
                  key={t.id}
                  domX={domX}
                  domY={domY}
                  fontSizePx={fontSizePx}
                  text={t.text}
                  color={color}
                  editing={!readOnly && editingTextId === t.id}
                  interactive={!readOnly && tool === 'select'}
                  onStartEdit={() => setEditingTextId(t.id)}
                  onCommit={(val) => {
                    if (!val.trim()) void remove(t.id)
                    else void updateText(t.id, val)
                    setEditingTextId(null)
                  }}
                  onMove={(newDomX, newDomY) => {
                    const [pdfX, pdfY] = viewport.convertToPdfPoint(newDomX, newDomY)
                    void writeText(t.id, pdfX, pdfY, t.fontSize, t.color)
                  }}
                  onContextMenu={(e) => onTextContextMenu(e, t.id)}
                />
              )
            })}

            {/* Reference pins */}
            {!readOnly && unit && refs.map((ref) => {
              const [vx, vy] = viewport.convertToViewportPoint(ref.x, ref.y)
              return (
                <button
                  key={ref.id}
                  type="button"
                  className={styles.refDot}
                  style={{ left: vx, top: vy, pointerEvents: tool === 'select' ? 'auto' : 'none' }}
                  title={ref.name || 'Reference pin'}
                  aria-label={ref.name ? `Reference: ${ref.name}` : 'Reference pin'}
                  onClick={(e) => {
                    e.stopPropagation()
                    const token = buildDocRefToken(pdfIndex, pageNumber, ref.x / unit.width, ref.y / unit.height)
                    const left = Math.max(0, Math.min(vx, viewport.width - 180))
                    const top = Math.max(0, Math.min(vy, viewport.height - 175)) // popover incl. name box
                    setPinMenu({ left, top, token, id: ref.id, name: ref.name })
                  }}
                />
              )
            })}

            {!readOnly && pinMenu && (
              <div
                ref={glassFloat}
                className={styles.pinMenu}
                style={{ left: pinMenu.left, top: pinMenu.top }}
                // Keep the pointerdown off the overlay handler — it closes the
                // popover (setPinMenu(null)) on pointerdown, which would unmount
                // these buttons before their click (fired on pointerup) lands.
                onPointerDown={(e) => e.stopPropagation()}
              >
                <NameField
                  key={pinMenu.id}
                  name={pinMenu.name}
                  autoFocus={pinMenu.fresh}
                  onSave={(n) => {
                    setPinMenu((m) => (m && m.id === pinMenu.id ? { ...m, name: n } : m))
                    void updateText(pinMenu.id, n).catch(() => toast.error("Couldn't rename that reference."))
                  }}
                  onCancel={() => setPinMenu(null)}
                />
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(pinMenu.token)
                    toast.success('Reference copied')
                    setPinMenu(null)
                  }}
                >
                  Copy reference
                </button>
                {onAppendRef && (
                  <button
                    type="button"
                    onClick={() => {
                      onAppendRef(pinMenu.token)
                      toast.success('Appended to note')
                      setPinMenu(null)
                    }}
                  >
                    Append to note
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    void remove(pinMenu.id)
                    setPinMenu(null)
                  }}
                >
                  Delete
                </button>
              </div>
            )}

            {/* Jump-back pulse — points at a `pdf:open` reference target */}
            {pulsePos && <div ref={pulseRef} className={styles.refPulse} style={{ left: pulsePos[0], top: pulsePos[1] }} />}

            {/* Active highlight drag box */}
            {isSelecting && currentRect && (
              <div
                style={{
                  position: 'absolute',
                  left: currentRect.x,
                  top: currentRect.y,
                  width: currentRect.w,
                  height: currentRect.h,
                  backgroundColor: 'color-mix(in srgb, var(--accent) 30%, transparent)',
                  border: '1px solid color-mix(in srgb, var(--accent) 80%, transparent)',
                  pointerEvents: 'none',
                  zIndex: 15,
                }}
              />
            )}

            {/* Inline highlight-note editor — lives inside the viewer overlay */}
            {editingHl && (
              <input
                className={styles.hlNoteInput}
                autoFocus
                value={editingHl.draft}
                placeholder="Add a note for this highlight…"
                style={{ position: 'absolute', left: editingHl.left, top: editingHl.top, zIndex: 30 }}
                onChange={(e) => setEditingHl((cur) => (cur ? { ...cur, draft: e.target.value } : cur))}
                onPointerDown={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') { e.preventDefault(); commitHighlightNote() }
                  else if (e.key === 'Escape') { e.preventDefault(); setEditingHl(null) }
                }}
                onBlur={commitHighlightNote}
              />
            )}
          </div>
        </>
      )}
    </div>
  )
}

// A single free-positioned text box: readonly textarea that toggles editable on
// double-click, drag-to-move while in select mode, commit on blur (empty →
// removed). Mirrors the canvas board's text-node UX.
function PdfTextBox({
  domX,
  domY,
  fontSizePx,
  text,
  color,
  editing,
  interactive,
  onStartEdit,
  onCommit,
  onMove,
  onContextMenu,
}: {
  domX: number
  domY: number
  fontSizePx: number
  text: string
  color: string
  editing: boolean
  interactive: boolean
  onStartEdit: () => void
  onCommit: (value: string) => void
  onMove: (newDomX: number, newDomY: number) => void
  onContextMenu: (e: React.MouseEvent) => void
}) {
  const ref = useRef<HTMLTextAreaElement>(null)
  const [draft, setDraft] = useState(text)
  const [drag, setDrag] = useState<{ dx: number; dy: number } | null>(null)

  useEffect(() => {
    if (editing) {
      setDraft(text)
      ref.current?.focus()
      ref.current?.select()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing])

  const left = domX + (drag?.dx ?? 0)
  const top = domY + (drag?.dy ?? 0)

  const onPointerDown = (e: React.PointerEvent) => {
    if (editing || !interactive) return
    e.preventDefault()
    e.stopPropagation()
    const startX = e.clientX
    const startY = e.clientY
    let moved = false
    const onMoveEv = (ev: PointerEvent) => {
      const dx = ev.clientX - startX
      const dy = ev.clientY - startY
      if (Math.abs(dx) + Math.abs(dy) > 3) moved = true
      setDrag({ dx, dy })
    }
    const onUpEv = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', onMoveEv)
      window.removeEventListener('pointerup', onUpEv)
      setDrag(null)
      if (moved) onMove(domX + (ev.clientX - startX), domY + (ev.clientY - startY))
    }
    window.addEventListener('pointermove', onMoveEv)
    window.addEventListener('pointerup', onUpEv)
  }

  return (
    <textarea
      ref={ref}
      className={styles.pdfTextBox}
      value={editing ? draft : text}
      readOnly={!editing}
      placeholder={editing ? 'Type…' : ''}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => onCommit(draft)}
      onPointerDown={onPointerDown}
      onDoubleClick={(e) => { e.stopPropagation(); onStartEdit() }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.currentTarget.blur() } }}
      onContextMenu={onContextMenu}
      style={{
        position: 'absolute',
        left,
        top,
        fontSize: fontSizePx,
        color,
        // While editing, back the text with a scrim that contrasts the text
        // colour so it stays readable regardless of the page underneath.
        background: editing ? (isLightColor(color) ? 'rgba(0,0,0,0.6)' : 'rgba(255,255,255,0.85)') : 'transparent',
        zIndex: 12,
        pointerEvents: interactive || editing ? 'auto' : 'none',
        cursor: editing ? 'text' : 'move',
      }}
    />
  )
}
