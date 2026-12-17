// One open script: the shared Yjs document, the WebSocket connection that
// syncs it with everyone else, and a local copy in the browser so work survives
// a dropped connection or a closed tab.

import { IndexeddbPersistence } from 'y-indexeddb'
import { WebsocketProvider } from 'y-websocket'
import * as Y from 'yjs'
import { type CollabUser, safeColor } from '../editor/createEditor'
import { TITLE_FIELDS, type TitlePage, emptyTitlePage } from '../formats/model'

export type ConnectionStatus = 'connecting' | 'connected' | 'offline'
/** Why the session can no longer continue, if it cannot. */
export type SessionProblem = 'gone' | 'unauthorized' | null

export interface Collaborator {
  clientId: number
  name: string
  color: string
  isSelf: boolean
}

type Listener = () => void

export class ScriptSession {
  readonly doc = new Y.Doc()
  readonly fragment = this.doc.getXmlFragment('script')
  readonly meta = this.doc.getMap<string>('meta')
  readonly provider: WebsocketProvider
  private local: IndexeddbPersistence | null = null
  private listeners = new Set<Listener>()
  private lastKey = ''
  /** Bumped whenever something the UI shows has changed. */
  revision = 0
  private checking = false
  private lastCheck = 0
  private destroyed = false

  status: ConnectionStatus = 'connecting'
  problem: SessionProblem = null
  /** True once local edits were made that the server has not seen yet. */
  unsynced = false

  constructor(readonly id: string, user: CollabUser) {
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws'
    this.provider = new WebsocketProvider(`${scheme}://${location.host}/ws`, id, this.doc, { maxBackoffTime: 5000 })
    this.setUser(user)

    try {
      this.local = new IndexeddbPersistence(`collabwriter:${id}`, this.doc)
    } catch {
      this.local = null // private browsing etc.: carry on without the offline copy
    }

    this.provider.on('status', ({ status }: { status: string }) => {
      if (status === 'connected') this.status = 'connected'
      else if (status === 'disconnected') this.status = 'offline'
      // "connecting" after a drop is a retry: keep saying offline until it succeeds.
      this.emit()
    })
    this.provider.on('sync', (synced: boolean) => {
      if (synced) this.unsynced = false
      this.emit()
    })
    this.provider.on('connection-close', () => this.checkAccess())
    this.provider.on('connection-error', () => this.checkAccess())
    this.doc.on('update', (_update: Uint8Array, origin: unknown) => {
      if (origin !== this.provider && !this.provider.wsconnected && !this.unsynced) {
        this.unsynced = true
        this.emit()
      }
    })
    this.meta.observe(() => this.emit())
    this.provider.awareness.on('change', () => this.emit())
  }

  get awareness() {
    return this.provider.awareness
  }

  /**
   * Resolves when the script's content is available: normally once the server
   * has synced, or — when offline — once the local copy has loaded.
   */
  ready(): Promise<void> {
    return new Promise((resolve) => {
      if (this.provider.synced) return resolve()
      let done = false
      const finish = () => {
        if (done) return
        done = true
        this.provider.off('sync', onSync)
        resolve()
      }
      const onSync = (synced: boolean) => { if (synced) finish() }
      this.provider.on('sync', onSync)
      // Fall back to the local copy only if the server is slow to answer.
      const local = this.local
      if (local) {
        local.whenSynced.then(() => setTimeout(() => { if (this.fragment.length > 0) finish() }, 2500)).catch(() => {})
      }
    })
  }

  /** A failed connection can mean the script was deleted or the password changed. */
  private async checkAccess(): Promise<void> {
    const now = Date.now()
    if (this.checking || this.destroyed || now - this.lastCheck < 5000) return
    this.checking = true
    this.lastCheck = now
    try {
      const res = await fetch(`/api/scripts/${this.id}`, { headers: { Accept: 'application/json' } })
      if (res.status === 404) this.problem = 'gone'
      else if (res.status === 401) this.problem = 'unauthorized'
      if (this.problem) {
        this.provider.disconnect()
        this.emit()
      }
    } catch {
      // Plain network trouble: the provider keeps retrying on its own.
    } finally {
      this.checking = false
    }
  }

  setUser(user: CollabUser): void {
    this.awareness.setLocalStateField('user', { name: user.name, color: safeColor(user.color) })
  }

  collaborators(): Collaborator[] {
    const out: Collaborator[] = []
    this.awareness.getStates().forEach((state, clientId) => {
      const user = (state as { user?: Partial<CollabUser> }).user
      if (!user) return
      out.push({
        clientId,
        name: String(user.name || 'Someone').slice(0, 30),
        color: safeColor(user.color),
        isSelf: clientId === this.doc.clientID,
      })
    })
    return out.sort((a, b) => Number(b.isSelf) - Number(a.isSelf) || a.clientId - b.clientId)
  }

  titlePage(): TitlePage {
    const page = emptyTitlePage()
    for (const key of TITLE_FIELDS) page[key] = String(this.meta.get(key) ?? '')
    return page
  }

  setTitleField(key: keyof TitlePage, value: string): void {
    if ((this.meta.get(key) ?? '') !== value) this.meta.set(key, value)
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /**
   * Notifies the UI — but only when something it displays actually changed.
   * Awareness fires on every remote cursor move, which is not worth a re-render.
   */
  private emit(): void {
    if (this.destroyed) return
    const key = JSON.stringify([this.status, this.problem, this.unsynced, this.collaborators(), this.titlePage()])
    if (key === this.lastKey) return
    this.lastKey = key
    this.revision++
    this.listeners.forEach((listener) => listener())
  }

  destroy(): void {
    this.destroyed = true
    this.listeners.clear()
    this.provider.destroy()
    this.local?.destroy().catch(() => {})
    this.doc.destroy()
  }
}
