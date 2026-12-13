"use client";

import * as React from "react";

import {
  DEFAULT_SEND_SHORTCUT,
  parseSendShortcut,
  SEND_SHORTCUT_STORAGE_KEY,
  type SendShortcut,
} from "@/lib/chat/send-shortcut";

const CHANGE_EVENT = "agent-os:chat-send-shortcut-changed";
// Keep the selection usable for this session when browser storage is blocked.
let sessionShortcut: SendShortcut | null = null;

function readShortcut(): SendShortcut {
  if (sessionShortcut) return sessionShortcut;
  try {
    return parseSendShortcut(window.localStorage.getItem(SEND_SHORTCUT_STORAGE_KEY));
  } catch {
    return DEFAULT_SEND_SHORTCUT;
  }
}

function setShortcut(value: SendShortcut) {
  try {
    window.localStorage.setItem(SEND_SHORTCUT_STORAGE_KEY, value);
    sessionShortcut = null;
  } catch {
    // The in-memory choice still reaches every composer in this tab.
    sessionShortcut = value;
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

function subscribe(onChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === SEND_SHORTCUT_STORAGE_KEY || event.key === null) onChange();
  };
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

const subscribePlatform = () => () => {};
const platformShortcut = () =>
  /Mac|iPhone|iPad|iPod/.test(navigator.platform) ? "⌘ Enter" : "Ctrl+Enter";

/** Browser preference shared by the agent landing page and every chat thread. */
export function useSendShortcut() {
  const shortcut = React.useSyncExternalStore(
    subscribe,
    readShortcut,
    () => DEFAULT_SEND_SHORTCUT,
  );
  const modifierLabel = React.useSyncExternalStore(
    subscribePlatform,
    platformShortcut,
    () => "⌘/Ctrl+Enter",
  );
  return {
    shortcut,
    setShortcut,
    modifierLabel,
    shortcutLabel: shortcut === "enter" ? "Enter" : modifierLabel,
  };
}
