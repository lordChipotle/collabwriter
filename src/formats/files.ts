// Reading script files in and handing exported files to the browser.

import { prosemirrorToYXmlFragment } from 'y-prosemirror'
import * as Y from 'yjs'
import { parseFdx } from './fdx'
import { parseFountain } from './fountain'
import { type ScriptData, TITLE_FIELDS, linesToDoc } from './model'

export const IMPORT_ACCEPT = '.fountain,.spmd,.txt,.fdx,text/plain'

export async function readScriptFile(file: File): Promise<{ title: string; data: ScriptData }> {
  const text = await file.text()
  const isFdx = /\.fdx$/i.test(file.name) || /^\s*(<\?xml[^>]*>\s*)?<FinalDraft[\s>]/.test(text.slice(0, 400))
  const data = isFdx ? parseFdx(text) : parseFountain(text)
  if (data.lines.length === 0) throw new Error(`"${file.name}" does not contain any script text.`)
  const title = data.titlePage.title.trim() || file.name.replace(/\.[^.]+$/, '')
  return { title, data: { ...data, titlePage: { ...data.titlePage, title } } }
}

/** Builds the initial shared-document state for a new script from imported content. */
export function scriptDataToState(data: ScriptData): Uint8Array {
  const doc = new Y.Doc()
  prosemirrorToYXmlFragment(linesToDoc(data.lines), doc.getXmlFragment('script'))
  const meta = doc.getMap<string>('meta')
  for (const key of TITLE_FIELDS) {
    if (data.titlePage[key]) meta.set(key, data.titlePage[key])
  }
  const state = Y.encodeStateAsUpdate(doc)
  doc.destroy()
  return state
}

export function downloadFile(filename: string, content: BlobPart, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}
