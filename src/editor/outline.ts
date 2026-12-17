// Everything the app's chrome shows about the script: the scene list, counts,
// and what the toolbar should reflect for the current cursor position.

import { type EditorState, TextSelection } from 'prosemirror-state'
import { type EditorView } from 'prosemirror-view'
import { describeIntent, enterIntent, tabIntent } from './commands'
import { type Kind } from './kinds'
import { formatEighths } from './paginate'
import { getPagination, pageAt } from './pagination'
import { kindOf, schema } from './schema'

export interface SceneEntry {
  pos: number
  number: number
  heading: string
  page: number
  /** Length in pages, in eighths ("1 3/8"). */
  length: string
}

export interface Outline {
  scenes: SceneEntry[]
  pages: number
  words: number
}

export function computeOutline(state: EditorState): Outline {
  const p = getPagination(state)
  if (!p) return { scenes: [], pages: 1, words: 0 }
  const { pagination, blocks, positions } = p
  const L = pagination.linesPerPage
  const lineOf = (i: number) => (pagination.blockPage[i] - 1) * L + pagination.blockRow[i]
  const endLine = (pagination.pages.length - 1) * L + pagination.pages[pagination.pages.length - 1].rows

  const scenes: SceneEntry[] = []
  const starts: number[] = []
  let words = 0
  blocks.forEach((block, i) => {
    const text = block.text.trim()
    if (text) words += text.split(/\s+/).length
    if (block.kind === 'scene') {
      starts.push(lineOf(i))
      scenes.push({
        pos: positions[i],
        number: scenes.length + 1,
        heading: text.toUpperCase() || 'UNTITLED SCENE',
        page: pagination.blockPage[i],
        length: '',
      })
    }
  })
  scenes.forEach((scene, i) => {
    scene.length = formatEighths((i + 1 < starts.length ? starts[i + 1] : endLine) - starts[i], L)
  })
  return { scenes, pages: pagination.pages.length, words }
}

export interface CursorInfo {
  /** Element type at the cursor, or null when the selection spans several types. */
  kind: Kind | null
  bold: boolean
  italic: boolean
  underline: boolean
  page: number
  pages: number
  /** Position of the scene heading the cursor is under. */
  scenePos: number | null
  enterHint: string | null
  tabHint: string | null
}

export function computeCursorInfo(state: EditorState): CursorInfo {
  const { selection, doc } = state
  const { $from, $to, from, to, empty } = selection
  const p = getPagination(state)

  let kind: Kind | null = null
  let mixed = false
  doc.nodesBetween(from, to, (node) => {
    if (node.type !== schema.nodes.line) return true
    const k = kindOf(node)
    if (kind === null) kind = k
    else if (kind !== k) mixed = true
    return false
  })

  const active = (name: 'bold' | 'italic' | 'underline') => {
    const type = schema.marks[name]
    if (empty) return !!type.isInSet(state.storedMarks || $from.marks())
    return doc.rangeHasMark(from, to, type)
  }

  let scenePos: number | null = null
  if (p) {
    for (let i = Math.min($from.index(0), p.blocks.length - 1); i >= 0; i--) {
      if (p.blocks[i].kind === 'scene') {
        scenePos = p.positions[i]
        break
      }
    }
  }

  const single = $from.sameParent($to)
  return {
    kind: mixed ? null : kind,
    bold: active('bold'),
    italic: active('italic'),
    underline: active('underline'),
    page: pageAt(state, selection.head),
    pages: p?.pagination.pages.length ?? 1,
    scenePos,
    enterHint: single ? describeIntent(enterIntent(state)) : null,
    tabHint: single ? describeIntent(tabIntent(state)) : null,
  }
}

/** Moves the cursor to a line and scrolls it near the top of the viewport. */
export function jumpTo(view: EditorView, pos: number): void {
  const { doc } = view.state
  const target = Math.max(0, Math.min(pos, doc.content.size))
  const selection = TextSelection.near(doc.resolve(Math.min(target + 1, doc.content.size)))
  view.dispatch(view.state.tr.setSelection(selection))
  const dom = view.nodeDOM(target)
  if (dom instanceof HTMLElement) dom.scrollIntoView({ block: 'start', behavior: 'smooth' })
  view.focus()
}

/**
 * Moves the scene whose heading is at `fromPos` (the heading and everything up
 * to the next heading) so that it sits before the line at `beforePos`, or at
 * the end of the script when `beforePos` is null.
 */
export function moveScene(view: EditorView, fromPos: number, beforePos: number | null): boolean {
  const { doc } = view.state
  const p = getPagination(view.state)
  if (!p) return false
  const index = p.positions.indexOf(fromPos)
  if (index === -1 || p.blocks[index].kind !== 'scene') return false
  let end = doc.content.size
  for (let i = index + 1; i < p.blocks.length; i++) {
    if (p.blocks[i].kind === 'scene') {
      end = p.positions[i]
      break
    }
  }
  const target = beforePos ?? doc.content.size
  if (target >= fromPos && target <= end) return false // dropped onto itself
  const slice = doc.slice(fromPos, end)
  // Insert first, then remove the original, so the document is never left empty.
  const tr = view.state.tr.insert(target, slice.content)
  const shift = target < fromPos ? slice.content.size : 0
  tr.delete(fromPos + shift, end + shift)
  const landed = target < fromPos ? target : target - slice.content.size
  tr.setSelection(TextSelection.near(tr.doc.resolve(Math.min(landed + 1, tr.doc.content.size))))
  view.dispatch(tr.scrollIntoView())
  view.focus() // so that undo is one keystroke away
  return true
}
