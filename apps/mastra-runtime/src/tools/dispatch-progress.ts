import { z } from "zod";

import { stepLabel } from "../live-card.js";
import { isRecord } from "./common.js";

/** Bound the saved result and every live snapshot; the count covers all steps. */
export const MAX_DISPATCH_STEPS = 100;
export const dispatchProgressSchema = z.object({
  started_at: z.number(),
  finished_at: z.number().nullable(),
  step_count: z.number().int().nonnegative(),
  steps: z
    .array(z.object({ tool: z.string(), error: z.boolean() }))
    .max(MAX_DISPATCH_STEPS),
});
export type DispatchProgress = z.infer<typeof dispatchProgressSchema>;

/** Tool identities only: never persist arguments, file paths or tool outputs. */
export function createDispatchProgress(now: () => number = Date.now) {
  const startedAt = now();
  let count = 0;
  const steps: { id: string; tool: string; error: boolean }[] = [];
  return {
    onChunk(value: unknown): boolean {
      if (!isRecord(value)) return false;
      const payload = isRecord(value.payload) ? value.payload : value;
      const id =
        typeof payload.toolCallId === "string" ? payload.toolCallId : "";
      if (value.type === "tool-call") {
        const tool =
          typeof payload.toolName === "string" ? payload.toolName : "";
        if (!stepLabel(tool, "en")) return false;
        if (id && steps.some((step) => step.id === id)) return false;
        count += 1;
        steps.push({ id, tool, error: false });
        if (steps.length > MAX_DISPATCH_STEPS) steps.shift();
        return true;
      }
      if (
        value.type === "tool-error" ||
        (value.type === "tool-result" && payload.isError === true)
      ) {
        const step = id ? steps.find((step) => step.id === id) : undefined;
        if (step && !step.error) {
          step.error = true;
          return true;
        }
      }
      return false;
    },
    snapshot(finished = false): DispatchProgress {
      return {
        started_at: startedAt,
        finished_at: finished ? Math.max(startedAt, now()) : null,
        step_count: count,
        steps: steps.map(({ tool, error }) => ({ tool, error })),
      };
    },
  };
}
