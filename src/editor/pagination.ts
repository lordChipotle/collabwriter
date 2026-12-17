// Shows the script as real pages while you write. The layout itself comes from
// paginate(); this plugin turns its page breaks into decorations: a gap between
// sheets with the next page's number, and — when dialogue runs across a page —
// the (MORE) and (CONT'D) markers a printed script would carry.

import { type EditorState, Plugin } from 'prosemirror-state'
import { type Node as PMNode } from 'prosemirror-model'
import { Decoration, DecorationSet } from 'prosemirror-view'
import { KINDS } from './kinds'
import { paginationKey } from './keys'
import { type MeasuredBlock, type PageBreak, type Pagination, paginate } from './paginate'
import { kindOf, lineText } from './schema'
import { wrapText } from './wrap'

export interface PaginationState {
  pagination: Pagination
  blocks: MeasuredBlock[]
  /** Document position of each top-level line. */
  positions: number[]
  decorations: DecorationSet
}

// Lines are immutable and reused between edits, so measuring is cached per
// node: after a keystroke only the line that changed is wrapped again.
const measured = new WeakMap<PMNode, MeasuredBlock>()

export function measureNode(node: PMNode): MeasuredBlock {
  let m = measured.get(node)
  if (!m) {
    const kind = kindOf(node)
    const text = lineText(node)
    m = { kind, text, lines: wrapText(text, KINDS[kind].width) }
    measured.set(node, m)
  }
  return m
}

const el = (className: string, text?: string): HTMLElement => {
  const node = document.createElement('span')
  node.className = className
  if (text) node.textContent = text
  return node
}

function pageBreakDom(br: PageBreak): HTMLElement {
  const dom = el('pb')
  dom.contentEditable = 'false'
  dom.setAttribute('aria-hidden', 'true')
  if (br.more) dom.appendChild(el('pb-row', '(MORE)'))
  if (br.filler > 0) {
    const fill = el('pb-fill')
    fill.style.height = `${br.filler}em`
    dom.appendChild(fill)
  }
  dom.appendChild(el('pb-margin'))
  dom.appendChild(el('pb-gap'))
  const top = el('pb-margin')
  top.appendChild(el('pb-num', `${br.page}.`))
  dom.appendChild(top)
  if (br.contd) dom.appendChild(el('pb-row', br.contd))
  return dom
}

function endFillerDom(rows: number): HTMLElement {
  const dom = el('pb-end')
  dom.contentEditable = 'false'
  dom.setAttribute('aria-hidden', 'true')
  dom.style.height = `${rows}em`
  return dom
}

function build(doc: PMNode): PaginationState {
  const blocks: MeasuredBlock[] = []
  const positions: number[] = []
  doc.forEach((node, pos) => {
    blocks.push(measureNode(node))
    positions.push(pos)
  })
  const pagination = paginate(blocks)
  const decos: Decoration[] = []

  for (const br of pagination.breaks) {
    const blockPos = positions[br.block]
    const key = `pb:${br.page}:${br.filler}:${br.more ? 1 : 0}:${br.contd ?? ''}`
    if (br.line === 0) {
      decos.push(Decoration.widget(blockPos, () => pageBreakDom(br), { side: -1, key, ignoreSelection: true }))
      // The first element on a page does not carry its usual space above.
      decos.push(Decoration.node(blockPos, blockPos + doc.child(br.block).nodeSize, { class: 'pg-top' }))
    } else {
      const offset = blocks[br.block].lines[br.line][0]
      decos.push(Decoration.widget(blockPos + 1 + offset, () => pageBreakDom(br), { side: -1, key, ignoreSelection: true }))
    }
  }

  // Pad the last page so every sheet is a full page tall.
  const lastRows = pagination.pages[pagination.pages.length - 1].rows
  const rest = Math.max(0, pagination.linesPerPage - lastRows)
  decos.push(Decoration.widget(doc.content.size, () => endFillerDom(rest), { side: 1, key: `end:${rest}`, ignoreSelection: true }))

  return { pagination, blocks, positions, decorations: DecorationSet.create(doc, decos) }
}

export function paginationPlugin(): Plugin<PaginationState> {
  return new Plugin<PaginationState>({
    key: paginationKey,
    state: {
      init: (_config, state) => build(state.doc),
      apply: (tr, value) => (tr.docChanged ? build(tr.doc) : value),
    },
    props: {
      decorations: (state) => paginationKey.getState(state)?.decorations,
    },
  })
}

export const getPagination = (state: EditorState): PaginationState | undefined => paginationKey.getState(state)

/** The page (1-based) the given document position is on. */
export function pageAt(state: EditorState, pos: number): number {
  const p = getPagination(state)
  if (!p) return 1
  const $pos = state.doc.resolve(Math.max(0, Math.min(pos, state.doc.content.size)))
  const index = Math.min($pos.index(0), p.blocks.length - 1)
  let page = p.pagination.blockPage[index] ?? 1
  // A line that is split across pages: work out which side of the break we are on.
  if ($pos.depth >= 1) {
    for (const br of p.pagination.breaks) {
      if (br.block === index && br.line > 0 && $pos.parentOffset >= p.blocks[index].lines[br.line][0]) page = br.page
    }
  }
  return page
}
