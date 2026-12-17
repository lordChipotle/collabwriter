// Client for the server's JSON API.

export interface ScriptMeta {
  id: string
  title: string
  author: string
  createdAt: number
  updatedAt: number
}

export interface VersionMeta {
  id: string
  createdAt: number
  label: string
  by: string
  auto: boolean
}

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response
  try {
    res = await fetch(path, {
      method,
      headers: body === undefined ? { Accept: 'application/json' } : { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
  } catch {
    throw new ApiError(0, 'Could not reach the server. Check your connection and try again.')
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error || `Request failed (${res.status}).`)
  return data as T
}

const toBase64 = (bytes: Uint8Array): string => {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

export const api = {
  session: () => request<{ authRequired: boolean; authed: boolean }>('GET', '/api/session'),
  login: (password: string) => request<{ ok: true }>('POST', '/api/login', { password }),
  logout: () => request<{ ok: true }>('POST', '/api/logout', {}),

  listScripts: () => request<{ scripts: ScriptMeta[] }>('GET', '/api/scripts').then((r) => r.scripts),
  getScript: (id: string) => request<{ script: ScriptMeta }>('GET', `/api/scripts/${id}`).then((r) => r.script),
  createScript: (title: string, state?: Uint8Array) =>
    request<{ script: ScriptMeta }>('POST', '/api/scripts', { title, ...(state ? { state: toBase64(state) } : {}) }).then((r) => r.script),
  renameScript: (id: string, title: string) =>
    request<{ script: ScriptMeta }>('PATCH', `/api/scripts/${id}`, { title }).then((r) => r.script),
  deleteScript: (id: string) => request<{ ok: true }>('DELETE', `/api/scripts/${id}`),
  duplicateScript: (id: string) => request<{ script: ScriptMeta }>('POST', `/api/scripts/${id}/duplicate`, {}).then((r) => r.script),

  listVersions: (id: string) => request<{ versions: VersionMeta[] }>('GET', `/api/scripts/${id}/versions`).then((r) => r.versions),
  createVersion: (id: string, label: string, by: string) =>
    request<{ version: VersionMeta }>('POST', `/api/scripts/${id}/versions`, { label, by }).then((r) => r.version),
  deleteVersion: (id: string, versionId: string) => request<{ ok: true }>('DELETE', `/api/scripts/${id}/versions/${versionId}`),
  async getVersion(id: string, versionId: string): Promise<Uint8Array> {
    const res = await fetch(`/api/scripts/${id}/versions/${versionId}`)
    if (!res.ok) throw new ApiError(res.status, 'Could not load that version.')
    return new Uint8Array(await res.arrayBuffer())
  },
}
