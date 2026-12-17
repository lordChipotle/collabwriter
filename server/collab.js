// Real-time sync. Every script is one Yjs document; this module keeps the open
// ones in memory, relays updates between the people connected to them over
// WebSocket (the standard y-websocket protocol), and saves them to disk.

import * as Y from 'yjs'
import * as syncProtocol from 'y-protocols/sync'
import * as awarenessProtocol from 'y-protocols/awareness'
import * as encoding from 'lib0/encoding'
import * as decoding from 'lib0/decoding'

const MSG_SYNC = 0
const MSG_AWARENESS = 1

const SAVE_DEBOUNCE_MS = 1500
const SAVE_MAX_WAIT_MS = 8000
const UNLOAD_AFTER_MS = 30_000
const PING_INTERVAL_MS = 30_000
const AUTO_VERSION_EVERY_MS = 30 * 60_000
const AUTO_VERSION_ON_CLOSE_MS = 5 * 60_000

const WS_OPEN = 1

class SharedDoc {
  constructor (id) {
    this.id = id
    this.doc = new Y.Doc()
    this.awareness = new awarenessProtocol.Awareness(this.doc)
    this.awareness.setLocalState(null)
    /** @type {Map<import('ws').WebSocket, Set<number>>} */
    this.conns = new Map()
    this.dirty = false
    this.dirtySince = 0
    this.changedSinceVersion = false
    this.saveTimer = null
    this.unloadTimer = null
  }
}

export class CollabServer {
  /** @param {import('./store.js').Store} store */
  constructor (store) {
    this.store = store
    /** @type {Map<string, SharedDoc>} */
    this.docs = new Map()
    /** @type {Map<string, number>} */
    this.lastVersionAt = new Map()
  }

  /** Loads a script into memory (or returns the already-open one). */
  open (id) {
    let shared = this.docs.get(id)
    if (shared) return shared
    shared = new SharedDoc(id)
    const state = this.store.readState(id)
    if (state) Y.applyUpdate(shared.doc, state, 'load')

    shared.doc.on('update', (update, origin) => {
      if (origin !== 'load') this.markDirty(shared)
      const encoder = encoding.createEncoder()
      encoding.writeVarUint(encoder, MSG_SYNC)
      syncProtocol.writeUpdate(encoder, update)
      const message = encoding.toUint8Array(encoder)
      for (const conn of shared.conns.keys()) this.send(shared, conn, message)
    })

    shared.awareness.on('update', ({ added, updated, removed }, origin) => {
      const changed = added.concat(updated, removed)
      const controlled = shared.conns.get(origin)
      if (controlled) {
        for (const clientId of added) controlled.add(clientId)
        for (const clientId of removed) controlled.delete(clientId)
      }
      const encoder = encoding.createEncoder()
      encoding.writeVarUint(encoder, MSG_AWARENESS)
      encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(shared.awareness, changed))
      const message = encoding.toUint8Array(encoder)
      for (const conn of shared.conns.keys()) this.send(shared, conn, message)
    })

