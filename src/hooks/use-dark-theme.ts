import * as React from "react"

function subscribeToThemeClass(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] })
  return () => observer.disconnect()
}

const isDarkNow = () => document.documentElement.classList.contains("dark")
const isDarkOnServer = () => false

/**
 * Whether the app theme is currently dark — i.e. the Tailwind `.dark` class
 * (see `@custom-variant dark` in globals.css) is present on `<html>`. Follows
 * class changes, so a theme switch needs no remount.
 *
 * The class is read on the first client render, never in an effect after it: a
 * component that mounts in dark mode must not render light first. A frame that
 * builds its document from this value (`SandboxedHtmlFrame`) would otherwise
 * load a light document and replace it with the dark one a moment later, and
 * Chrome leaves a frame blank when its document is replaced right after the
 * frame is inserted.
 */
export function useIsDarkTheme(): boolean {
  return React.useSyncExternalStore(subscribeToThemeClass, isDarkNow, isDarkOnServer)
}
