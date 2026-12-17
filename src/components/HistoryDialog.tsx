// Version history: browse automatic and hand-saved versions of a script,
// preview them, and restore one.

import { DOMSerializer, type Node as PMNode } from 'prosemirror-model'
import { type EditorView } from 'prosemirror-view'
import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react'
import { yXmlFragmentToProseMirrorRootNode } from 'y-prosemirror'
import * as Y from 'yjs'
import { type VersionMeta, api } from '../api'
import { useApp } from '../app-context'
import { type ScriptSession } from '../collab/session'
import { schema } from '../editor/schema'
import { TITLE_FIELDS } from '../formats/model'
import { ConfirmDialog, Modal, formatDateTime, useToast } from './ui'

interface Loaded {
  version: VersionMeta
  doc: PMNode
  meta: Record<string, string>
}

const versionTitle = (v: VersionMeta) => v.label || (v.auto ? 'Autosaved' : 'Saved version')

/** Decodes a stored version into an editor document plus its title-page fields. */
function decode(state: Uint8Array): { doc: PMNode; meta: Record<string, string> } {
  const ydoc = new Y.Doc()
  Y.applyUpdate(ydoc, state)
  const fragment = ydoc.getXmlFragment('script')
  const doc = fragment.length > 0 ? yXmlFragmentToProseMirrorRootNode(fragment, schema) : schema.nodes.doc.createAndFill()!
  const meta: Record<string, string> = {}
  ydoc.getMap<string>('meta').forEach((value, key) => {
    meta[key] = String(value ?? '')
  })
  ydoc.destroy()
  return { doc, meta }
}

export function HistoryDialog({ session, view, onClose }: { session: ScriptSession; view: EditorView; onClose: () => void }) {
  const { user } = useApp()
  const toast = useToast()
  const [versions, setVersions] = useState<VersionMeta[] | null>(null)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [label, setLabel] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const preview = useRef<HTMLDivElement>(null)

  const refresh = useCallback(async () => {
    try {
      setVersions(await api.listVersions(session.id))
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not load the history.', { error: true })
      setVersions([])
    }
  }, [session.id, toast])

  useEffect(() => {
    refresh()
  }, [refresh])

  const select = async (version: VersionMeta) => {
    try {
      setLoaded({ version, ...decode(await api.getVersion(session.id, version.id)) })
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not load that version.', { error: true })
    }
  }

  // Render the selected version as a static page.
  useEffect(() => {
    const host = preview.current
    if (!host) return
    host.replaceChildren()
    if (loaded) host.appendChild(DOMSerializer.fromSchema(schema).serializeFragment(loaded.doc.content))
  }, [loaded])

  const save = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    try {
      await api.createVersion(session.id, label.trim(), user.name)
      setLabel('')
      toast('Version saved')
      await refresh()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not save a version.', { error: true })
    } finally {
      setBusy(false)
    }
  }

  const restore = async () => {
    if (!loaded) return
    setConfirming(false)
    setBusy(true)
    try {
      // Keep what is there now, so restoring is itself reversible.
      await api.createVersion(session.id, `Before restoring ${formatDateTime(loaded.version.createdAt)}`, user.name)
      // Restoring is an ordinary edit, so it reaches everyone and merges cleanly
      // with anything a co-writer is typing at this very moment.
      view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, loaded.doc.content))
      session.doc.transact(() => {
        for (const key of TITLE_FIELDS) session.setTitleField(key, loaded.meta[key] ?? '')
      })
      toast('Version restored')
      onClose()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not restore that version.', { error: true })
      setBusy(false)
    }
  }

  const remove = async () => {
    if (!loaded) return
    try {
      await api.deleteVersion(session.id, loaded.version.id)
      setLoaded(null)
      await refresh()
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not delete that version.', { error: true })
    }
  }

  return (
    <Modal title="Version history" onClose={onClose} wide>
      <div className="history">
        <div className="history-list">
          <form className="history-save" onSubmit={save}>
            <input
              className="input"
              value={label}
              maxLength={120}
              placeholder="Name this version (optional)"
              aria-label="Version name"
              onChange={(e) => setLabel(e.target.value)}
            />
            <button type="submit" className="btn" disabled={busy}>Save</button>
          </form>
          <ul className="history-items">
            {versions === null && <li className="sidebar-empty">Loading…</li>}
            {versions?.length === 0 && (
              <li className="sidebar-empty">No versions yet. One is saved automatically every half hour while you write, and you can save one by hand at any time.</li>
            )}
            {versions?.map((v) => (
              <li key={v.id}>
                <button type="button" className={`history-item${loaded?.version.id === v.id ? ' is-selected' : ''}`} onClick={() => select(v)}>
                  <div className="history-item-title">{versionTitle(v)}</div>
                  <div className="history-item-meta">
                    {formatDateTime(v.createdAt)}
                    {v.by ? ` · ${v.by}` : ''}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </div>
        <div className="history-preview">
          {loaded ? (
            <>
              <div className="history-preview-bar">
                <span>{versionTitle(loaded.version)} · {formatDateTime(loaded.version.createdAt)}</span>
                <div>
                  <button type="button" className="btn btn-sm" onClick={remove} disabled={busy}>Delete</button>
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => setConfirming(true)} disabled={busy}>Restore this version</button>
                </div>
              </div>
              <div className="history-preview-scroll">
                <div className="sheet is-static">
                  <div className="ProseMirror" ref={preview} />
                </div>
              </div>
            </>
          ) : (
            <div className="history-empty">Choose a version to preview it.</div>
          )}
        </div>
      </div>
      {confirming && loaded && (
        <ConfirmDialog
          title="Restore this version?"
          message="The script will go back to how it was at this point, for everyone. The current text is saved as a version first, so you can always come back."
          confirmLabel="Restore"
          onConfirm={restore}
          onClose={() => setConfirming(false)}
        />
      )}
    </Modal>
  )
}
