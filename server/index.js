// CollabWriter server: serves the web app, a small JSON API for managing
// scripts, and the WebSocket endpoint that keeps everyone's editor in sync.
//
// Configuration (environment variables):
//   PORT          port to listen on (default 3000)
//   DATA_DIR      where scripts are stored (default ./data)
//   APP_PASSWORD  if set, everyone must enter this password before they can
//                 see or edit anything. Strongly recommended on the internet.

import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { WebSocketServer } from 'ws'
import * as Y from 'yjs'
import { Store, isValidId } from './store.js'
import { CollabServer } from './collab.js'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PORT = Number(process.env.PORT || 3000)
const HOST = process.env.HOST || '0.0.0.0'
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data')
const DIST_DIR = path.join(ROOT, 'dist')
const PASSWORD = process.env.APP_PASSWORD || ''
const MAX_BODY_BYTES = 24 * 1024 * 1024

const store = new Store(DATA_DIR)
const collab = new CollabServer(store)

// ── auth ───────────────────────────────────────────────────────────────────
// One shared password for the whole team. The session cookie is an HMAC keyed
// by the password, so it needs no server-side session storage and changing the
// password signs everyone out.

const SESSION_COOKIE = 'cw_session'
const sessionToken = PASSWORD
  ? crypto.createHmac('sha256', PASSWORD).update('collabwriter-session-v1').digest('hex')
  : ''

const safeEqual = (a, b) => {
  const ha = crypto.createHash('sha256').update(String(a)).digest()
  const hb = crypto.createHash('sha256').update(String(b)).digest()
  return crypto.timingSafeEqual(ha, hb)
}

const parseCookies = (req) => {
  const out = {}
  for (const part of String(req.headers.cookie || '').split(';')) {
    const eq = part.indexOf('=')
    if (eq > 0) out[part.slice(0, eq).trim()] = decodeURIComponent(part.slice(eq + 1).trim())
  }
  return out
}

const isAuthed = (req) => !PASSWORD || safeEqual(parseCookies(req)[SESSION_COOKIE] || '', sessionToken)

const isHttps = (req) => req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https'

// Slow down password guessing: a handful of attempts per address per minute.
const loginAttempts = new Map()
const loginAllowed = (req) => {
  const key = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim()
  const now = Date.now()
  const recent = (loginAttempts.get(key) || []).filter((t) => now - t < 60_000)
  recent.push(now)
  loginAttempts.set(key, recent)
  if (loginAttempts.size > 5000) loginAttempts.clear()
  return recent.length <= 8
}

// ── http helpers ───────────────────────────────────────────────────────────

class HttpError extends Error {
  constructor (status, message) {
    super(message)
    this.status = status
  }
}

const sendJson = (res, status, body, headers = {}) => {
  const data = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
    'Cache-Control': 'no-store',
    ...headers
  })
  res.end(data)
}

const readBody = (req) => new Promise((resolve, reject) => {
  const chunks = []
  let size = 0
  req.on('data', (chunk) => {
    size += chunk.length
    if (size > MAX_BODY_BYTES) {
      reject(new HttpError(413, 'That file is too large.'))
      req.destroy()
      return
    }
    chunks.push(chunk)
  })
  req.on('end', () => resolve(Buffer.concat(chunks)))
  req.on('error', reject)
})

const readJsonBody = async (req) => {
  const raw = await readBody(req)
  if (raw.length === 0) return {}
  try {
    const parsed = JSON.parse(raw.toString('utf8'))
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    throw new HttpError(400, 'Invalid JSON body.')
  }
}

const cleanText = (value, max) => String(value ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, max)

const requireScript = (id) => {
  const script = store.get(id)
  if (!script) throw new HttpError(404, 'Script not found.')
  return script
}

// ── api ────────────────────────────────────────────────────────────────────

