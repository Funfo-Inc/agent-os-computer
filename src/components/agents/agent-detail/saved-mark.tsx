"use client";

import { Check } from "lucide-react";
import * as React from "react";

import { useT } from "@/lib/i18n";

/** How long "Saved" stays up after a choice that saves on the click. */
const SAVED_MARK_MS = 4000;

/**
 * For a setting with no Save button: `show()` after the save went through, and
 * `saved` is true for a few seconds. `clear()` when the next save starts, so a
 * mark from the last choice never reads as the answer to this one.
 */
export function useSavedMark() {
  const [saved, setSaved] = React.useState(false);
  const timer = React.useRef<number | null>(null);

  const stopTimer = React.useCallback(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);
  const clear = React.useCallback(() => {
    stopTimer();
    setSaved(false);
  }, [stopTimer]);
  const show = React.useCallback(() => {
    stopTimer();
    setSaved(true);
    timer.current = window.setTimeout(() => {
      timer.current = null;
      setSaved(false);
    }, SAVED_MARK_MS);
  }, [stopTimer]);
  React.useEffect(() => stopTimer, [stopTimer]);

  return { saved, show, clear };
}

/**
 * "Saved", beside the question it answers. The wrapper stays mounted so the
 * change is announced to screen readers too.
 */
export function SavedMark({ shown }: { shown: boolean }) {
  const t = useT();
  return (
    <span
      role="status"
      aria-live="polite"
      className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400"
    >
      {shown ? (
        <>
          <Check className="size-3" />
          {t("Saved")}
        </>
      ) : null}
    </span>
  );
}
