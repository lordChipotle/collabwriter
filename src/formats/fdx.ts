// Final Draft (.fdx) import and export. FDX is XML: a list of <Paragraph Type="…">
// elements, each holding one or more styled <Text> runs.

import { type Kind } from '../editor/kinds'
import { type Line, type Run, type ScriptData, emptyTitlePage, mergeRuns, normalizeLine, runsText } from './model'

const TYPE_TO_KIND: Record<string, Kind> = {
  'scene heading': 'scene',
  action: 'action',
  character: 'character',
  parenthetical: 'parenthetical',
  dialogue: 'dialogue',
  transition: 'transition',
  shot: 'shot',
  general: 'action',
  'cast list': 'action',
  'new act': 'centered',
  'end of act': 'centered',
  'show/ep. title': 'centered',
  'cold opening': 'centered',
  lyrics: 'dialogue',
  singing: 'dialogue',
}

const KIND_TO_TYPE: Record<Kind, string> = {
  scene: 'Scene Heading',
  action: 'Action',
  character: 'Character',
  parenthetical: 'Parenthetical',
  dialogue: 'Dialogue',
  transition: 'Transition',
  shot: 'Shot',
  centered: 'Action',
}

// ── import ─────────────────────────────────────────────────────────────────

const childElements = (el: Element, name: string): Element[] =>
  Array.from(el.children).filter((c) => c.tagName === name)

function paragraphRuns(p: Element): Run[] {
  const runs: Run[] = []
  for (const text of childElements(p, 'Text')) {
    const style = (text.getAttribute('Style') || '').toLowerCase()
    const value = text.textContent || ''
    if (!value) continue
    runs.push({
      text: value,
      ...(style.includes('bold') ? { bold: true } : {}),
      ...(style.includes('italic') ? { italic: true } : {}),
      ...(style.includes('underline') ? { underline: true } : {}),
    })
  }
  return mergeRuns(runs)
}

function collectParagraphs(content: Element, out: Element[]): void {
  for (const child of Array.from(content.children)) {
    if (child.tagName !== 'Paragraph') continue
    // Dual dialogue nests its paragraphs one level down; read them in order.
    const dual = childElements(child, 'DualDialogue')
    if (dual.length > 0) dual.forEach((d) => collectParagraphs(d, out))
    else out.push(child)
  }
}

export function parseFdx(source: string): ScriptData {
  const xml = new DOMParser().parseFromString(source.replace(/^\uFEFF/, ''), 'application/xml')
  const root = xml.documentElement
  if (!root || root.tagName !== 'FinalDraft' || xml.getElementsByTagName('parsererror').length > 0) {
    throw new Error('This does not look like a Final Draft (.fdx) file.')
  }
  const content = childElements(root, 'Content')[0]
  const paragraphs: Element[] = []
  if (content) collectParagraphs(content, paragraphs)

  const lines: Line[] = []
  for (const p of paragraphs) {
    const runs = paragraphRuns(p)
    if (!runsText(runs).trim()) continue
    let kind = TYPE_TO_KIND[(p.getAttribute('Type') || 'action').toLowerCase()] ?? 'action'
    if (kind === 'action' && (p.getAttribute('Alignment') || '').toLowerCase() === 'center') kind = 'centered'
    lines.push(normalizeLine({ kind, runs }))
  }

  // Final Draft title pages are free-form text, so this is a best-effort read:
  // first line is the title, a "by" line introduces the author.
  const titlePage = emptyTitlePage()
  const titleContent = childElements(root, 'TitlePage').flatMap((tp) => childElements(tp, 'Content'))[0]
  if (titleContent) {
    const texts = childElements(titleContent, 'Paragraph').map((p) => runsText(paragraphRuns(p)).trim()).filter(Boolean)
    if (texts.length > 0) titlePage.title = texts[0]
    const by = texts.findIndex((t, i) => i > 0 && /^(written\s+)?by$/i.test(t.replace(/[:.]$/, '')))
    if (by !== -1) {
      titlePage.credit = texts[by]
      if (texts[by + 1]) titlePage.author = texts[by + 1]
    }
  }
  return { titlePage, lines }
}

// ── export ─────────────────────────────────────────────────────────────────

const esc = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

function textElements(runs: Run[]): string {
  if (runs.length === 0) return '<Text></Text>'
  return runs
    .map((run) => {
      const style = [run.bold && 'Bold', run.italic && 'Italic', run.underline && 'Underline'].filter(Boolean).join('+')
      return `<Text${style ? ` Style="${style}"` : ''}>${esc(run.text)}</Text>`
    })
    .join('')
}

const paragraph = (type: string, runs: Run[], attrs = '') =>
  `    <Paragraph${attrs} Type="${type}">${textElements(runs)}</Paragraph>`

export function serializeFdx(data: ScriptData): string {
  const body = data.lines
    .map(normalizeLine)
    .filter((line) => runsText(line.runs).trim())
    .map((line) => paragraph(KIND_TO_TYPE[line.kind], line.runs, line.kind === 'centered' ? ' Alignment="Center"' : ''))

  const t = data.titlePage
  const centered = (text: string, style?: Partial<Run>) =>
    `      <Paragraph Alignment="Center" Type="Action">${textElements(text ? [{ text, ...style }] : [])}</Paragraph>`
  const left = (text: string) =>
    `      <Paragraph Alignment="Left" Type="Action">${textElements(text ? [{ text }] : [])}</Paragraph>`
  const title: string[] = []
  if (t.title || t.author) {
    for (let i = 0; i < 16; i++) title.push(centered(''))
    title.push(centered(t.title.toUpperCase(), { underline: true }), centered(''), centered(''))
    if (t.author) title.push(centered(t.credit || 'Written by'), centered(''), centered(t.author))
    if (t.source) title.push(centered(''), centered(''), ...t.source.split('\n').map((s) => centered(s)))
    const footer = [...t.contact.split('\n'), t.draftDate, t.copyright].map((s) => s.trim()).filter(Boolean)
    if (footer.length > 0) {
      for (let i = 0; i < 14; i++) title.push(left(''))
      footer.forEach((s) => title.push(left(s)))
    }
  }

  return [
    '<?xml version="1.0" encoding="UTF-8" standalone="no" ?>',
    '<FinalDraft DocumentType="Script" Template="No" Version="5">',
    '  <Content>',
    ...body,
    '  </Content>',
    ...(title.length > 0 ? ['  <TitlePage>', '    <Content>', ...title, '    </Content>', '  </TitlePage>'] : []),
    '</FinalDraft>',
    '',
  ].join('\n')
}
