// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it } from 'vitest'
import { bindTextSelection } from './pdfTextSelection'

describe('bindTextSelection', () => {
  it('flags the layer while a drag-select is in progress and cleans up on unbind', () => {
    const layer = document.createElement('div')
    layer.innerHTML = '<span>Hello</span><span>world</span>'
    document.body.append(layer)
    const unbind = bindTextSelection(layer)

    expect(layer.lastElementChild?.className).toBe('endOfContent')
    layer.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(layer.classList.contains('selecting')).toBe(true)
    document.dispatchEvent(new Event('pointerup'))
    expect(layer.classList.contains('selecting')).toBe(false)

    unbind()
    expect(layer.querySelector('.endOfContent')).toBeNull()
    layer.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(layer.classList.contains('selecting')).toBe(false)
    layer.remove()
  })
})
