// Small editor behaviours that do not need a module of their own.

import { Plugin } from 'prosemirror-state'
import { Decoration, DecorationSet } from 'prosemirror-view'
import { KINDS } from './kinds'
import { kindOf, schema } from './schema'

const PLACEHOLDER: Record<string, string> = {
  scene: 'INT. LOCATION - DAY',
  action: 'Action',
  character: 'CHARACTER',
  parenthetical: '',
  dialogue: 'Dialogue',
  transition: 'CUT TO:',
  shot: 'SHOT',
  centered: 'Centered text',
}

/** Ghost text on the empty line you are on, so you can always see what element it is. */
export function placeholderPlugin(): Plugin {
  return new Plugin({
    props: {
      decorations(state) {
        const { doc, selection } = state
        if (doc.childCount === 1 && doc.firstChild!.content.size === 0 && kindOf(doc.firstChild!) === 'action') {
          return DecorationSet.create(doc, [
            Decoration.node(0, doc.firstChild!.nodeSize, {
              class: 'is-empty',
              'data-placeholder': 'Type INT. or EXT. to start a scene — or just start writing.',
            }),
          ])
        }
        if (!selection.empty) return null
        const $pos = selection.$from
        const node = $pos.parent
        if (node.type !== schema.nodes.line || node.content.size > 0) return null
        const text = PLACEHOLDER[kindOf(node)]
        if (!text) return null
        const pos = $pos.before()
        return DecorationSet.create(doc, [
          Decoration.node(pos, pos + node.nodeSize, { class: 'is-empty', 'data-placeholder': text }),
        ])
      },
    },
  })
}

/** Scene headings, character names and transitions are typed in capitals automatically. */
export function uppercasePlugin(): Plugin {
  return new Plugin({
    props: {
      handleTextInput(view, from, to, text) {
        const $from = view.state.doc.resolve(from)
        if ($from.parent.type !== schema.nodes.line || !KINDS[kindOf($from.parent)].upper) return false
        const upper = text.toUpperCase()
        if (upper === text) return false
        view.dispatch(view.state.tr.insertText(upper, from, to).scrollIntoView())
        return true
      },
    },
  })
}
