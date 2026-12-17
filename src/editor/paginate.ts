// Pagination. A pure function from "a list of elements and how many lines each
// one takes" to "where the page breaks fall". Both the on-screen page breaks and
// the PDF export are driven from this one result, so they always agree.
//
// It follows the usual screenplay rules:
//   • a scene heading never sits alone at the bottom of a page
//   • a character cue stays with at least the start of its dialogue
//   • long action and dialogue may split across pages, but never leaving a
//     single line stranded on either side
//   • dialogue that splits gets (MORE) at the bottom and NAME (CONT'D) at the top

import { type Kind, PAGE, characterName, spaceBefore } from './kinds'
import { type LineRange } from './wrap'

export interface MeasuredBlock {
  kind: Kind
  text: string
  /** Wrapped lines, as offsets into `text`. Always at least one. */
  lines: LineRange[]
}

/** A run of consecutive lines of one block placed on a page. */
export interface Chunk {
  block: number
  fromLine: number
  toLine: number
  /** Row on the page (0-based) where the first of these lines sits. */
  row: number
}

export interface PageLayout {
  chunks: Chunk[]
  /** Row of the "(MORE)" marker, when dialogue continues onto the next page. */
  moreRow: number | null
  /** "NAME (CONT'D)" printed on the first row, when dialogue continues from the previous page. */
  contd: string | null
  /** Rows used, including the markers above. */
  rows: number
}

export interface PageBreak {
  /** Index of the block the new page starts with (or continues). */
  block: number
  /** Line of that block the new page starts at; 0 means the break falls before the block. */
  line: number
  /** Number of the page that starts here (2, 3, …). */
  page: number
  /** Rows left blank at the bottom of the previous page. */
  filler: number
  more: boolean
  contd: string | null
}

export interface Pagination {
  pages: PageLayout[]
  breaks: PageBreak[]
  /** Page (1-based) each block starts on. */
  blockPage: number[]
  /** Row on that page where each block starts. */
  blockRow: number[]
  linesPerPage: number
}

const SPLITTABLE: ReadonlySet<Kind> = new Set<Kind>(['action', 'dialogue', 'centered'])
const MIN_SPLIT_LINES = 4 // need two lines on each side of a break

/** Whether an element must be followed, on the same page, by the start of the next one. */
function keepsWithNext(kind: Kind, next: Kind): boolean {
  if (kind === 'scene' || kind === 'shot') return true
  if (kind === 'character') return next === 'parenthetical' || next === 'dialogue'
  if (kind === 'parenthetical') return next === 'dialogue'
  return false
}

export function paginate(blocks: MeasuredBlock[], linesPerPage: number = PAGE.linesPerPage): Pagination {
  const L = linesPerPage
  const pages: PageLayout[] = [{ chunks: [], moreRow: null, contd: null, rows: 0 }]
  const breaks: PageBreak[] = []
  const blockPage: number[] = new Array(blocks.length)
  const blockRow: number[] = new Array(blocks.length)
  let y = 0

  const page = () => pages[pages.length - 1]
  const startPage = (contd: string | null) => {
    page().rows = y
    pages.push({ chunks: [], moreRow: null, contd, rows: 0 })
    y = contd ? 1 : 0
  }

  /** The speaker a block of dialogue belongs to, for the CONT'D line. */
  const speakerOf = (i: number): string | null => {
    for (let j = i - 1; j >= 0; j--) {
      const k = blocks[j].kind
      if (k === 'character') {
        const name = characterName(blocks[j].text)
        return name ? `${name} (CONT'D)` : null
      }
      if (k !== 'dialogue' && k !== 'parenthetical') return null
    }
    return null
  }

  /** Fewest rows a block needs on the current page if it is to start there at all. */
  const minRows = (i: number, depth = 0): number => {
    const b = blocks[i]
    const n = b.lines.length
    if (SPLITTABLE.has(b.kind) && n >= MIN_SPLIT_LINES) return 2 + (b.kind === 'dialogue' ? 1 : 0)
    if (i + 1 < blocks.length && depth < 4 && keepsWithNext(b.kind, blocks[i + 1].kind)) {
      return n + spaceBefore(b.kind, blocks[i + 1].kind) + minRows(i + 1, depth + 1)
    }
    return n
  }

  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]
    let gap = y === 0 || i === 0 ? 0 : spaceBefore(blocks[i - 1].kind, b.kind)
    // A page that only holds a CONT'D line counts as empty for this purpose.
    const pageIsFresh = page().chunks.length === 0

    if (!pageIsFresh && y + gap + minRows(i) > L) {
      breaks.push({ block: i, line: 0, page: pages.length + 1, filler: L - y, more: false, contd: null })
      startPage(null)
      gap = 0
    }
    if (page().chunks.length === 0) gap = 0

    y += gap
    blockPage[i] = pages.length
    blockRow[i] = y

    const contd = b.kind === 'dialogue' ? speakerOf(i) : null
    const total = b.lines.length
    let from = 0
    for (;;) {
      const remaining = total - from
      if (y + remaining <= L) {
        page().chunks.push({ block: i, fromLine: from, toLine: total, row: y })
        y += remaining
        break
      }
      // Split: fill this page, keeping at least two lines for the next one.
      const avail = L - y - (contd ? 1 : 0)
      let take = Math.min(avail, remaining - 2)
      if (take < 1) take = Math.min(Math.max(avail, 1), remaining - 1)
      page().chunks.push({ block: i, fromLine: from, toLine: from + take, row: y })
      y += take
      if (contd) {
        page().moreRow = y
        y += 1
      }
      from += take
      breaks.push({ block: i, line: from, page: pages.length + 1, filler: Math.max(0, L - y), more: !!contd, contd })
      startPage(contd)
    }
  }
  page().rows = y

  return { pages, breaks, blockPage, blockRow, linesPerPage: L }
}

/** Screenplay scene length, in eighths of a page ("2 3/8"). */
export function formatEighths(lines: number, linesPerPage: number = PAGE.linesPerPage): string {
  const eighths = Math.max(1, Math.round((lines / linesPerPage) * 8))
  const whole = Math.floor(eighths / 8)
  const rest = eighths % 8
  if (whole === 0) return `${rest}/8`
  if (rest === 0) return `${whole}`
  return `${whole} ${rest}/8`
}
