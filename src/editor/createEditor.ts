// Assembles the editor: the screenplay schema, the Yjs binding that makes it
// collaborative, and the plugins for keys, autocomplete and pagination.

import { baseKeymap, chainCommands, toggleMark } from 'prosemirror-commands'
import { inputRules, undoInputRule } from 'prosemirror-inputrules'
import { keymap } from 'prosemirror-keymap'
import { Fragment, type Node as PMNode, Slice } from 'prosemirror-model'
import { type Command, EditorState, Plugin, type Transaction } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import { initProseMirrorDoc, redoCommand, undoCommand, yCursorPlugin, ySyncPlugin, yUndoPlugin } from 'y-prosemirror'
import { type Awareness } from 'y-protocols/awareness'
import type * as Y from 'yjs'
import { parseFountainBody } from '../formats/fountain'
import { lineToNode } from '../formats/model'
import { backspace, enter, hardBreak, screenplayInputRules, setKind, shiftTab, tab } from './commands'
import { KINDS, KIND_ORDER, SCENE_PREFIX_RE } from './kinds'
import { paginationPlugin } from './pagination'
import { placeholderPlugin, uppercasePlugin } from './plugins'
import { kindOf, schema } from './schema'
import { suggestPlugin } from './suggest'

export interface CollabUser {
  name: string
  color: string
}

const DEFAULT_COLOR = '#6b7280'
/** Colors arrive from other people's browsers, so never trust them as raw CSS. */
export const safeColor = (color: unknown): string =>
  typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color) ? color : DEFAULT_COLOR

function cursorBuilder(user: Partial<CollabUser>): HTMLElement {
  const cursor = document.createElement('span')
  cursor.className = 'collab-cursor'
  cursor.style.setProperty('--c', safeColor(user.color))
  const label = document.createElement('span')
  label.className = 'collab-cursor-label'
  label.textContent = String(user.name || 'Someone').slice(0, 30)
  // Word joiners keep the zero-width cursor from creating a line-break opportunity.
  cursor.append('\u2060', label, '\u2060')
  return cursor
}

const selectionBuilder = (user: Partial<CollabUser>) => ({
  class: 'collab-selection',
  style: `background-color: ${safeColor(user.color)}38`,
})

const CUE_RE = /^[^a-z]*[A-Z][^a-z]*$/

/**
 * Text copied from a word processor has one paragraph per line and no blank
 * lines between them. Space it out the way a screenplay is written so the
 * elements can be told apart: a short all-caps line followed by more text is a
 * character cue, and what follows it is that character's dialogue.
 */
function spaceOutParagraphs(text: string): string {
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean)
  const out: string[] = []
  let speaking = false
  lines.forEach((line, i) => {
    out.push(line)
    const next = lines[i + 1]
    const isCue = !speaking && !!next && line.length <= 45 && CUE_RE.test(line.replace(/\([^)]*\)/g, '')) &&
      !SCENE_PREFIX_RE.test(line) && !/TO:$/.test(line)
    const isParenthetical = /^\(.*\)$/.test(line)
    // Stay inside the speech after a cue, around a parenthetical, and before one.
    const continues = isCue || (speaking && !!next && (isParenthetical || /^\(.*\)$/.test(next)))
    speaking = continues
    if (!continues) out.push('')
  })
  return out.join('\n')
}

/** Pasted plain text is read as a screenplay: headings, cues and dialogue are recognised. */
export function parsePastedText(text: string): Slice {
  let normalized = text.replace(/\r\n?/g, '\n').replace(/^\n+|\n+$/g, '')
  if (!/\n[ \t]*\n/.test(normalized)) normalized = spaceOutParagraphs(normalized)
  const lines = parseFountainBody(normalized)
  if (lines.length === 0) return Slice.empty
  return new Slice(Fragment.from(lines.map(lineToNode)), 0, 0)
}

const upperText = (fragment: Fragment): Fragment => {
  const out: PMNode[] = []
  fragment.forEach((node) => {
    if (node.isText) out.push(schema.text((node.text || '').toUpperCase(), node.marks))
    else out.push(node.copy(upperText(node.content)))
  })
  return Fragment.fromArray(out)
}

export interface EditorOptions {
  mount: HTMLElement
  fragment: Y.XmlFragment
  awareness: Awareness
  /** Called after every state update. `docChanged` is false for pure cursor moves. */
  onUpdate: (view: EditorView, docChanged: boolean) => void
}

export function createEditor({ mount, fragment, awareness, onUpdate }: EditorOptions): EditorView {
  const mark = (name: 'bold' | 'italic' | 'underline') => toggleMark(schema.marks[name])
  const elementKeys: Record<string, Command> = {}
  KIND_ORDER.forEach((kind, i) => {
    elementKeys[`Alt-${i + 1}`] = setKind(kind)
  })

  // Start from what Yjs already holds so the first paint is the real script.
  const initial = fragment.length > 0 ? initProseMirrorDoc(fragment, schema) : null

  const plugins: Plugin[] = [
    ySyncPlugin(fragment, initial ? { mapping: initial.mapping } : {}),
    yCursorPlugin(awareness, { cursorBuilder, selectionBuilder }),
    yUndoPlugin(),
    suggestPlugin(),
    inputRules({ rules: screenplayInputRules }),
    uppercasePlugin(),
    keymap({
      Enter: enter,
      'Shift-Enter': hardBreak,
      Tab: tab,
      'Shift-Tab': shiftTab,
      Backspace: chainCommands(undoInputRule, backspace),
      'Mod-b': mark('bold'),
      'Mod-i': mark('italic'),
      'Mod-u': mark('underline'),
      'Mod-z': undoCommand,
      'Mod-y': redoCommand,
      'Mod-Shift-z': redoCommand,
      ...elementKeys,
    }),
    keymap(baseKeymap),
    paginationPlugin(),
    placeholderPlugin(),
    new Plugin({
      view: () => ({
        update: (view, prev) => onUpdate(view, !prev.doc.eq(view.state.doc)),
      }),
    }),
  ]

  const state = EditorState.create({ schema, plugins, ...(initial ? { doc: initial.doc } : {}) })

  return new EditorView(mount, {
    state,
    attributes: { class: 'screenplay', spellcheck: 'true', 'aria-label': 'Screenplay' },
    dispatchTransaction(this: EditorView, tr: Transaction) {
      // The collaboration plugins queue some updates for the next tick; one of
      // those can arrive just after the script has been closed.
      if (this.isDestroyed) return
      this.updateState(this.state.apply(tr))
    },
    handlePaste(view, event) {
      // Several lines of text from outside the app are read as screenplay text.
      // (Content copied from CollabWriter itself already knows its element types.)
      const data = event.clipboardData
      const text = data?.getData('text/plain') ?? ''
      if (!text.trim().includes('\n') || /data-pm-slice/.test(data?.getData('text/html') ?? '')) return false
      const slice = parsePastedText(text)
      if (slice.size === 0) return false
      view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView().setMeta('paste', true).setMeta('uiEvent', 'paste'))
      return true
    },
    transformPasted(slice, view) {
      // Pasting a phrase into a heading or character cue follows that line's capitals.
      const { $from, $to } = view.state.selection
      const inline = slice.content.childCount > 0 && (slice.content.firstChild!.isInline || (slice.content.childCount === 1 && slice.openStart > 0))
      if (inline && $from.sameParent($to) && $from.parent.type === schema.nodes.line && KINDS[kindOf($from.parent)].upper) {
        return new Slice(upperText(slice.content), slice.openStart, slice.openEnd)
      }
      return slice
    },
  })
}
