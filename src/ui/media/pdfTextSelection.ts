// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// Drag-select behaviour for pdf.js text layers, ported from pdfjs-dist's
// web/pdf_viewer.mjs (TextLayerBuilder #bindMouse / #enableGlobalSelectionListener)
// — the core `TextLayer` we use doesn't include it. Without it Chromium resolves
// a drag that strays off a text span (onto a gap, a link or highlight hit-box)
// to the END of the layer, selecting the whole rest of the page. Two fixes:
//  - `selecting` class while dragging → CSS turns off pointer events on the
//    overlay's other children and stretches `.endOfContent` over the layer;
//  - `.endOfContent` is moved right after the selection's moving end, so a gap
//    resolves to "here", not "end of page".

const layers = new Map<HTMLElement, HTMLElement>() // text layer → its endOfContent
let detachGlobal: (() => void) | null = null

function reset(end: HTMLElement, layer: HTMLElement) {
  layer.append(end)
  end.style.width = ''
  end.style.height = ''
  end.style.userSelect = ''
  layer.classList.remove('selecting')
}

function layerOf(el: Element | null): HTMLElement | null {
  for (let p = el; p; p = p.parentElement) if (layers.has(p as HTMLElement)) return p as HTMLElement
  return null
}

function listenGlobally(): () => void {
  const ac = new AbortController()
  const { signal } = ac
  let pointerDown = false
  let prevRange: Range | null = null
  const resetAll = () => layers.forEach(reset)

  document.addEventListener('pointerdown', () => { pointerDown = true }, { signal })
  document.addEventListener('pointerup', () => { pointerDown = false; resetAll() }, { signal })
  window.addEventListener('blur', () => { pointerDown = false; resetAll() }, { signal })
  document.addEventListener('keyup', () => { if (!pointerDown) resetAll() }, { signal })
  document.addEventListener('selectionchange', () => {
    const selection = document.getSelection()
    if (!selection || selection.rangeCount === 0) { resetAll(); return }
    const active = new Set<HTMLElement>()
    for (let i = 0; i < selection.rangeCount; i++) {
      const range = selection.getRangeAt(i)
      for (const layer of layers.keys()) if (range.intersectsNode(layer)) active.add(layer)
    }
    for (const [layer, end] of layers) {
      if (active.has(layer)) layer.classList.add('selecting')
      else reset(end, layer)
    }

    const range = selection.getRangeAt(0)
    const modifyStart = !!prevRange && (
      range.compareBoundaryPoints(Range.END_TO_END, prevRange) === 0 ||
      range.compareBoundaryPoints(Range.START_TO_END, prevRange) === 0)
    let anchor: Node | null = modifyStart ? range.startContainer : range.endContainer
    if (anchor?.nodeType === Node.TEXT_NODE) anchor = anchor.parentNode
    if (anchor && !modifyStart && range.endOffset === 0) {
      do {
        while (anchor && !anchor.previousSibling) anchor = anchor.parentNode
        anchor = anchor?.previousSibling ?? null
      } while (anchor && !anchor.childNodes.length)
    }
    const parent = anchor?.parentElement ?? null
    const layer = layerOf(parent)
    const end = layer && layers.get(layer)
    if (anchor && parent && layer && end) {
      end.style.width = layer.style.width
      end.style.height = layer.style.height
      end.style.userSelect = 'text'
      parent.insertBefore(end, modifyStart ? anchor : anchor.nextSibling)
    }
    prevRange = range.cloneRange()
  }, { signal })

  return () => ac.abort()
}

/** Wire drag-select handling onto a rendered text layer. Call after
 *  `TextLayer.render()` resolves (the end marker must come after the spans). */
export function bindTextSelection(layer: HTMLElement): () => void {
  const end = document.createElement('div')
  end.className = 'endOfContent'
  layer.append(end)
  const onDown = () => layer.classList.add('selecting')
  layer.addEventListener('mousedown', onDown)
  layers.set(layer, end)
  detachGlobal ??= listenGlobally()
  return () => {
    layer.removeEventListener('mousedown', onDown)
    layer.classList.remove('selecting')
    end.remove()
    layers.delete(layer)
    if (layers.size === 0) { detachGlobal?.(); detachGlobal = null }
  }
}
