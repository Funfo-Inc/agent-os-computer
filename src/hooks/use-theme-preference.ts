"use client";

import * as React from "react";

import {
  DEFAULT_FONT_SIZE,
  DEFAULT_THEME_PREFERENCE,
  FONT_SIZE_STORAGE_KEY,
  THEME_STORAGE_KEY,
  parseFontSize,
  parseThemePreference,
} from "@/lib/theme";

/** A browser preference shared by its picker, the document, and other tabs. */
function browserPreference<T extends string | number>(
  key: string,
  defaultValue: T,
  parse: (raw: string | null) => T,
) {
  const changedEvent = `${key}-changed`;
  let unsaved: T | undefined;

  function read(): T {
    if (unsaved !== undefined) return unsaved;
    try {
      return parse(window.localStorage.getItem(key));
    } catch {
      return defaultValue;
    }
  }

  function set(next: T) {
    try {
      window.localStorage.setItem(key, String(next));
      unsaved = undefined;
    } catch {
      // Storage can allow reads but reject writes. Keep the choice for this tab.
      unsaved = next;
    }
    window.dispatchEvent(new CustomEvent(changedEvent, { detail: next }));
  }

  function subscribe(onChange: () => void) {
    const onStorage = (event: StorageEvent) => {
      if (event.key === null || event.key === key) {
        unsaved = undefined;
        onChange();
      }
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener(changedEvent, onChange);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener(changedEvent, onChange);
    };
  }

  function usePreference(): [T, (next: T) => void] {
    return [React.useSyncExternalStore(subscribe, read, () => defaultValue), set];
  }

  return { read, usePreference };
}

export const { read: readStoredPreference, usePreference: useThemePreference } =
  browserPreference(THEME_STORAGE_KEY, DEFAULT_THEME_PREFERENCE, parseThemePreference);

export const { read: readStoredFontSize, usePreference: useFontSizePreference } =
  browserPreference(FONT_SIZE_STORAGE_KEY, DEFAULT_FONT_SIZE, parseFontSize);

/** Whether the device's own setting is dark. */
export function useSystemDark(query: string): boolean {
  return React.useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query);
      list.addEventListener("change", onChange);
      return () => list.removeEventListener("change", onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}
