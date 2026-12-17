// Assembles the editor: the screenplay schema, the Yjs binding that makes it
// collaborative, and the plugins for keys, autocomplete and pagination.

import { baseKeymap, chainCommands, toggleMark } from 'prosemirror-commands'
import { inputRules, undoInputRule } from 'prosemirror-inputrules'
import { keymap } from 'prosemirror-keymap'
import { Fragment, type Node as PMNode, Slice } from 'prosemirror-model'
import { type Command, EditorState, Plugin } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import { initProseMirrorDoc, redoCommand, undoCommand, yCursorPlugin, ySyncPlugin, yUndoPlugin } from 'y-prosemirror'
import { type Awareness } from 'y-protocols/awareness'
import type * as Y from 'yjs'
import { parseFountainBody } from '../formats/fountain'
import { lineToNode } from '../formats/model'
import { backspace, enter, hardBreak, screenplayInputRules, setKind, shiftTab, tab } from './commands'
import { KINDS, KIND_ORDER } from './kinds'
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

/** Pasted plain text is read as a screenplay: headings, cues and dialogue are recognised. */
function parsePastedText(text: string): Slice {
  const normalized = text.replace(/\r\n?/g, '\n').replace(/^\n+|\n+$/g, '')
  if (!normalized.includes('\n')) {
    return normalized ? new Slice(Fragment.from(schema.text(normalized)), 0, 0) : Slice.empty
  }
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
    clipboardTextParser: parsePastedText,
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
