// Who you are to your co-writers: a display name and a cursor color, kept in
// this browser. There are no accounts.

import { type CollabUser } from './editor/createEditor'

export const USER_COLORS = [
  '#e5532d', '#2f6fed', '#0f9d76', '#b4489b', '#c98a04', '#6d5bd0', '#0e8fb3', '#d1406e',
]

const KEY = 'collabwriter:user'

export function loadUser(): CollabUser | null {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) || 'null')
    if (raw && typeof raw.name === 'string' && raw.name.trim() && typeof raw.color === 'string') {
      return { name: raw.name.trim().slice(0, 30), color: raw.color }
    }
  } catch {
    // fall through
  }
  return null
}

export function saveUser(user: CollabUser): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(user))
  } catch {
    // storage unavailable: the name simply will not be remembered
  }
}

export const randomColor = (): string => USER_COLORS[Math.floor(Math.random() * USER_COLORS.length)]

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

export function loadPref<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(`collabwriter:${key}`)
    return raw === null ? fallback : (JSON.parse(raw) as T)
  } catch {
    return fallback
  }
}

export function savePref(key: string, value: unknown): void {
  try {
    localStorage.setItem(`collabwriter:${key}`, JSON.stringify(value))
  } catch {
    // ignore
  }
}
