// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { openLink } from '../../lib/openLink'
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { Components } from 'react-markdown'
import type { Element as HastElement } from 'hast'
import { useNotesApi } from '../../lib/notesBridge'
import { saveNote } from '../../core/notes'
import type { Note } from '../../types'
import { DocRefChip } from './DocRefChip'
import { remarkJnana } from '../../core/markdown/remarkJnana'
import { remarkBreaks } from '../../core/markdown/remarkBreaks'
import { colorAnyTokenRegex, highlightBackground, resolveColor } from '../../core/markdown/colors'
import { getMediaLayout, alignmentTextAlign, mediaRowStyle, mediaWeight, type MediaLayout } from '../../core/mediaLayout'
import {
  AudioEmbed,
  CodeBlock,
  ExternalDocLink,
  ImageEmbed,
  PdfEmbed,
  TableEmbed,
  TimestampButton,
  VideoEmbed,
  WikilinkButton,
  YouTubeEmbed,
} from './NoteEmbeds'
import { WebEmbed } from '../WebEmbed'
import { PluginFence } from '../plugins/PluginFence'
import { NoteEmbedBox } from './NoteEmbedBox'
import MdStyles from './MarkdownLite.module.css'

interface Props {
  content: string
  noteId?: string
  lazy?: boolean
  /** Enables fullscreen expand for PDF and image embeds (use in modal context) */
  fullscreen?: boolean
  /** `${noteId}|${partKey}` of the note-embed boxes enclosing this render (loop/depth guard). */
  embedChain?: string[]
  /** How `![[note]]` embeds render: a full box (note bodies) or a one-line chip. */
  embeds?: 'box' | 'chip'
  /** When set, task-list checkboxes are enabled and call this with their 0-based document-order index. */
  onToggleTask?: (index: number) => void
  /** For text nobody has approved: embeds and images show as their source, so rendering loads nothing. */
  inert?: boolean
}

const NO_CHAIN: string[] = []

const REMARK_PLUGINS = [remarkGfm, remarkJnana, remarkBreaks]

/** Allow the app's custom asset/external schemes through; everything else
 *  (http/https/mailto/…) still goes through react-markdown's own sanitizer. */
function jnanaUrlTransform(url: string): string {
  return /^(jnana-asset|external):/i.test(url) ? url : defaultUrlTransform(url)
}

function hastProperties(node: HastElement | undefined): Record<string, unknown> {
  return (node?.properties ?? {}) as Record<string, unknown>
}

/** Render the raw inner text of a colour/highlight span, recursing into any
 *  nested `[c:…]`/`[h:…]` token (e.g. a highlight wrapped in a text colour) so
 *  it becomes a nested styled span rather than literal text. remarkJnana carries
 *  only the OUTERMOST token, leaving the rest here for this pass. An unsafe
 *  colour value (rejected by resolveColor) is left as its literal token text. */
function renderColorTokens(text: string): ReactNode {
  const re = colorAnyTokenRegex()
  const out: ReactNode[] = []
  let last = 0
  let key = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const resolved = resolveColor(m[2])
    if (resolved) {
      const style = m[1] === 'h'
        ? { backgroundColor: highlightBackground(resolved), borderRadius: '0.2em' }
        : { color: resolved }
      out.push(<span key={key++} style={style}>{renderColorTokens(m[3])}</span>)
    } else {
      out.push(m[0])
    }
    last = m.index + m[0].length
  }
  if (last < text.length) out.push(text.slice(last))
  return out.length === 1 ? out[0] : out
}

const EMPTY_NOTES: Note[] = []

