"use client";

import * as React from "react";

import {
  readComposerDraft,
  writeComposerDraft,
  type ComposerDraft,
} from "@/lib/chat/composer-drafts";

/**
 * How long the composer sits idle before the draft is written. Long enough
 * that a burst of typing is one write, short enough that a draft is safe by
 * the time a hand reaches the mouse — and the flush paths below cover the
 * window regardless.
 */
const WRITE_DEBOUNCE_MS = 300;

/**
 * Keeps `draft` mirrored in browser storage under `storageKey`, and hands
 * whatever was left there to `restore` when the composer mounts (the text,
 * the uploaded files it refers to, and the names of files to attach again).
 * See `@/lib/chat/composer-drafts` for what is stored and why it stays local.
 *
 * Three rules make this safe to drop into a controlled composer:
 *
 * - **Restore runs in an effect, never in the initial state.** Reading storage
 *   during render would make the server and client markup differ and break
 *   hydration.
 * - **Restore never overwrites text that is already there.** A host that
 *   seeded the composer from `?q=` handed the user something they asked for
 *   just now; that wins over anything saved earlier (and then replaces it,
 *   since what is in the composer is what gets saved).
 * - **An empty composer only ever clears storage if it held text first.**
 *   Clearing is how a send drops its draft, but a composer that has never had
 *   anything in it has nothing to say about what was saved before — and under
 *   React's development double-mount it would otherwise wipe the draft
 *   between the restore effect and the render that applies it.
 *
 * Passing a null `storageKey` disables persistence entirely — the composer
 * behaves exactly as it did before.
 */
export function useComposerDraftPersistence(
  storageKey: string | null,
  draft: ComposerDraft,
  restore: (stored: ComposerDraft) => void,
): void {
  // The composer rebuilds `draft` every render (an upload's progress alone
  // does), so changes are told apart by content, not identity.
  const serialized = JSON.stringify(draft);
  // Latest values for the flush-on-the-way-out effect, which must not re-bind
  // its listener on every keystroke.
  const draftRef = React.useRef(draft);
  const restoreRef = React.useRef(restore);
  React.useLayoutEffect(() => {
    restoreRef.current = restore;
  });
  const keyRef = React.useRef(storageKey);
  // The key we have already restored for. Guards against a second restore
  // re-pasting a draft the user has since cleared by hand.
  const restoredKeyRef = React.useRef<string | null>(null);
  // Has this composer held text at any point? See the third rule above.
  const hadTextRef = React.useRef(false);
  // The last text the debounce actually wrote, so the flush below only ever
  // persists changes the debounce hasn't caught up with. Without it, closing
  // an untouched second tab on the same thread would overwrite what the tab
  // being typed in just saved.
  const writtenRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (!storageKey || restoredKeyRef.current === storageKey) return;
    restoredKeyRef.current = storageKey;
    // Text already there (a `?q=` seed) wins; see the second rule above.
    if (draftRef.current.text.length > 0) return;
    const stored = readComposerDraft(storageKey);
    if (!stored) return;
    restoreRef.current(stored);
    // The composer says once which files to attach again; the next visit
    // shouldn't repeat it.
    if (stored.dropped.length > 0) writeComposerDraft(storageKey, { ...stored, dropped: [] });
  }, [storageKey]);

  React.useEffect(() => {
    const current: ComposerDraft = JSON.parse(serialized);
    draftRef.current = current;
    keyRef.current = storageKey;
    if (current.text.length > 0) hadTextRef.current = true;
    if (!storageKey) return;
    // Don't write before the restore effect above has had its turn, or the
    // mount's empty draft would delete the very draft we're about to load.
    if (restoredKeyRef.current !== storageKey) return;
    if (current.text.length === 0 && !hadTextRef.current) return;
    const timer = setTimeout(() => {
      writeComposerDraft(storageKey, current);
      writtenRef.current = serialized;
    }, WRITE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [serialized, storageKey]);

  React.useEffect(() => {
    // The debounce above would lose the last keystrokes to a fast unmount
    // (switching threads) or a tab close, so flush on both. `pagehide` fires
    // for closes, reloads and bfcache freezes alike, which `beforeunload`
    // does not.
    const flush = () => {
      const serializedNow = JSON.stringify(draftRef.current);
      if (serializedNow === writtenRef.current) return;
      if (draftRef.current.text.length === 0 && !hadTextRef.current) return;
      writeComposerDraft(keyRef.current, draftRef.current);
      writtenRef.current = serializedNow;
    };
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, []);
}
