"use client";

import * as React from "react";

import {
  readComposerQueue,
  writeComposerQueue,
  type QueuedComposerMessage,
} from "@/lib/chat/composer-queue";

export type ComposerQueue = {
  entries: QueuedComposerMessage[];
  /** Park a message; returns the entry it became. */
  enqueue: (
    message: Omit<QueuedComposerMessage, "id" | "queuedAt">,
  ) => QueuedComposerMessage;
  /** Take one entry out (to send it, edit it, or drop it). Null if gone. */
  remove: (id: string) => QueuedComposerMessage | null;
  /**
   * Change one entry in place, keeping its position: a steer marker going on
   * or coming off. A no-op when the entry is gone.
   */
  patch: (
    id: string,
    change: (entry: QueuedComposerMessage) => QueuedComposerMessage,
  ) => void;
};

function newEntryId(): string {
  return typeof globalThis.crypto?.randomUUID === "function"
    ? globalThis.crypto.randomUUID()
    : `q_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * The thread's queue of messages waiting for the running reply to end, kept
 * in state and mirrored to browser storage under `storageKey` (see
 * `@/lib/chat/composer-queue` for what is stored and why).
 *
 * Same three rules as the draft persistence hook, for the same reasons:
 * restore runs in an effect (never in initial state — hydration), restore
 * never overwrites entries already queued this mount, and an empty queue only
 * clears storage once it has held something — under React's development
 * double-mount the first empty render would otherwise wipe the very queue the
 * restore effect is about to load.
 *
 * `remove` answers synchronously from a mirror of the latest entries, so a
 * click handler can hand the removed entry straight to a send without waiting
 * for a re-render.
 */
export function useComposerQueue(storageKey: string | null): ComposerQueue {
  const [entries, setEntries] = React.useState<QueuedComposerMessage[]>([]);
  // Mirror of the latest entries for the synchronous `remove` below. Updated
  // in place by `enqueue`/`remove` themselves (so back-to-back calls in one
  // tick see each other) and re-synced after every commit (the restore).
  const entriesRef = React.useRef(entries);
  React.useEffect(() => {
    entriesRef.current = entries;
  }, [entries]);
  const restoredKeyRef = React.useRef<string | null>(null);
  const hadEntriesRef = React.useRef(false);

  React.useEffect(() => {
    if (!storageKey || restoredKeyRef.current === storageKey) return;
    restoredKeyRef.current = storageKey;
    const stored = readComposerQueue(storageKey);
    if (stored.length === 0) return;
    setEntries((current) => (current.length > 0 ? current : stored));
  }, [storageKey]);

  React.useEffect(() => {
    if (entries.length > 0) hadEntriesRef.current = true;
    if (!storageKey) return;
    if (restoredKeyRef.current !== storageKey) return;
    if (entries.length === 0 && !hadEntriesRef.current) return;
    writeComposerQueue(storageKey, entries);
  }, [entries, storageKey]);

  const enqueue = React.useCallback<ComposerQueue["enqueue"]>((message) => {
    const entry: QueuedComposerMessage = {
      ...message,
      id: newEntryId(),
      queuedAt: Date.now(),
    };
    entriesRef.current = [...entriesRef.current, entry];
    setEntries((current) => [...current, entry]);
    return entry;
  }, []);

  const remove = React.useCallback<ComposerQueue["remove"]>((id) => {
    const entry = entriesRef.current.find((item) => item.id === id) ?? null;
    if (!entry) return null;
    entriesRef.current = entriesRef.current.filter((item) => item.id !== id);
    setEntries((current) => current.filter((item) => item.id !== id));
    return entry;
  }, []);

  const patch = React.useCallback<ComposerQueue["patch"]>((id, change) => {
    if (!entriesRef.current.some((item) => item.id === id)) return;
    const apply = (items: QueuedComposerMessage[]) =>
      items.map((item) => (item.id === id ? change(item) : item));
    entriesRef.current = apply(entriesRef.current);
    setEntries(apply);
  }, []);

  return React.useMemo(
    () => ({ entries, enqueue, remove, patch }),
    [entries, enqueue, remove, patch],
  );
}
