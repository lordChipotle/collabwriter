// PDF export. Draws the screenplay line by line in Courier using the same
// pagination the editor shows, so the PDF's page breaks match the screen.
//
// pdf-lib is loaded on demand: it is only needed when someone exports.

import { KINDS, PAGE } from '../editor/kinds'
import { type MeasuredBlock, paginate } from '../editor/paginate'
import { type LineRange, wrapText } from '../editor/wrap'
import { type Line, type Run, type ScriptData, normalizeLine, runsText } from './model'

const PT_PER_CH = 7.2 // 12pt Courier is exactly 10 characters per inch
const PT_PER_LINE = 12
const PAGE_W = 612
const PAGE_H = 792
const LEFT = PAGE.marginLeftCh * PT_PER_CH
const TOP = PAGE.marginTopLines * PT_PER_LINE
const BASELINE = 9 // distance from the top of a row down to its text baseline

/** The part of a styled line that falls within `[start, end)`. */
function sliceRuns(runs: Run[], [start, end]: LineRange): Run[] {
  const out: Run[] = []
  let pos = 0
  for (const run of runs) {
    const from = Math.max(start, pos)
    const to = Math.min(end, pos + run.text.length)
    if (to > from) out.push({ ...run, text: run.text.slice(from - pos, to - pos) })
    pos += run.text.length
    if (pos >= end) break
  }
  return out
}

export async function renderPdf(data: ScriptData): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib')
  const pdf = await PDFDocument.create()
  const fonts = {
    regular: await pdf.embedFont(StandardFonts.Courier),
    bold: await pdf.embedFont(StandardFonts.CourierBold),
    italic: await pdf.embedFont(StandardFonts.CourierOblique),
    boldItalic: await pdf.embedFont(StandardFonts.CourierBoldOblique),
  }
  const black = rgb(0, 0, 0)

  // The built-in PDF fonts only cover Western European characters; anything
  // else is replaced rather than failing the whole export.
  const supported = new Set(fonts.regular.getCharacterSet())
  const REPLACE: Record<string, string> = { '\u00a0': ' ', '\t': '    ', '\u2011': '-', '\u2212': '-', '\u2032': "'", '\u2033': '"' }
  const safe = (text: string) =>
    Array.from(text, (ch) => REPLACE[ch] ?? (supported.has(ch.codePointAt(0)!) ? ch : '?')).join('')

  type Page = ReturnType<typeof pdf.addPage>
  const rowY = (row: number) => PAGE_H - TOP - row * PT_PER_LINE - BASELINE

  /** Draws styled runs starting at column `col` (in characters from the left text margin). */
  const drawRuns = (page: Page, runs: Run[], col: number, y: number, forceBold = false) => {
    let x = LEFT + col * PT_PER_CH
    for (const run of runs) {
      const text = safe(run.text)
      if (!text) continue
      const bold = forceBold || run.bold
      const font = bold ? (run.italic ? fonts.boldItalic : fonts.bold) : run.italic ? fonts.italic : fonts.regular
      const width = text.length * PT_PER_CH
      page.drawText(text, { x, y, size: 12, font, color: black })
      if (run.underline) {
        page.drawLine({ start: { x, y: y - 1.6 }, end: { x: x + width, y: y - 1.6 }, thickness: 0.7, color: black })
      }
      x += width
    }
  }

  const column = (indent: number, width: number, align: 'left' | 'right' | 'center', length: number) => {
    if (align === 'right') return indent + width - length
    if (align === 'center') return indent + (width - length) / 2
    return indent
  }

  // ── title page ──────────────────────────────────────────────────────────
  const t = data.titlePage
  if (t.title.trim() || t.author.trim()) {
    const page = pdf.addPage([PAGE_W, PAGE_H])
    let row = 17
    const centered = (text: string, style: Partial<Run> = {}) => {
      for (const [a, b] of wrapText(text.trim(), 50)) {
        const piece = text.trim().slice(a, b)
        drawRuns(page, [{ text: piece, ...style }], column(0, PAGE.textWidthCh, 'center', piece.length), rowY(row))
        row++
      }
    }
    centered((t.title.trim() || 'Untitled').toUpperCase(), { bold: true })
    row += 3
    if (t.author.trim()) {
      centered(t.credit.trim() || 'Written by')
      row += 1
      t.author.split('\n').forEach((a) => centered(a))
    }
    if (t.source.trim()) {
      row += 3
      t.source.split('\n').filter((s) => s.trim()).forEach((s) => centered(s))
    }
    const leftLines = [...t.contact.split('\n'), ...t.copyright.split('\n')].map((s) => s.trim()).filter(Boolean)
    const bottom = PAGE.linesPerPage - 2
    leftLines.forEach((text, i) => {
      drawRuns(page, [{ text: text.slice(0, 40) }], 0, rowY(bottom - (leftLines.length - 1) + i))
    })
    const date = t.draftDate.trim().slice(0, 24)
    if (date) drawRuns(page, [{ text: date }], column(0, PAGE.textWidthCh, 'right', date.length), rowY(bottom))
  }

  // ── script pages ────────────────────────────────────────────────────────
  const lines: Line[] = data.lines.map(normalizeLine)
  const blocks: MeasuredBlock[] = lines.map((line) => {
    const text = runsText(line.runs)
    return { kind: line.kind, text, lines: wrapText(text, KINDS[line.kind].width) }
  })
  const layout = paginate(blocks)

  layout.pages.forEach((p, index) => {
    const page = pdf.addPage([PAGE_W, PAGE_H])
    if (index > 0) {
      const label = `${index + 1}.`
      drawRuns(page, [{ text: label }], column(0, PAGE.textWidthCh, 'right', label.length), PAGE_H - 36 - BASELINE)
    }
    if (p.contd) drawRuns(page, [{ text: p.contd }], KINDS.character.indent, rowY(0))
    if (p.moreRow !== null) drawRuns(page, [{ text: '(MORE)' }], KINDS.character.indent, rowY(p.moreRow))
    for (const chunk of p.chunks) {
      const block = blocks[chunk.block]
      const spec = KINDS[block.kind]
      for (let l = chunk.fromLine; l < chunk.toLine; l++) {
        const range = block.lines[l]
        const runs = sliceRuns(lines[chunk.block].runs, range)
        const col = column(spec.indent, spec.width, spec.align, range[1] - range[0])
        drawRuns(page, runs, col, rowY(chunk.row + (l - chunk.fromLine)), spec.bold)
      }
    }
  })

  pdf.setTitle(t.title.trim() || 'Untitled')
  if (t.author.trim()) pdf.setAuthor(t.author.trim())
  pdf.setCreator('CollabWriter')
  return pdf.save()
}
