// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (c) 2026 Jnana Project

import { describe, it, expect } from 'vitest'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import { visit } from 'unist-util-visit'
import type { Root } from 'mdast'
import { remarkJnana } from './remarkJnana'

function parse(markdown: string): Root {
  const processor = unified().use(remarkParse).use(remarkJnana)
  const tree = processor.parse(markdown)
  return processor.runSync(tree) as Root
}

function findAll(tree: Root, type: string) {
  const found: any[] = []
  visit(tree, type, (node) => {
    found.push(node)
  })
  return found
}

describe('remarkJnana', () => {
  describe('media indexing', () => {
    it('indexes video and audio embeds independently, in document order', () => {
      const tree = parse(
        '![video](jnana-asset://a.mp4)\n\n![audio](jnana-asset://b.mp3)\n\n![video](jnana-asset://c.mp4)',
      )
      const images = findAll(tree, 'image')
      expect(images).toHaveLength(3)
      expect(images[0].data.hProperties['data-video-index']).toBe(0)
      expect(images[1].data.hProperties['data-audio-index']).toBe(0)
      expect(images[2].data.hProperties['data-video-index']).toBe(1)
    })

    it('does not index a plain image (non-video/audio alt)', () => {
      const tree = parse('![my photo](jnana-asset://a.png)')
      const [image] = findAll(tree, 'image')
      expect(image.data?.hProperties?.['data-video-index']).toBeUndefined()
      expect(image.data?.hProperties?.['data-audio-index']).toBeUndefined()
    })

    it('assigns data-pdf-index in document order', () => {
      const tree = parse('![pdf](jnana-asset://a.pdf)\n\n![pdf](jnana-asset://b.pdf)')
      const idxs: unknown[] = []
      visit(tree, 'image', (n: any) => idxs.push(n.data?.hProperties?.['data-pdf-index']))
      expect(idxs).toEqual([0, 1])
    })
  })

  describe('media key derivation', () => {
    it('keys every media node by url + document-order occurrence ordinal, regardless of alt type', () => {
      const tree = parse(
        '![my photo](jnana-asset://a.png)\n\n![video](jnana-asset://b.mp4)\n\n![audio](jnana-asset://c.mp3)',
      )
      const images = findAll(tree, 'image')
      expect(images.map((n) => n.data.hProperties['data-media-key'])).toEqual([
        'jnana-asset://a.png#0',
        'jnana-asset://b.mp4#0',
        'jnana-asset://c.mp3#0',
      ])
    })

    it('gives duplicate embeds of the same file independent, incrementing keys', () => {
      const tree = parse('![a](jnana-asset://dup.png)\n\n![b](jnana-asset://dup.png)')
      const images = findAll(tree, 'image')
      expect(images.map((n) => n.data.hProperties['data-media-key'])).toEqual([
        'jnana-asset://dup.png#0',
        'jnana-asset://dup.png#1',
      ])
    })
  })

  describe('wikilinks', () => {
    it('converts [[Title]] into a jnana-wikilink node', () => {
      const tree = parse('See [[My Note]] for details.')
      const [link] = findAll(tree, 'jnana-wikilink')
      expect(link.data.hProperties.title).toBe('My Note')
    })

    it('drops an empty [[ ]] (leaves it as literal text)', () => {
      const tree = parse('Empty: [[ ]] here')
      expect(findAll(tree, 'jnana-wikilink')).toHaveLength(0)
      const [text] = findAll(tree, 'text')
      expect(text.value).toContain('[[ ]]')
    })

    it('a wikilink wrapping a timestamp-shaped title wins over the bare-timestamp pattern', () => {
      const tree = parse('[[00:05]]')
      const links = findAll(tree, 'jnana-wikilink')
      const timestamps = findAll(tree, 'jnana-timestamp')
      expect(links).toHaveLength(1)
      expect(links[0].data.hProperties.title).toBe('00:05')
      expect(timestamps).toHaveLength(0)
    })
  })

  describe('timestamps', () => {
    it('converts an indexed video timestamp', () => {
      const tree = parse('Watch at [V2::01:23:45]')
      const [ts] = findAll(tree, 'jnana-timestamp')
      expect(ts.data.hProperties).toEqual({ kind: 'video', index: 2, time: '01:23:45' })
    })

    it('converts an indexed audio timestamp', () => {
      const tree = parse('Listen at [A1::00:05:30]')
      const [ts] = findAll(tree, 'jnana-timestamp')
      expect(ts.data.hProperties).toEqual({ kind: 'audio', index: 1, time: '00:05:30' })
    })

    it('converts a bare timestamp to a video/index-0 token', () => {
      const tree = parse('Jump to [05:12]')
      const [ts] = findAll(tree, 'jnana-timestamp')
      expect(ts.data.hProperties).toEqual({ kind: 'video', index: 0, time: '05:12' })
    })

    it('converts [D0::p4@x,y] to a jnana-doc-ref node', () => {
      const tree = parse('ref [D0::p4@0.42,0.68] end')
      let found: any = null
      visit(tree, 'jnana-doc-ref', (n: any) => { found = n })
      expect(found?.data?.hProperties).toEqual({ pdfIndex: 0, page: 4, x: 0.42, y: 0.68 })
    })
  })

  describe('code is left literal', () => {
    it('does not transform tokens inside inline code', () => {
      const tree = parse('Use `[[Not a link]]` literally')
      expect(findAll(tree, 'jnana-wikilink')).toHaveLength(0)
      const [code] = findAll(tree, 'inlineCode')
      expect(code.value).toBe('[[Not a link]]')
    })

    it('does not transform tokens inside a fenced code block', () => {
      const tree = parse('```\n[V0::01:23:45]\n```')
      expect(findAll(tree, 'jnana-timestamp')).toHaveLength(0)
      const [code] = findAll(tree, 'code')
      expect(code.value).toBe('[V0::01:23:45]')
    })
  })
})

