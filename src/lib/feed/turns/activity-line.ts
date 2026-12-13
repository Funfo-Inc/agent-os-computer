/**
 * The one line under an agent's reply that stands for its steps: what it says,
 * and whether opening it shows anything the line doesn't already say. Shared by
 * group and Project replies (the reply card's steps, some with details) and the
 * DM teammate exchange (step labels only).
 *
 * Pure and client-safe.
 */

import { CARD_COPY, detectCardLang, type CardLang } from "./card-steps";

/** A step label alone, or a reply card's step with its bounded, redacted details. */
export type ActivityStep =
  | string
  | { id?: string; label: string; status?: "working" | "done" | "failed"; input?: string; result?: string; detail?: string };

const LEADING_EMOJI = /^\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*\s*/u;
/** What the agent computer leads a footer with ("✓ 4 steps · 38s"); the line shows an icon instead. */
const STATUS_GLYPH = /^[✓⏹↓]\uFE0F?\s*/u;
/** "1 step" in every card language: the part of a footer that a lone step's name replaces. */
const ONE_STEP = new Set(Object.values(CARD_COPY).map((copy) => copy.steps(1)));

export function stepHasDetail(step: ActivityStep): boolean {
  return typeof step !== "string" && Boolean(step.input || step.result);
}

export type ActivityLine = {
  /** The line's words; null when the card has steps but nothing to say about them. */
  text: string | null;
  /** The line names the reply's only step, so a list under it would repeat it. */
  namesOnlyStep: boolean;
  /** Opening the line shows something it doesn't already say. */
  canOpen: boolean;
};

export function activityLine(input: {
  working: boolean;
  /** While working: the agent's own note, or the step it is on. */
  workingLabel: string | null;
  /** The footer ("✓ 4 steps · 38s"), or while working a count ("3 steps · 12s"). */
  statusLine: string | null;
  steps: readonly ActivityStep[];
  /** The app's language: what a settled card without a footer counts its steps in when their labels don't say. */
  lang: CardLang;
  /** The most steps `steps` can hold. At the cap its length is not the count. */
  cap?: number;
}): ActivityLine {
  const { steps } = input;
  const only = steps.length === 1 ? steps[0] : null;
  const onlyName =
    only === null ? null : (typeof only === "string" ? only : only.label).replace(LEADING_EMOJI, "").trim() || null;
  const status = input.statusLine?.replace(STATUS_GLYPH, "").trim() || null;
  const workingLabel = input.workingLabel?.trim() || null;

  let text: string | null = null;
  let namesOnlyStep = false;
  if (input.working) {
    text = [workingLabel, status].filter(Boolean).join(" · ") || null;
    namesOnlyStep = onlyName !== null && workingLabel === onlyName;
  } else if (status) {
    // "1 step · 9s" says less than the step's own name: "Searching the web · 9s".
    const parts = status.split(" · ");
    const count = onlyName === null ? -1 : parts.findIndex((part) => ONE_STEP.has(part));
    if (count >= 0 && onlyName !== null) {
      parts[count] = onlyName;
      namesOnlyStep = true;
    }
    text = parts.join(" · ");
  } else if (only !== null && typeof only !== "string" && onlyName !== null) {
    text = onlyName;
    namesOnlyStep = true;
  } else if (steps.length > 1 && typeof steps[0] !== "string" && steps.length < (input.cap ?? Infinity)) {
    // A card that ended without its footer. Label-only steps are folded
    // ("×3") and capped, so their number is not a count. The count is in the
    // steps' own language, so the line and the list under it read as one.
    text = CARD_COPY[detectCardLang(steps[0].label) ?? input.lang].steps(steps.length);
  }

  const canOpen = steps.length > 1 || (only !== null && (!namesOnlyStep || stepHasDetail(only)));
  return { text, namesOnlyStep, canOpen };
}