/** Creates a script, optionally seeded with an existing Yjs state (imports, duplicates). */
const createScript = ({ title, state }) => {
  const doc = new Y.Doc()
  if (state) {
    try {
      Y.applyUpdate(doc, state)
    } catch {
      throw new HttpError(400, 'Could not read the script content.')
    }
  }
  const meta = doc.getMap('meta')
  if (title) meta.set('title', title)
  const script = store.create({
    title: String(meta.get('title') ?? ''),
    author: String(meta.get('author') ?? '')
  })
  store.writeState(script.id, Y.encodeStateAsUpdate(doc))
  doc.destroy()
  return script
}

const handleApi = async (req, res, url) => {
  const { method } = req
  const parts = url.pathname.split('/').filter(Boolean).slice(1) // drop "api"

  if (parts[0] === 'session' && method === 'GET') {
    return sendJson(res, 200, { authRequired: !!PASSWORD, authed: isAuthed(req) })
  }

  if (parts[0] === 'login' && method === 'POST') {
    if (!PASSWORD) return sendJson(res, 200, { ok: true })
    if (!loginAllowed(req)) throw new HttpError(429, 'Too many attempts. Wait a minute and try again.')
    const body = await readJsonBody(req)
    if (!safeEqual(body.password ?? '', PASSWORD)) throw new HttpError(401, 'Wrong password.')
    const cookie = [
      `${SESSION_COOKIE}=${sessionToken}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=31536000',
      ...(isHttps(req) ? ['Secure'] : [])
    ].join('; ')
    return sendJson(res, 200, { ok: true }, { 'Set-Cookie': cookie })
  }

  if (parts[0] === 'logout' && method === 'POST') {
    return sendJson(res, 200, { ok: true }, {
      'Set-Cookie': `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
    })
  }

  if (!isAuthed(req)) throw new HttpError(401, 'Sign in required.')

  if (parts[0] !== 'scripts') throw new HttpError(404, 'Not found.')
  const [, id, sub, subId] = parts

  // /api/scripts
  if (!id) {
    if (method === 'GET') return sendJson(res, 200, { scripts: store.list() })
    if (method === 'POST') {
      const body = await readJsonBody(req)
      const state = typeof body.state === 'string' && body.state ? new Uint8Array(Buffer.from(body.state, 'base64')) : null
      return sendJson(res, 201, { script: createScript({ title: cleanText(body.title, 200), state }) })
    }
    throw new HttpError(405, 'Method not allowed.')
  }

  const script = requireScript(id)

  // /api/scripts/:id
  if (!sub) {
    if (method === 'GET') return sendJson(res, 200, { script })
    if (method === 'PATCH') {
      const body = await readJsonBody(req)
      if (typeof body.title === 'string') {
        const title = cleanText(body.title, 200)
        collab.mutate(id, (doc) => doc.getMap('meta').set('title', title))
      }
      return sendJson(res, 200, { script: requireScript(id) })
    }
    if (method === 'DELETE') {
      collab.discard(id)
      store.remove(id)
      return sendJson(res, 200, { ok: true })
    }
    throw new HttpError(405, 'Method not allowed.')
  }

  // /api/scripts/:id/duplicate
  if (sub === 'duplicate' && method === 'POST') {
    const title = script.title ? `${script.title} (copy)` : 'Untitled (copy)'
    return sendJson(res, 201, { script: createScript({ title, state: collab.stateOf(id) }) })
  }

  // /api/scripts/:id/versions[/:vid]
  if (sub === 'versions') {
    if (!subId) {
      if (method === 'GET') return sendJson(res, 200, { versions: store.listVersions(id) })
      if (method === 'POST') {
        const body = await readJsonBody(req)
        const version = collab.createVersion(id, {
          label: cleanText(body.label, 120),
          by: cleanText(body.by, 60),
          auto: false
        })
        return sendJson(res, 201, { version })
      }
      throw new HttpError(405, 'Method not allowed.')
    }
    if (!isValidId(subId)) throw new HttpError(404, 'Version not found.')
    if (method === 'GET') {
      const state = store.readVersion(id, subId)
      if (!state) throw new HttpError(404, 'Version not found.')
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': state.byteLength,
        'Cache-Control': 'no-store'
      })
      return res.end(Buffer.from(state))
    }
    if (method === 'DELETE') {
      if (!store.removeVersion(id, subId)) throw new HttpError(404, 'Version not found.')
      return sendJson(res, 200, { ok: true })
    }
    throw new HttpError(405, 'Method not allowed.')
  }

  throw new HttpError(404, 'Not found.')
}