describe('remarkJnana block markers', () => {
  const texts = (md: string) => findAll(parse(md), 'text').map((n) => n.value)

  it('strips a trailing ^id from a paragraph', () => {
    expect(texts('hello ^ab12')).toEqual(['hello'])
  })

  it('strips a marker at the end of any line of a paragraph', () => {
    expect(texts('one ^a1\ntwo')).toEqual(['one\ntwo'])
  })

  it('drops an own-line marker after a list, keeping the list', () => {
    const tree = parse('- a\n^lst')
    expect(findAll(tree, 'listItem')).toHaveLength(1)
    expect(findAll(tree, 'text').map((n) => n.value)).toEqual(['a'])
  })

  it('drops a paragraph that is only a marker', () => {
    const tree = parse('para\n\n^id-1')
    expect(findAll(tree, 'paragraph')).toHaveLength(1)
  })

  it('drops an own-line marker that GFM absorbed as a last table row', () => {
    const rows = (md: string) => {
      const p = unified().use(remarkParse).use(remarkGfm).use(remarkJnana)
      return findAll(p.runSync(p.parse(md)) as Root, 'tableRow')
    }
    expect(rows('| a | b |\n|---|---|\n| 1 | 2 |\n^tbl')).toHaveLength(2)
    expect(rows('| a | b |\n|---|---|\n| 1 | 2 |')).toHaveLength(2)
    expect(rows('| a | b |\n|---|---|\n| 1 | 2 |\n| ^x | 2 |')).toHaveLength(3)
  })

  it('leaves inline code and mid-line carets alone', () => {
    expect(findAll(parse('`x ^ab12`'), 'inlineCode')[0].value).toBe('x ^ab12')
    expect(texts('a ^b c')).toEqual(['a ^b c'])
  })
})

describe('remarkJnana media rows', () => {
  const md = '![a](jnana-asset://a.png)![b](jnana-asset://b.png)\ntext under\n\n![c](jnana-asset://c.png)'
  it('tags embeds sharing a line with their row-mates media keys', () => {
    const imgs = findAll(parse(md), 'image')
    const row = JSON.stringify(['jnana-asset://a.png#0', 'jnana-asset://b.png#0'])
    expect(imgs.map((i) => i.data.hProperties['data-row-keys'])).toEqual([row, row, undefined])
  })
  it('splits a multi-line media paragraph into line spans so alignment stays on its line', () => {
    const [first] = findAll(parse(md), 'paragraph')
    expect(first.children.map((c: any) => c.type)).toEqual(['jnana-line', 'jnana-line'])
    expect(first.children[1].children[0].value).toBe('text under')
  })
})

describe('remarkJnana note embeds', () => {
  it('turns ![[Bio#Cells]] into one jnana-note-embed, not a wikilink', () => {
    const tree = parse('![[Bio#Cells]]')
    const embeds = findAll(tree, 'jnana-note-embed')
    expect(embeds).toHaveLength(1)
    expect(embeds[0].data.hProperties).toEqual({ inner: 'Bio#Cells', 'data-media-key': '[[Bio#Cells]]#0' })
    expect(findAll(tree, 'jnana-wikilink')).toHaveLength(0)
  })

  it('groups embeds and images on one line into a row, with per-key ordinals', () => {
    const tree = parse('![[Bio]] ![a](u.png) ![[Bio]]')
    const embeds = findAll(tree, 'jnana-note-embed')
    expect(embeds.map((e) => e.data.hProperties['data-media-key'])).toEqual(['[[Bio]]#0', '[[Bio]]#1'])
    const img = findAll(tree, 'image')[0]
    const expected = JSON.stringify(['[[Bio]]#0', 'u.png#0', '[[Bio]]#1'])
    // document order of keys follows the line; all three share the same row list
    const keys = [...embeds, img].map((n) => JSON.parse(n.data.hProperties['data-row-keys']))
    expect(keys.every((k) => k.length === 3)).toBe(true)
    expect(JSON.stringify(keys[0])).toBe(expected)
  })

  it('does not embed inside code', () => {
    expect(findAll(parse('`![[Bio]]`'), 'jnana-note-embed')).toHaveLength(0)
    expect(findAll(parse('```\n![[Bio]]\n```'), 'jnana-note-embed')).toHaveLength(0)
  })
})
