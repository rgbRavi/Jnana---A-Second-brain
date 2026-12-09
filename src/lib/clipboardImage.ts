// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { readImage } from '@tauri-apps/plugin-clipboard-manager'

/** PNG-encode raw RGBA via a canvas (fallback path for the Tauri clipboard image). */
async function rgbaToPng(rgba: Uint8Array, width: number, height: number): Promise<Uint8Array> {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0)
  const blob: Blob = await new Promise((res, rej) =>
    canvas.toBlob((b) => (b ? res(b) : rej(new Error('toBlob failed'))), 'image/png'),
  )
  return new Uint8Array(await blob.arrayBuffer())
}

/** Read an image off the clipboard as PNG bytes via the Tauri plugin (RGBA → PNG).
 *  Not `navigator.clipboard.read()`: the WebView shows every user a "wants to see your
 *  clipboard" permission prompt for it, while the plugin is granted by the capability file. */
export async function readClipboardImage(): Promise<Uint8Array | null> {
  try {
    const img = await readImage()
    const { width, height } = await img.size()
    return await rgbaToPng(new Uint8Array(await img.rgba()), width, height)
  } catch {
    return null
  }
}

/** Re-encode a non-PNG image: PNG is the only image type every clipboard accepts. */
async function toPng(blob: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(blob)
  const canvas = document.createElement('canvas')
  canvas.width = bitmap.width
  canvas.height = bitmap.height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas unavailable')
  ctx.drawImage(bitmap, 0, 0)
  bitmap.close()
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((out) => (out ? resolve(out) : reject(new Error('could not encode PNG'))), 'image/png'),
  )
}

/** Copy the image at `src` (a loadable URL) to the clipboard as PNG. */
export async function copyImage(src: string): Promise<void> {
  const res = await fetch(src)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const blob = await res.blob()
  const png = blob.type === 'image/png' ? blob : await toPng(blob)
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
}
