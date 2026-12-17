// A two-route app does not need a routing library.

import { useSyncExternalStore } from 'react'

export type Route = { name: 'home' } | { name: 'script'; id: string }

const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  window.addEventListener('popstate', listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('popstate', listener)
  }
}

export function navigate(path: string): void {
  if (path !== location.pathname) history.pushState(null, '', path)
  listeners.forEach((listener) => listener())
}

export function parseRoute(pathname: string): Route {
  const match = /^\/s\/([A-Za-z0-9_-]{6,40})\/?$/.exec(pathname)
  return match ? { name: 'script', id: match[1] } : { name: 'home' }
}

export function useRoute(): Route {
  const pathname = useSyncExternalStore(subscribe, () => location.pathname)
  return parseRoute(pathname)
}

export const scriptPath = (id: string) => `/s/${id}`