export function MarkdownLite({ content, noteId = '', lazy = true, fullscreen = false, embedChain = NO_CHAIN, embeds = 'chip', onToggleTask, inert = false }: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const toggleRef = useRef(onToggleTask)
  toggleRef.current = onToggleTask
  const tasksOn = !!onToggleTask
  const notes = useNotesApi()?.notes ?? EMPTY_NOTES
  // Read via ref, not directly in the `components` memo's deps below: NotesContext's
  // value object is recreated on every note save app-wide, so any component that
  // reads `notes` straight from context re-renders on every save regardless of
  // memo (React doesn't let memo block a direct context consumer). Keeping `notes`
  // out of the memo's deps means `components`' identity — and so whether
  // react-markdown below has to re-parse — depends only on this card's own props,
  // not on unrelated notes being saved elsewhere. Wikilink found/missing status
  // still reads the latest list whenever this card legitimately re-renders.
  const notesRef = useRef(notes)
  notesRef.current = notes

  const contentRef = useRef(content)
  contentRef.current = content

  // Saved media sizes/alignment — loaded once per note (resize affordances
  // only exist in the live editor, so this never needs to update mid-view).
  // `layoutMap` is a dependency of the `components` memo below, so *replacing*
  // its identity forces react-markdown to re-parse. Two guards keep that
  // re-parse off the common path: (1) skip the fetch entirely for notes with no
  // media token (the majority), and (2) only swap the map when the note actually
  // has saved layout rows — a note with media but no custom sizes stays on the
  // stable initial map and parses exactly once. Without these, every card fired
  // one IPC call and re-parsed a second time on load, media or not.
  const hasMedia = useMemo(() => content.includes('!['), [content])
  const [layoutMap, setLayoutMap] = useState<Map<string, MediaLayout>>(new Map())
  useEffect(() => {
    if (!noteId || !hasMedia) return
    let active = true
    getMediaLayout(noteId)
      .then((map) => { if (active && map.size > 0) setLayoutMap(map) })
      .catch(() => {})
    return () => { active = false }
  }, [noteId, hasMedia])

  const seek = (kind: 'video' | 'audio', index: number, seconds: number) => {
    if (!containerRef.current) return
    const attr = kind === 'video' ? 'data-video-index' : 'data-audio-index'
    const wrapper = containerRef.current.querySelector(`[${attr}="${index}"]`) as HTMLElement | null
    if (!wrapper) return
    const media = wrapper.querySelector(kind) as HTMLMediaElement | null
    if (!media) return
    media.currentTime = seconds
    media.play()
    wrapper.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }

  const components = useMemo(() => {
    // Embeds sharing a line (data-row-keys, from remarkJnana) split its width by
    // saved size — the read-mode twin of the editor's ResizableMediaFrame sizing.
    const img: Components['img'] = (props) => {
      const props_ = hastProperties(props.node)
      const rowKeys = JSON.parse(String(props_['data-row-keys'] ?? '[]')) as string[]
      if (rowKeys.length < 2) return embed(props)
      const total = rowKeys.reduce((sum, k) => sum + mediaWeight(layoutMap.get(k)), 0)
      const weight = mediaWeight(layoutMap.get(String(props_['data-media-key'] ?? '')))
      return <span className={MdStyles.mediaRowItem} style={mediaRowStyle(rowKeys.length, weight, total)}>{embed(props)}</span>
    }

    const embed = ({ alt, src, node }: { alt?: string; src?: string; node?: HastElement }) => {
      const url = src ?? ''
      const mediaKey = String(hastProperties(node)['data-media-key'] ?? '')
      const layout = layoutMap.get(mediaKey)
      // In a card preview (not `fullscreen`) media is passthrough so a click
      // opens the note modal instead of playing/expanding the embed.
      const preview = !fullscreen
      if (alt === 'video') {
        const idx = Number(hastProperties(node)['data-video-index'] ?? 0)
        return <VideoEmbed url={url} videoIndex={idx} lazy={lazy} layout={layout} preview={preview} />
      }
      if (alt === 'audio') {
        const idx = Number(hastProperties(node)['data-audio-index'] ?? 0)
        return <AudioEmbed url={url} audioIndex={idx} noteId={noteId} lazy={lazy} layout={layout} preview={preview} />
      }
      if (alt === 'youtube') return <YouTubeEmbed url={url} lazy={lazy} layout={layout} preview={preview} />
      if (alt === 'pdf') {
        const pdfIdx = Number(hastProperties(node)['data-pdf-index'] ?? 0)
        const appendRef = (token: string) => {
          const note = notesRef.current.find((n) => n.id === noteId)
          if (!note) return
          void saveNote({ ...note, content: `${note.content}\n${token}` })
        }
        return <PdfEmbed url={url} noteId={noteId} lazy={lazy} layout={layout} preview={preview} pdfIndex={pdfIdx} onAppendRef={appendRef} />
      }
      if (alt === 'webpage') return <WebEmbed url={url} lazy={lazy} previewCard={preview} />
      return <ImageEmbed url={url} altText={alt ?? ''} lazy={lazy} fullscreen={fullscreen} layout={layout} preview={preview} />
    }

    // Justify a paragraph when its media has a saved alignment — the read-mode
    // counterpart to the live editor's per-line text-align. Embeds are
    // inline-block (mediaLayoutStyle), so this shifts the whole row without
    // breaking a side-by-side arrangement.
    // A media paragraph of several lines arrives split into line spans
    // (remarkJnana), so the alignment lands on the media's own line via `span`.
    const mediaAlign = (node: HastElement | undefined) => {
      for (const child of node?.children ?? []) {
        if (child.type === 'element' && child.tagName === 'img') {
          const key = String((child.properties ?? {})['data-media-key'] ?? '')
          const aligned = alignmentTextAlign(layoutMap.get(key)?.alignment)
          if (aligned) return aligned
        }
      }
      return undefined
    }
    const p: Components['p'] = ({ node, children }) => {
      const textAlign = mediaAlign(node)
      return <p style={textAlign ? { textAlign } : undefined}>{children}</p>
    }
    // An explicit `[align:…]` on the line (already in `style`) wins.
    const span: Components['span'] = ({ node, children, style }) => {
      const textAlign = style?.textAlign ? undefined : mediaAlign(node)
      return <span style={textAlign ? { ...style, textAlign } : style}>{children}</span>
    }

    const a: Components['a'] = ({ href = '', children }) => {
      if (href.startsWith('external://')) {
        const name = typeof children === 'string' ? children : String(children ?? '')
        return <ExternalDocLink name={name} path={decodeURIComponent(href.replace('external://', ''))} />
      }
      return (
        <a
          href={href}
          className={MdStyles.link}
          onClick={(e) => {
            e.preventDefault()
            void openLink(href, e.currentTarget.textContent ?? '')
          }}
        >
          {children}
        </a>
      )
    }

    const pre: Components['pre'] = (props) => {
      const codeNode = props.node?.children?.[0]
      if (codeNode?.type === 'element' && codeNode.tagName === 'code') {
        const classNames = codeNode.properties?.className
        const langClass = Array.isArray(classNames)
          ? classNames.find((c): c is string => typeof c === 'string' && c.startsWith('language-'))
          : undefined
        const lang = langClass ? langClass.slice('language-'.length) : undefined
        const textNode = codeNode.children?.[0]
        const text = textNode?.type === 'text' ? textNode.value.replace(/\n$/, '') : ''
        // A plugin may claim this fence language and render it as blocks; when
        // none does (or its render fails) this is the plain code block again.
        return <PluginFence lang={lang} source={text} fallback={<CodeBlock code={text} lang={lang} />} />
      }
      return <pre className={MdStyles.pre}>{props.children}</pre>
    }

    const code: Components['code'] = (props) => <code className={MdStyles.inlineCode}>{props.children}</code>

    const wikilink = ({ node }: { node?: HastElement }) => {
      const title = String(hastProperties(node).title ?? '')
      return <WikilinkButton title={title} notes={notesRef.current} allowNavigate={fullscreen} noteId={noteId} />
    }

    const timestamp = ({ node }: { node?: HastElement }) => {
      const props = hastProperties(node)
      const kind: 'video' | 'audio' = props.kind === 'audio' ? 'audio' : 'video'
      const index = Number(props.index ?? 0)
      const time = String(props.time ?? '')
      return <TimestampButton kind={kind} index={index} time={time} onSeek={seek} />
    }

    const docRef = ({ node }: { node?: HastElement }) => {
      const p = hastProperties(node)
      return (
        <DocRefChip
          pdfIndex={Number(p.pdfIndex ?? 0)}
          page={Number(p.page ?? 1)}
          x={Number(p.x ?? 0)}
          y={Number(p.y ?? 0)}
          noteId={noteId}
          content={contentRef.current}
        />
      )
    }

    const color = ({ node }: { node?: HastElement }) => {
      const props = hastProperties(node)
      const inner = renderColorTokens(String(props['data-text'] ?? ''))
      const resolved = resolveColor(String(props['data-color'] ?? ''))
      return resolved ? <span style={{ color: resolved }}>{inner}</span> : <>{inner}</>
    }

    const highlight = ({ node }: { node?: HastElement }) => {
      const props = hastProperties(node)
      const inner = renderColorTokens(String(props['data-text'] ?? ''))
      const resolved = resolveColor(String(props['data-color'] ?? ''))
      return resolved
        ? <span style={{ backgroundColor: highlightBackground(resolved), borderRadius: '0.2em' }}>{inner}</span>
        : <>{inner}</>
    }

    const table = ({ node }: { node?: HastElement }) => {
      const props = hastProperties(node)
      return <TableEmbed csv={String(props.csv ?? '')} metaText={String(props.meta ?? '')} />
    }

    const noteEmbed = ({ node }: { node?: HastElement }) => {
      const props = hastProperties(node)
      const key = String(props['data-media-key'] ?? '')
      const box = (
        <NoteEmbedBox
          inner={String(props.inner ?? '')}
          hostNoteId={noteId}
          chain={embedChain}
          mode={embeds}
          editable={false}
          width={layoutMap.get(key)?.width}
          height={layoutMap.get(key)?.height}
        />
      )
      const rowKeys = JSON.parse(String(props['data-row-keys'] ?? '[]')) as string[]
      if (rowKeys.length < 2) return box
      const total = rowKeys.reduce((sum, k) => sum + mediaWeight(layoutMap.get(k)), 0)
      return <span className={MdStyles.mediaRowItem} style={mediaRowStyle(rowKeys.length, mediaWeight(layoutMap.get(key)), total)}>{box}</span>
    }

    // GFM renders task boxes as disabled inputs; enable them and report their
    // index among this container's own boxes (nested embeds have their own root).
    const input: Components['input'] = (props) => {
      if (props.type !== 'checkbox' || !tasksOn) return <input {...props} />
      return (
        <input
          type="checkbox"
          checked={!!props.checked}
          onChange={(e) => {
            const own = Array.from(containerRef.current?.querySelectorAll<HTMLInputElement>('input[type="checkbox"]') ?? [])
              .filter((el) => el.closest('[data-task-root]') === containerRef.current)
            toggleRef.current?.(own.indexOf(e.currentTarget))
          }}
        />
      )
    }

    const map = {
      img, a, p, span, pre, code, input,
      'jnana-note-embed': noteEmbed,
      'jnana-wikilink': wikilink,
      'jnana-timestamp': timestamp,
      'jnana-doc-ref': docRef,
      'jnana-color': color,
      'jnana-highlight': highlight,
      'jnana-table': table,
    }
    if (inert) {
      // Everything that would load something becomes its own source, as text.
      Object.assign(map, {
        img: ({ alt, src }: { alt?: string; src?: string }) => <span>[{alt || 'image'}] {src}</span>,
        pre: (props: { children?: ReactNode }) => <pre className={MdStyles.pre}>{props.children}</pre>,
        'jnana-note-embed': ({ node }: { node?: HastElement }) => <span>![[{String(hastProperties(node).inner ?? '')}]]</span>,
        'jnana-table': ({ node }: { node?: HastElement }) => <pre className={MdStyles.pre}>{String(hastProperties(node).csv ?? '')}</pre>,
        'jnana-doc-ref': () => <span>[PDF reference]</span>,
      })
    }
    return map as Components
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lazy, fullscreen, noteId, layoutMap, embedChain, embeds, tasksOn, inert])

  return (
    <div ref={containerRef} className={MdStyles.root} data-fx-solid data-task-root="">
      <MemoizedMarkdown content={content} components={components} />
    </div>
  )
}

/** Split out so MarkdownLite re-rendering (e.g. forced by NotesContext changing on
 *  every save — see the note above) doesn't force a full react-markdown re-parse
 *  unless `content`/`components` actually changed for *this* card. */
const MemoizedMarkdown = memo(function MemoizedMarkdown({
  content,
  components,
}: {
  content: string
  components: Components
}) {
  return (
    <ReactMarkdown remarkPlugins={REMARK_PLUGINS} urlTransform={jnanaUrlTransform} components={components}>
      {content}
    </ReactMarkdown>
  )
})
