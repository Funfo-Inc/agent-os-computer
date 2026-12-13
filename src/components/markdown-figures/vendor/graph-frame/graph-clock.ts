"use client"

import { useSyncExternalStore } from "react"

export function parseInstant(value: Date | number | string) {
  if (value instanceof Date) {
    return value.getTime()
  }

  if (typeof value === "number") {
    return Number.isFinite(value) ? value : Number.NaN
  }

  return Date.parse(value)
}

export function pad2(value: number) {
  return String(Math.trunc(value)).padStart(2, "0")
}

export function formatHms(ms: number) {
  const total = Math.max(0, Math.floor(ms / 1000))
  const days = Math.floor(total / 86400)
  const hours = Math.floor((total % 86400) / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  const clock = `${pad2(hours)}:${pad2(minutes)}:${pad2(seconds)}`

  if (days > 0) {
    return `${days}d ${clock}`
  }

  return clock
}

export function formatAgo(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000))

  if (seconds < 60) {
    return `${seconds}s ago`
  }

  const minutes = Math.floor(seconds / 60)

  if (minutes < 60) {
    return `${minutes}m ago`
  }

  const hours = Math.floor(minutes / 60)

  if (hours < 48) {
    return `${hours}h ago`
  }

  return `${Math.floor(hours / 24)}d ago`
}

export function formatClock(ms: number) {
  const date = new Date(ms)

  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`
}

// Agent OS: one clock for every visible chat/Page timer. No clock on the
// server; pause while the tab is hidden and release it after the last unmount.
const listeners = new Set<() => void>()
let now: number | null = null
let interval: ReturnType<typeof setInterval> | undefined
function tick() {
  now = Math.floor(Date.now() / 1000) * 1000
  for (const notify of listeners) notify()
}
function visibility() {
  clearInterval(interval)
  interval = undefined
  if (!document.hidden && listeners.size) {
    tick()
    interval = setInterval(tick, 1000)
  }
}
function subscribe(notify: () => void) {
  listeners.add(notify)
  if (listeners.size === 1) {
    document.addEventListener("visibilitychange", visibility)
    visibility()
  }
  return () => {
    listeners.delete(notify)
    if (!listeners.size) {
      clearInterval(interval)
      interval = undefined
      document.removeEventListener("visibilitychange", visibility)
    }
  }
}
export function useGraphNow() {
  return useSyncExternalStore(subscribe, () => now, () => null)
}
