import "server-only";

import { tenantRuntimeFetch } from "@/lib/runtime/client";
import {
  readRunEventPages,
  type RunEventPage,
  type RunEventRead,
  type RuntimeRunEvent,
} from "@/lib/runtime/run-event-pages";

export type { RunEventRead, RuntimeRunEvent } from "@/lib/runtime/run-event-pages";

/**
 * A run's events from its agent computer, page by page (see
 * `run-event-pages.ts`). `types` narrows the read to the agent-stream frames
 * the caller uses, so it does not pay for tool results it never looks at.
 */
export async function forEachRunEventPage(input: {
  tenantId: string;
  runtimeRunId: string;
  types?: readonly string[];
  signal?: AbortSignal;
  onPage: (events: RuntimeRunEvent[]) => void | Promise<void>;
}): Promise<RunEventRead> {
  return readRunEventPages({
    types: input.types,
    onPage: input.onPage,
    fetchPage: async (query) => {
      const { response } = await tenantRuntimeFetch(
        input.tenantId,
        `/admin/background-runs/${encodeURIComponent(input.runtimeRunId)}/events?${query}`,
        { method: "GET", signal: input.signal },
      );
      if (!response.ok) {
        const text = await response.text().catch(() => "");
        return { ok: false, status: response.status, text };
      }
      const body = (await response.json().catch(() => null)) as RunEventPage | null;
      return { ok: true, body };
    },
  });
}

/** Every event of the given frame types, collected. For the narrow reads. */
export async function fetchRunEvents(input: {
  tenantId: string;
  runtimeRunId: string;
  types?: readonly string[];
  signal?: AbortSignal;
}): Promise<RuntimeRunEvent[] | null> {
  const events: RuntimeRunEvent[] = [];
  const read = await forEachRunEventPage({
    ...input,
    onPage: (page) => {
      events.push(...page);
    },
  });
  return read.ok ? events : null;
}