// ── static files ───────────────────────────────────────────────────────────

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json'
}
const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.svg', '.txt', '.map', '.webmanifest'])
const gzipCache = new Map()

const serveStatic = (req, res, url) => {
  const rel = decodeURIComponent(url.pathname)
  if (rel.includes('\0')) throw new HttpError(400, 'Bad request.')
  let file = path.join(DIST_DIR, path.normalize(rel))
  if (file !== DIST_DIR && !file.startsWith(DIST_DIR + path.sep)) throw new HttpError(403, 'Forbidden.')

  let stat = null
  try { stat = fs.statSync(file) } catch {}
  if (!stat || !stat.isFile()) {
    // Anything that is not a real file is an app route; let the client-side router handle it.
    if (path.extname(rel)) throw new HttpError(404, 'Not found.')
    file = path.join(DIST_DIR, 'index.html')
    try { stat = fs.statSync(file) } catch {
      throw new HttpError(503, 'The web app has not been built yet. Run "npm run build" first.')
    }
  }

  const ext = path.extname(file)
  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin'
  }
  let body = fs.readFileSync(file)
  if (COMPRESSIBLE.has(ext) && /\bgzip\b/.test(String(req.headers['accept-encoding'] || '')) && body.length > 1024) {
    const key = `${file}:${stat.mtimeMs}`
    let gz = gzipCache.get(key)
    if (!gz) {
      gz = zlib.gzipSync(body)
      gzipCache.set(key, gz)
    }
    body = gz
    headers['Content-Encoding'] = 'gzip'
    headers.Vary = 'Accept-Encoding'
  }
  headers['Content-Length'] = body.length
  res.writeHead(200, headers)
  res.end(req.method === 'HEAD' ? undefined : body)
}

// ── server ─────────────────────────────────────────────────────────────────

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://localhost')
  try {
    if (url.pathname === '/healthz') return sendJson(res, 200, { ok: true })
    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return await handleApi(req, res, url)
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed.')
    return serveStatic(req, res, url)
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500
    if (status === 500) console.error('[http]', err)
    if (res.headersSent) return res.end()
    sendJson(res, status, { error: status === 500 ? 'Something went wrong on the server.' : err.message })
  }
})

const wss = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 * 1024 })

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url || '/', 'http://localhost')
  const match = /^\/ws\/([A-Za-z0-9_-]+)$/.exec(url.pathname)
  const reject = (status, text) => {
    socket.write(`HTTP/1.1 ${status} ${text}\r\nConnection: close\r\n\r\n`)
    socket.destroy()
  }
  if (!match) return reject(404, 'Not Found')
  if (!isAuthed(req)) return reject(401, 'Unauthorized')
  if (!store.get(match[1])) return reject(404, 'Not Found')
  wss.handleUpgrade(req, socket, head, (ws) => collab.handleConnection(ws, match[1]))
})

server.listen(PORT, HOST, () => {
  console.log(`CollabWriter is running on http://localhost:${PORT}`)
  console.log(`  scripts are stored in ${store.dir}`)
  console.log(PASSWORD
    ? '  password protection is ON'
    : '  password protection is OFF — set APP_PASSWORD before putting this on the internet')
})

let shuttingDown = false
const shutdown = () => {
  if (shuttingDown) return
  shuttingDown = true
  collab.flushAll()
  for (const client of wss.clients) client.terminate()
  server.close(() => process.exit(0))
  setTimeout(() => process.exit(0), 1500).unref()
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
