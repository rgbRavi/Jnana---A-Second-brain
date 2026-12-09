// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, expect, it, vi } from 'vitest'
import { render } from '@testing-library/react'
import { useRef } from 'react'
import { useCtrlWheelZoom } from './useCtrlWheelZoom'

function Box({ onZoom, enabled }: { onZoom: (f: number) => void; enabled?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useCtrlWheelZoom(ref, onZoom, enabled)
  return <div ref={ref} data-testid="box" />
}

const wheel = (ctrlKey: boolean, deltaY: number) =>
  new WheelEvent('wheel', { ctrlKey, deltaY, bubbles: true, cancelable: true })

describe('useCtrlWheelZoom', () => {
  it('zooms in on ctrl+wheel up, out on down, and swallows the event', () => {
    const onZoom = vi.fn()
    const { getByTestId } = render(<Box onZoom={onZoom} />)
    const up = wheel(true, -100)
    getByTestId('box').dispatchEvent(up)
    getByTestId('box').dispatchEvent(wheel(true, 100))
    expect(onZoom.mock.calls[0][0]).toBeGreaterThan(1)
    expect(onZoom.mock.calls[1][0]).toBeLessThan(1)
    expect(up.defaultPrevented).toBe(true)
  })

  it('ignores plain wheel (normal scrolling) and does nothing when disabled', () => {
    const onZoom = vi.fn()
    const { getByTestId, rerender } = render(<Box onZoom={onZoom} />)
    const plain = wheel(false, 100)
    getByTestId('box').dispatchEvent(plain)
    expect(plain.defaultPrevented).toBe(false)
    rerender(<Box onZoom={onZoom} enabled={false} />)
    getByTestId('box').dispatchEvent(wheel(true, 100))
    expect(onZoom).not.toHaveBeenCalled()
  })
})