    this.docs.set(id, shared)
    this.scheduleUnload(shared)
    return shared
  }

  /** Current full state of a script, whether or not anyone has it open. */
  stateOf (id) {
    const shared = this.docs.get(id)
    if (shared) return Y.encodeStateAsUpdate(shared.doc)
    return this.store.readState(id) || Y.encodeStateAsUpdate(new Y.Doc())
  }

  /** Applies a change to a script from the server side (e.g. a rename from the dashboard). */
  mutate (id, fn) {
    const shared = this.open(id)
    shared.doc.transact(() => fn(shared.doc), 'server')
    this.save(shared)
    this.scheduleUnload(shared)
  }

  markDirty (shared) {
    const now = Date.now()
    if (!shared.dirty) {
      shared.dirty = true
      shared.dirtySince = now
    }
    shared.changedSinceVersion = true
    clearTimeout(shared.saveTimer)
    const wait = Math.max(0, Math.min(SAVE_DEBOUNCE_MS, shared.dirtySince + SAVE_MAX_WAIT_MS - now))
    shared.saveTimer = setTimeout(() => this.save(shared), wait)
  }

  save (shared) {
    clearTimeout(shared.saveTimer)
    shared.saveTimer = null
    if (!this.store.get(shared.id)) return // deleted while open
    if (shared.dirty) {
      shared.dirty = false
      try {
        this.store.writeState(shared.id, Y.encodeStateAsUpdate(shared.doc))
        const meta = shared.doc.getMap('meta')
        this.store.update(shared.id, {
          title: String(meta.get('title') ?? ''),
          author: String(meta.get('author') ?? ''),
          updatedAt: Date.now()
        })
      } catch (err) {
        shared.dirty = true
        console.error(`[collab] failed to save ${shared.id}:`, err)
        return
      }
    }
    this.maybeAutoVersion(shared, AUTO_VERSION_EVERY_MS)
  }

  /** Keeps a rolling history so an accidental deletion is never fatal. */
  maybeAutoVersion (shared, minAgeMs) {
    if (!shared.changedSinceVersion) return
    let last = this.lastVersionAt.get(shared.id)
    if (last === undefined) {
      // With no versions yet, count from when the script was created so the
      // first automatic version is not just an empty page.
      last = this.store.listVersions(shared.id)[0]?.createdAt ?? this.store.get(shared.id)?.createdAt ?? 0
      this.lastVersionAt.set(shared.id, last)
    }
    if (Date.now() - last < minAgeMs) return
    this.createVersion(shared.id, { auto: true })
  }

  createVersion (id, { label = '', by = '', auto = false } = {}) {
    const version = this.store.addVersion(id, this.stateOf(id), { label, by, auto })
    this.lastVersionAt.set(id, version.createdAt)
    const shared = this.docs.get(id)
    if (shared) shared.changedSinceVersion = false
    return version
  }

  scheduleUnload (shared) {
    clearTimeout(shared.unloadTimer)
    shared.unloadTimer = null
    if (shared.conns.size > 0) return
    shared.unloadTimer = setTimeout(() => {
      if (shared.conns.size > 0) return
      this.save(shared)
      if (shared.dirty) return this.scheduleUnload(shared) // save failed; keep it in memory and retry
      this.unload(shared)
    }, UNLOAD_AFTER_MS)
    shared.unloadTimer.unref?.()
  }

  unload (shared) {
    clearTimeout(shared.saveTimer)
    clearTimeout(shared.unloadTimer)
    const conns = Array.from(shared.conns.keys())
    shared.conns.clear()
    for (const conn of conns) {
      try { conn.close() } catch {}
    }
    shared.awareness.destroy()
    shared.doc.destroy()
    this.docs.delete(shared.id)
  }

  /** Called when a script is deleted: drop it without saving. */
  discard (id) {
    const shared = this.docs.get(id)
    if (!shared) return
    shared.dirty = false
    this.unload(shared)
    this.lastVersionAt.delete(id)
  }

  send (shared, conn, message) {
    if (conn.readyState !== WS_OPEN) {
      if (conn.readyState > WS_OPEN) this.closeConn(shared, conn)
      return
    }
    try {
      conn.send(message, (err) => { if (err) this.closeConn(shared, conn) })
    } catch {
      this.closeConn(shared, conn)
    }
  }

  closeConn (shared, conn) {
    const controlled = shared.conns.get(conn)
    if (controlled) {
      shared.conns.delete(conn)
      awarenessProtocol.removeAwarenessStates(shared.awareness, Array.from(controlled), null)
      if (shared.conns.size === 0 && this.docs.get(shared.id) === shared) {
        this.save(shared)
        this.maybeAutoVersion(shared, AUTO_VERSION_ON_CLOSE_MS)
        this.scheduleUnload(shared)
      }
    }
    try { conn.close() } catch {}
  }

  /** @param {import('ws').WebSocket} conn */
  handleConnection (conn, id) {
    const shared = this.open(id)
    conn.binaryType = 'arraybuffer'
    shared.conns.set(conn, new Set())
    clearTimeout(shared.unloadTimer)

    conn.on('message', (data) => {
      try {
        const decoder = decoding.createDecoder(new Uint8Array(data))
        const encoder = encoding.createEncoder()
        const type = decoding.readVarUint(decoder)
        if (type === MSG_SYNC) {
          encoding.writeVarUint(encoder, MSG_SYNC)
          syncProtocol.readSyncMessage(decoder, encoder, shared.doc, conn)
          // Only reply if the handler actually wrote something after the message type.
          if (encoding.length(encoder) > 1) this.send(shared, conn, encoding.toUint8Array(encoder))
        } else if (type === MSG_AWARENESS) {
          awarenessProtocol.applyAwarenessUpdate(shared.awareness, decoding.readVarUint8Array(decoder), conn)
        }
      } catch (err) {
        console.error(`[collab] bad message on ${id}:`, err)
      }
    })

    let alive = true
    const ping = setInterval(() => {
      if (!alive) {
        clearInterval(ping)
        this.closeConn(shared, conn)
        return
      }
      alive = false
      try { conn.ping() } catch { this.closeConn(shared, conn) }
    }, PING_INTERVAL_MS)
    conn.on('pong', () => { alive = true })
    conn.on('close', () => {
      clearInterval(ping)
      this.closeConn(shared, conn)
    })
    conn.on('error', () => this.closeConn(shared, conn))

    // Kick off the handshake: tell the client what we have so it can send what we lack.
    {
      const encoder = encoding.createEncoder()
      encoding.writeVarUint(encoder, MSG_SYNC)
      syncProtocol.writeSyncStep1(encoder, shared.doc)
      this.send(shared, conn, encoding.toUint8Array(encoder))
    }
    const states = shared.awareness.getStates()
    if (states.size > 0) {
      const encoder = encoding.createEncoder()
      encoding.writeVarUint(encoder, MSG_AWARENESS)
      encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(shared.awareness, Array.from(states.keys())))
      this.send(shared, conn, encoding.toUint8Array(encoder))
    }
  }

  /** Writes everything that is still unsaved. Used on shutdown. */
  flushAll () {
    for (const shared of this.docs.values()) this.save(shared)
  }
}
