// A plain, editor-independent representation of a screenplay. Importers produce
// it, exporters consume it, and the functions here convert it to and from the
// editor's document.

import { type Node as PMNode } from 'prosemirror-model'
import { type Kind, KINDS } from '../editor/kinds'
import { kindOf, schema } from '../editor/schema'

export interface Run {
  text: string
  bold?: boolean
  italic?: boolean
  underline?: boolean
}

export interface Line {
  kind: Kind
  /** Text runs; "\n" inside a run is a forced line break. */
  runs: Run[]
}

export interface TitlePage {
  title: string
  credit: string
  author: string
  source: string
  draftDate: string
  contact: string
  copyright: string
}

export interface ScriptData {
  titlePage: TitlePage
  lines: Line[]
}

export const TITLE_FIELDS: (keyof TitlePage)[] = [
  'title', 'credit', 'author', 'source', 'draftDate', 'contact', 'copyright',
]

export const emptyTitlePage = (): TitlePage => ({
  title: '', credit: '', author: '', source: '', draftDate: '', contact: '', copyright: '',
})

export const runsText = (runs: Run[]): string => runs.map((r) => r.text).join('')

const sameStyle = (a: Run, b: Run) => !!a.bold === !!b.bold && !!a.italic === !!b.italic && !!a.underline === !!b.underline

/** Merges adjacent runs with identical styling and drops empty ones. */
export function mergeRuns(runs: Run[]): Run[] {
  const out: Run[] = []
  for (const run of runs) {
    if (!run.text) continue
    const last = out[out.length - 1]
    if (last && sameStyle(last, run)) last.text += run.text
    else out.push({ ...run })
  }
  return out
}

/** Applies the conventions the editor enforces while typing: caps, parentheses. */
export function normalizeLine(line: Line): Line {
  let runs = mergeRuns(line.runs)
  if (KINDS[line.kind].upper) runs = runs.map((r) => ({ ...r, text: r.text.toUpperCase() }))
  if (line.kind === 'parenthetical' && runs.length > 0) {
    const text = runsText(runs)
    if (!text.startsWith('(')) runs[0] = { ...runs[0], text: `(${runs[0].text}` }
    if (!text.endsWith(')')) runs[runs.length - 1] = { ...runs[runs.length - 1], text: `${runs[runs.length - 1].text})` }
  }
  return { kind: line.kind, runs }
}

function runsToNodes(runs: Run[]): PMNode[] {
  const out: PMNode[] = []
  for (const run of runs) {
    const marks = [
      ...(run.bold ? [schema.marks.bold.create()] : []),
      ...(run.italic ? [schema.marks.italic.create()] : []),
      ...(run.underline ? [schema.marks.underline.create()] : []),
    ]
    const parts = run.text.split('\n')
    parts.forEach((part, i) => {
      if (i > 0) out.push(schema.nodes.hard_break.create())
      if (part) out.push(schema.text(part, marks))
    })
  }
  return out
}

export function lineToNode(line: Line): PMNode {
  const normal = normalizeLine(line)
  return schema.nodes.line.create({ kind: normal.kind }, runsToNodes(normal.runs))
}

export function linesToDoc(lines: Line[]): PMNode {
  const content = lines.length > 0 ? lines.map(lineToNode) : [schema.nodes.line.create({ kind: 'action' })]
  return schema.nodes.doc.create(null, content)
}

export function nodeToLine(node: PMNode): Line {
  const runs: Run[] = []
  node.forEach((child) => {
    if (child.type === schema.nodes.hard_break) {
      runs.push({ text: '\n' })
    } else if (child.isText) {
      const has = (name: string) => child.marks.some((m) => m.type.name === name)
      runs.push({
        text: child.text || '',
        ...(has('bold') ? { bold: true } : {}),
        ...(has('italic') ? { italic: true } : {}),
        ...(has('underline') ? { underline: true } : {}),
      })
    }
  })
  return normalizeLine({ kind: kindOf(node), runs: mergeRuns(runs) })
}

export function docToLines(doc: PMNode): Line[] {
  const lines: Line[] = []
  doc.forEach((node) => lines.push(nodeToLine(node)))
  return lines
}

/** A filesystem-friendly name for downloads. */
export function fileBaseName(title: string): string {
  const cleaned = title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim()
  return cleaned || 'Untitled'
}
