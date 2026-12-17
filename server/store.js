// File-backed storage for scripts, their Yjs state and their saved versions.
//
//   <dataDir>/index.json                 script list (id, title, author, timestamps)
//   <dataDir>/scripts/<id>.bin           full Yjs document state
//   <dataDir>/versions/<id>/index.json   list of saved versions
//   <dataDir>/versions/<id>/<vid>.bin    Yjs state at the time of the version
//   <dataDir>/trash/                     deleted scripts (kept so mistakes are recoverable)
//
// Writes are synchronous and atomic (write to a temp file, then rename), which is
// plenty for a small team and keeps a crash from ever leaving a half-written file.

import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

const ID_RE = /^[A-Za-z0-9_-]{6,40}$/
const MAX_AUTO_VERSIONS = 60

export const isValidId = (id) => typeof id === 'string' && ID_RE.test(id)

export const newId = (bytes = 9) => crypto.randomBytes(bytes).toString('base64url')

const writeAtomic = (file, data) => {
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, data)
  fs.renameSync(tmp, file)
}

const readJson = (file, fallback) => {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (err) {
    if (err.code === 'ENOENT') return fallback
    throw err
  }
}

export class Store {
  constructor (dir) {
    this.dir = path.resolve(dir)
    this.scriptsDir = path.join(this.dir, 'scripts')
    this.versionsDir = path.join(this.dir, 'versions')
    this.trashDir = path.join(this.dir, 'trash')
    this.indexFile = path.join(this.dir, 'index.json')
    for (const d of [this.dir, this.scriptsDir, this.versionsDir, this.trashDir]) {
      fs.mkdirSync(d, { recursive: true })
    }
    /** @type {Record<string, {id: string, title: string, author: string, createdAt: number, updatedAt: number}>} */
    this.scripts = readJson(this.indexFile, { scripts: {} }).scripts || {}
  }

  saveIndex () {
    writeAtomic(this.indexFile, JSON.stringify({ scripts: this.scripts }, null, 2))
  }

  list () {
    return Object.values(this.scripts).sort((a, b) => b.updatedAt - a.updatedAt)
  }

  get (id) {
    return isValidId(id) ? this.scripts[id] || null : null
  }

  create ({ title = '', author = '' } = {}) {
    const now = Date.now()
    const script = { id: newId(), title, author, createdAt: now, updatedAt: now }
    this.scripts[script.id] = script
    this.saveIndex()
    return script
  }

  update (id, patch) {
    const script = this.get(id)
    if (!script) return null
    let changed = false
    for (const key of ['title', 'author', 'updatedAt']) {
      if (patch[key] !== undefined && patch[key] !== script[key]) {
        script[key] = patch[key]
        changed = true
      }
    }
    if (changed) this.saveIndex()
    return script
  }

  /** Moves a script and its versions to the trash folder instead of destroying them. */
  remove (id) {
    const script = this.get(id)
    if (!script) return false
    const stamp = `${id}.${Date.now()}`
    const stateFile = this.stateFile(id)
    if (fs.existsSync(stateFile)) fs.renameSync(stateFile, path.join(this.trashDir, `${stamp}.bin`))
    const versions = path.join(this.versionsDir, id)
    if (fs.existsSync(versions)) fs.renameSync(versions, path.join(this.trashDir, `${stamp}.versions`))
    writeAtomic(path.join(this.trashDir, `${stamp}.json`), JSON.stringify(script, null, 2))
    delete this.scripts[id]
    this.saveIndex()
    return true
  }

  stateFile (id) {
    return path.join(this.scriptsDir, `${id}.bin`)
  }

  /** @returns {Uint8Array | null} */
  readState (id) {
    if (!isValidId(id)) return null
    try {
      return new Uint8Array(fs.readFileSync(this.stateFile(id)))
    } catch (err) {
      if (err.code === 'ENOENT') return null
      throw err
    }
  }

  writeState (id, state) {
    if (!isValidId(id)) throw new Error('invalid id')
    writeAtomic(this.stateFile(id), state)
  }

  // ── versions ────────────────────────────────────────────────────────────

  versionDir (id) {
    return path.join(this.versionsDir, id)
  }

  listVersions (id) {
    if (!isValidId(id)) return []
    return readJson(path.join(this.versionDir(id), 'index.json'), { versions: [] }).versions
  }

  saveVersions (id, versions) {
    writeAtomic(path.join(this.versionDir(id), 'index.json'), JSON.stringify({ versions }, null, 2))
  }

  addVersion (id, state, { label = '', by = '', auto = false } = {}) {
    if (!isValidId(id)) throw new Error('invalid id')
    fs.mkdirSync(this.versionDir(id), { recursive: true })
    const version = { id: newId(6), createdAt: Date.now(), label, by, auto, size: state.byteLength }
    writeAtomic(path.join(this.versionDir(id), `${version.id}.bin`), state)
    let versions = [version, ...this.listVersions(id)]
    // Automatic versions are pruned; anything a person saved by hand is kept.
    const autos = versions.filter((v) => v.auto)
    if (autos.length > MAX_AUTO_VERSIONS) {
      const drop = new Set(autos.slice(MAX_AUTO_VERSIONS).map((v) => v.id))
      for (const vid of drop) fs.rmSync(path.join(this.versionDir(id), `${vid}.bin`), { force: true })
      versions = versions.filter((v) => !drop.has(v.id))
    }
    this.saveVersions(id, versions)
    return version
  }

  /** @returns {Uint8Array | null} */
  readVersion (id, vid) {
    if (!isValidId(id) || !isValidId(vid)) return null
    try {
      return new Uint8Array(fs.readFileSync(path.join(this.versionDir(id), `${vid}.bin`)))
    } catch (err) {
      if (err.code === 'ENOENT') return null
      throw err
    }
  }

  removeVersion (id, vid) {
    if (!isValidId(id) || !isValidId(vid)) return false
    const versions = this.listVersions(id)
    if (!versions.some((v) => v.id === vid)) return false
    fs.rmSync(path.join(this.versionDir(id), `${vid}.bin`), { force: true })
    this.saveVersions(id, versions.filter((v) => v.id !== vid))
    return true
  }
}
