import type { ProvisioningStage } from "@/lib/api/runtime-provisioning";

export type ProvisionStreamResult =
  | {
      ok: true;
      warning: string | null;
      tenant?: { slug?: string };
    }
  | { ok: false; stage?: string; error?: string };

// Display label for each provisioning stage emitted by the SSE stream.
// English keys live here and `useT()` callers pick up JP/ZH-CN translations
// from the i18n dictionary. Keep this aligned with `PROVISIONING_STAGES`.
export const PROVISION_STAGE_LABEL: Record<ProvisioningStage, string> = {
  "create-runtime": "Creating agent computer…",
  warmup: "Waking the new VM…",
  "agent-seed": "Seeding default agents…",
  "install-system": "Installing system packages…",
  "install-runtime": "Installing agent computer dependencies…",
  "runtime-start": "Starting the agent computer service…",
  probe: "Health-checking the agent computer…",
  finalize: "Wrapping up…",
  done: "Done!",
};

/**
 * Read Server-Sent Events from provisioning POST endpoints and drive
 * `onStage` as each `{ type: "stage" }` event arrives.
 *
 * We deliberately don't use native `EventSource`: it only supports GET and
 * provisioning endpoints are POST.
 */
export async function consumeProvisionStream(
  body: ReadableStream<Uint8Array>,
  onStage: (stage: ProvisioningStage) => void,
): Promise<ProvisionStreamResult | null> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let result: ProvisionStreamResult | null = null;

  const handleEvent = (rawEvent: string) => {
    const dataLines: string[] = [];
    for (const line of rawEvent.split("\n")) {
      if (!line || line.startsWith(":")) continue;
      if (line.startsWith("data:")) {
        const value = line.slice(5);
        dataLines.push(value.startsWith(" ") ? value.slice(1) : value);
      }
    }
    if (dataLines.length === 0) return;

    const payload = dataLines.join("\n");
    let parsed: unknown;
    try {
      parsed = JSON.parse(payload);
    } catch (err) {
      console.warn("[provision-stream] dropped non-JSON event", payload, err);
      return;
    }

    const event = parsed as {
      type?: string;
      stage?: string;
      ok?: boolean;
      error?: string;
      warning?: string | null;
      tenant?: { slug?: string };
    };

    if (event.type === "stage" && typeof event.stage === "string") {
      onStage(event.stage as ProvisioningStage);
      return;
    }

    if (event.type === "result") {
      result =
        event.ok === true
          ? {
              ok: true,
              warning: event.warning ?? null,
              tenant: event.tenant,
            }
          : { ok: false, stage: event.stage, error: event.error };
    }
  };

  const flushBuffer = (final: boolean) => {
    for (;;) {
      const a = buffer.indexOf("\n\n");
      const b = buffer.indexOf("\r\n\r\n");
      const idx = a === -1 ? b : b === -1 ? a : Math.min(a, b);
      if (idx === -1) break;

      const sepLen = buffer.startsWith("\r\n\r\n", idx) ? 4 : 2;
      const event = buffer.slice(0, idx);
      buffer = buffer.slice(idx + sepLen);
      handleEvent(event);
    }

    if (final && buffer.length > 0) {
      handleEvent(buffer);
      buffer = "";
    }
  };

  for (;;) {
    const { value, done } = await reader.read();
    if (value) {
      buffer += decoder.decode(value, { stream: true });
      flushBuffer(false);
    }
    if (done) {
      buffer += decoder.decode();
      flushBuffer(true);
      break;
    }
  }

  return result;
}
