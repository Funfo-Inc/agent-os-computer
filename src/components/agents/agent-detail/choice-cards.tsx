"use client";

import * as React from "react";

import { cn } from "@/lib/utils";
import { SavedMark } from "./saved-mark";

export type ChoiceOption<T extends string> = {
  value: T;
  title: string;
  /** One or two sentences: what choosing this means. */
  description: string;
  /**
   * A setting that only exists under this option, shown inside its card while
   * it is the chosen one. Putting it there says what it depends on, which two
   * rows of buttons one under the other did not.
   */
  extra?: React.ReactNode;
};

/**
 * A question with a few answers, each explained where it is picked: one card
 * per answer, the chosen one marked.
 *
 * Used for who may write to a LINE or iMessage line. Two short buttons side by
 * side left the difference between the answers to a paragraph elsewhere, or to
 * nothing at all once the line was connected.
 *
 * `saved` is for a question that saves on the click: pass the flag from
 * `useSavedMark` and "Saved" appears beside the question. Leave it out where a
 * form's own button does the saving.
 */
export function ChoiceCards<T extends string>({
  label,
  options,
  value,
  disabled,
  onChange,
  saved,
}: {
  label: string;
  options: ChoiceOption<T>[];
  value: T;
  disabled?: boolean;
  onChange: (next: T) => void;
  saved?: boolean;
}) {
  const labelId = React.useId();
  return (
    <div className="space-y-1.5">
      <p className="flex flex-wrap items-center gap-x-2 text-xs font-semibold">
        <span id={labelId}>{label}</span>
        {saved === undefined ? null : <SavedMark shown={saved} />}
      </p>
      <div role="radiogroup" aria-labelledby={labelId} className="space-y-1.5">
        {options.map((option) => {
          const selected = option.value === value;
          return (
            <div
              key={option.value}
              className={cn(
                "rounded-lg border transition-colors",
                selected ? "border-transparent" : "hover:bg-muted/40",
              )}
              style={selected ? {
                // Keep the same gradient as Send around a lightly tinted surface.
                background: "linear-gradient(color-mix(in srgb, var(--button-primary-start) 6%, var(--popover)), color-mix(in srgb, var(--button-primary-start) 6%, var(--popover))) padding-box, var(--button-primary-background) border-box",
              } : undefined}
            >
              <button
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={disabled}
                onClick={() => onChange(option.value)}
                className="flex w-full items-start gap-2.5 rounded-lg px-3 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--button-primary-start)] disabled:opacity-60"
              >
                <span
                  aria-hidden
                  className={cn(
                    "mt-0.5 flex size-3.5 shrink-0 items-center justify-center rounded-full border",
                    selected ? "border-[var(--button-primary-start)]" : "border-muted-foreground/40",
                  )}
                >
                  {selected ? <span className="size-1.5 rounded-full" style={{ background: "var(--button-primary-background)" }} /> : null}
                </span>
                <span className="min-w-0 space-y-0.5">
                  <span className="block text-xs font-medium">{option.title}</span>
                  <span className="block text-[11px] leading-4 text-muted-foreground">
                    {option.description}
                  </span>
                </span>
              </button>
              {selected && option.extra ? (
                <div className="border-t border-[color-mix(in_srgb,var(--button-primary-start)_25%,transparent)] px-3 py-2.5">{option.extra}</div>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
