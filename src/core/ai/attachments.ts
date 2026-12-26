// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

// src/core/ai/attachments.ts
//
// Turning user-picked files into something the chat model can consume. We pick
// files via the native dialog, copy them into the assets dir (so they persist
// with the conversation), then resolve each to the right modality at send time:
//   image   → native vision block (base64) when the model supports vision
//   document→ extracted plain text (pdf.js for PDFs) — robust across every model
//   note    → its text, plus the text of any PDFs it embeds
//   audio   → transcript (existing transcription backend)

import { open } from '@tauri-apps/plugin-dialog'
import { importFile, getLinks, uploadAsset } from '../notes'
import { loadImageForVision } from '../media/visionImages'
import { assetText } from '../media'
import { noteMedia } from '../../lib/noteTypes'
import { transcribeAudio } from './rag'
import { isVisionModel } from './capabilities'
import { pagesForQuestion, shareRoundRobin } from './pdfPages'
import type { ChatTurn } from './provider'
import type { Note } from '../../types'

export type AttachmentKind = 'image' | 'document' | 'audio' | 'other' | 'note'

/** Something attached to a chat message; persisted in the conversation for re-render.
 *  Files carry `filename`/`ext`/`mime`; Jnana notes carry `noteId` (+ thread opts). */
export interface ChatAttachment {
  /** Stable key — the asset filename for files, `note:<id>` for notes. */
  id: string
  kind: AttachmentKind
  /** Display name (file name or note title). */
  name: string
  // ── file attachments ──
  filename?: string
  ext?: string
  mime?: string
  // ── note attachments ──
  noteId?: string
  /** The note links to other notes (so a "thread" is available). */
  hasThread?: boolean
  /** How many notes are in the thread (direct links, both directions). */
  threadCount?: number
  /** Include the note's linked notes (its thread) when sending. */
  includeThread?: boolean
}

const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'svg']
const DOC_EXTS = ['pdf', 'doc', 'docx', 'odt', 'rtf', 'txt', 'md', 'csv', 'pptx', 'ppt', 'epub']
const AUDIO_EXTS = ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'oga', 'opus', 'webm']

const MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml',
  pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac',
  flac: 'audio/flac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', webm: 'audio/webm',
}

const extOf = (p: string) => (p.split('.').pop() ?? '').toLowerCase()
const baseOf = (p: string) => p.split(/[\\/]/).pop() ?? p

function kindFor(ext: string): AttachmentKind {
  if (IMAGE_EXTS.includes(ext)) return 'image'
  if (AUDIO_EXTS.includes(ext)) return 'audio'
  if (DOC_EXTS.includes(ext)) return 'document'
  return 'other'
}

const mimeFor = (ext: string) => MIME[ext] ?? 'application/octet-stream'
const extForMime = (mime: string) => Object.keys(MIME).find((k) => MIME[k] === mime) ?? ''

/** Open the native file picker and import the chosen files into the assets dir. */
export async function pickAttachments(): Promise<ChatAttachment[]> {
  const selected = await open({
    multiple: true,
    // The first filter is the one the OS dialog starts on — a documents-only
    // filter there hid every image, so lead with everything we can use.
    filters: [
      { name: 'Supported files', extensions: [...IMAGE_EXTS, ...DOC_EXTS, ...AUDIO_EXTS] },
      { name: 'Images', extensions: IMAGE_EXTS },
      { name: 'Documents', extensions: DOC_EXTS },
      { name: 'Audio', extensions: AUDIO_EXTS },
      { name: 'All files', extensions: ['*'] },
    ],
  })
  if (!selected) return []
  const paths = Array.isArray(selected) ? selected : [selected]
  const out: ChatAttachment[] = []
  for (const p of paths) out.push(await attachmentFromPath(p))
  return out
}

/** A file on disk (picked or dropped) → copied into assets as an attachment. */
export async function attachmentFromPath(path: string): Promise<ChatAttachment> {
  const filename = await importFile(path)
  const ext = extOf(path)
  return { id: filename, filename, name: baseOf(path), ext, mime: mimeFor(ext), kind: kindFor(ext) }
}

/** A file that is already in the assets folder. Copies nothing. */
export function attachmentFromAsset(filename: string, name: string): ChatAttachment {
  const ext = extOf(filename)
  return { id: filename, filename, name, ext, mime: mimeFor(ext), kind: kindFor(ext) }
}

/** A pasted file (e.g. a clipboard screenshot) → uploaded into assets as an
 *  attachment. Bytes go over the raw IPC body (uploadAsset), never as JSON. */
export async function attachmentFromFile(file: File): Promise<ChatAttachment> {
  const ext = extOf(file.name) || extForMime(file.type) || 'bin'
  const filename = await uploadAsset(new Uint8Array(await file.arrayBuffer()), ext)
  const name = file.name && file.name !== 'image.png' ? file.name : `Pasted image.${ext}`
  return { id: filename, filename, name, ext, mime: file.type || mimeFor(ext), kind: kindFor(ext) }
}

/** Build a note attachment, detecting whether the note has a thread (linked
 *  notes). When it does, the thread is included by default — attaching a note
 *  usually means "use this note and what it links to". Toggle it off per chip. */
export async function makeNoteAttachment(note: Note): Promise<ChatAttachment> {
  let threadCount = 0
  try {
    threadCount = (await getLinks(note.id)).length
  } catch {
    /* links unavailable — treat as no thread */
  }
  const hasThread = threadCount > 0
  return {
    id: `note:${note.id}`,
    kind: 'note',
    name: note.title?.trim() || 'Untitled',
    noteId: note.id,
    hasThread,
    threadCount,
    includeThread: hasThread,
  }
}

/** A note's text plus the text of the PDFs it embeds: the embed is only a link,
 *  so without this the model never sees the PDF. A PDF that can't be read is
 *  reported, and the note still goes. */
async function withPdfText(note: Note, warnings: string[]): Promise<string> {
  let out = note.content.trim()
  for (const m of noteMedia(note)) {
    if (m.kind !== 'pdf' || m.source !== 'asset') continue
    try {
      const txt = (await assetText(m.target)).trim()
      out += `\n\n[PDF: ${m.label}]\n${txt || '(no extractable text: likely a scanned PDF)'}`
    } catch (e) {
      warnings.push(`Couldn't read the PDF "${m.label}" in "${note.title || 'Untitled'}": ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  return out
}

interface PdfSource {
  filename: string
  label: string
  /** Sent with this message (not earlier in the chat). */
  fresh: boolean
}

/** The PDFs in these attachments: attached directly, or embedded in an attached note. */
function pdfSources(attachments: ChatAttachment[], notes: Note[], fresh: boolean): PdfSource[] {
  const out: PdfSource[] = []
  for (const a of attachments) {
    if (a.kind === 'document' && a.filename && a.ext === 'pdf') out.push({ filename: a.filename, label: a.name, fresh })
    const note = a.kind === 'note' ? notes.find((n) => n.id === a.noteId) : undefined
    for (const m of note ? noteMedia(note) : []) {
      if (m.kind === 'pdf' && m.source === 'asset') out.push({ filename: m.target, label: m.label, fresh })
    }
  }
  return out
}

/** Render the pages `question` needs from each PDF (see pdfPages.ts), at most `cap`
 *  in all, shared fairly between PDFs. A PDF that won't open gives no pages. */
async function pdfPageImages(question: string, sources: PdfSource[], cap: number) {
  const out: { url: string; caption: string }[] = []
  if (cap <= 0 || sources.length === 0) return out
  const { extractPdfPages } = await import('../media/pdfText')
  const { renderPdfPagesForVision } = await import('../media/visionImages')
  const ranked = await Promise.all(
    sources.map((s) => extractPdfPages(s.filename).then((pages) => pagesForQuestion(question, pages, s.fresh), () => [])),
  )
  const shares = shareRoundRobin(ranked, cap)
  for (let i = 0; i < sources.length; i++) {
    const pages = [...shares[i]].sort((a, b) => a - b)
    const urls = await renderPdfPagesForVision(sources[i].filename, pages)
    urls.forEach((url, k) => out.push({ url, caption: `${sources[i].label}, page ${pages[k]}` }))
  }
  return out
}

export interface UserTurnOptions {
  /** Most PDF pages sent as images (vision models only); 0 sends PDFs as text only. */
  pdfPageCap?: number
  /** Attachments from earlier messages: their PDFs give page images only when the
   *  question names a page, figure or table (their text was sent back then). */
  earlier?: ChatAttachment[]
}

/**
 * Resolve a user message + its attachments into a chat turn for `model`:
 * images become vision blocks (when supported), documents/audio become text
 * folded into the message, and PDF pages the question needs go as images too.
 * Returns warnings for anything that couldn't be used.
 */
export async function buildUserTurn(
  text: string,
  attachments: ChatAttachment[],
  model: string,
  notes: Note[] = [],
  { pdfPageCap = 10, earlier = [] }: UserTurnOptions = {},
): Promise<{ turn: ChatTurn; warnings: string[] }> {
  const images: string[] = []
  const warnings: string[] = []
  const vision = isVisionModel(model)
  let extra = ''

  for (const a of attachments) {
    try {
      if (a.kind === 'image' && a.filename) {
        if (!vision) {
          warnings.push(
            `"${a.name}" wasn't sent: ${model || 'this model'} isn't set to receive images. If it supports them, turn on Attach → "Send images to this model".`,
          )
          continue
        }
        // Loaded over the asset host and downscaled (not bytes-over-IPC).
        const url = await loadImageForVision(a.filename)
        if (url) images.push(url)
        else warnings.push(`"${a.name}" couldn't be read as an image — skipped.`)
      } else if (a.kind === 'document' && a.filename) {
        const txt = (await assetText(a.filename)).trim()
        extra += `\n\n--- Attached document: ${a.name} ---\n${txt || '(no extractable text)'}`
        if (!txt && a.ext === 'pdf' && !vision) {
          warnings.push(`"${a.name}" has no text layer (a scan?), and ${model || 'this model'} isn't set to receive images, so the AI can't read it.`)
        }
      } else if (a.kind === 'audio' && a.filename) {
        const txt = (await transcribeAudio(a.filename)).trim()
        extra += `\n\n--- Transcript of ${a.name} ---\n${txt || '(empty transcript)'}`
      } else if (a.kind === 'note' && a.noteId) {
        const note = notes.find((n) => n.id === a.noteId)
        if (!note) {
          warnings.push(`Note "${a.name}" wasn't found — skipped.`)
          continue
        }
        extra += `\n\n--- Note: ${note.title || 'Untitled'} ---\n${await withPdfText(note, warnings)}`
        if (a.includeThread) {
          const MAX_THREAD_NOTES = 20
          const MAX_LINKED_CHARS = 8000
          const linkedIds = (await getLinks(note.id)).slice(0, MAX_THREAD_NOTES)
          let folded = 0
          for (const id of linkedIds) {
            const linked = notes.find((n) => n.id === id)
            if (!linked) continue
            const body = await withPdfText(linked, warnings)
            const clipped = body.length > MAX_LINKED_CHARS ? `${body.slice(0, MAX_LINKED_CHARS)}…` : body
            extra += `\n\n--- Linked note: ${linked.title || 'Untitled'} ---\n${clipped}`
            folded++
          }
          if (folded === 0) {
            warnings.push(`"${a.name}" has no resolvable linked notes — sent the note alone.`)
          }
        }
      } else {
        warnings.push(`"${a.name}" isn't a supported attachment type — skipped.`)
      }
    } catch (e) {
      warnings.push(`Couldn't process "${a.name}": ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  if (vision) {
    const seen = new Set<string>()
    const sources = [...pdfSources(attachments, notes, true), ...pdfSources(earlier, notes, false)].filter(
      (s) => !seen.has(s.filename) && seen.add(s.filename),
    )
    const pages = await pdfPageImages(text, sources, pdfPageCap)
    if (pages.length) {
      const list = pages.map((p, k) => `Image ${images.length + k + 1}: ${p.caption}`).join('\n')
      extra += `\n\n--- PDF pages attached as images ---\n${list}`
      images.push(...pages.map((p) => p.url))
    }
  }

  const turn: ChatTurn = {
    role: 'user',
    content: `${text}${extra}`.trim(),
    images: images.length ? images : undefined,
  }
  return { turn, warnings }
}
