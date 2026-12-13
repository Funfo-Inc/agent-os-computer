type InstallOptions = { createAgent?: boolean; upgradePlan?: boolean; update?: boolean };
type InstallResult = { ok: true; alreadyInstalled: boolean } | { ok: false; stage?: string; error: string };

export function requestToolInstall(apiFetch: typeof fetch, toolKey: string, options?: InstallOptions) {
  return apiFetch(
    `/api/integrations/runtime-tools/${encodeURIComponent(toolKey)}/install`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // `upgradePlan` defaults to FALSE, unlike `createAgent`: resizing the
      // workspace's runtime is the owner's decision, never implied by an
      // install.
      body: JSON.stringify({
        createAgent: options?.createAgent ?? true,
        upgradePlan: options?.upgradePlan === true,
        // Reinstall an installed CLI at its latest release (Settings → CLI).
        update: options?.update === true,
      }),
    },
  );
}

/** A successful HTTP response opens the stream. Only its final result confirms the install. */
export async function readToolInstallResult(
  body: ReadableStream<Uint8Array>,
  onStage?: (stage: string) => void,
): Promise<InstallResult> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let finalResult: InstallResult | null = null;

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
    } catch {
      return;
    }
    const event = parsed as {
      type?: string;
      stage?: string;
      ok?: boolean;
      error?: string;
      alreadyInstalled?: boolean;
    };
    if (event.type === "stage" && typeof event.stage === "string") {
      onStage?.(event.stage);
      return;
    }
    if (event.type === "result") {
      finalResult =
        event.ok === true
          ? { ok: true, alreadyInstalled: event.alreadyInstalled === true }
          : {
              ok: false,
              stage: event.stage,
              error: event.error ?? "install failed",
            };
    }
  };

  for (;;) {
    const { value, done } = await reader.read();
    if (value) buffer += decoder.decode(value, { stream: true });
    if (done) buffer += decoder.decode();
    while (true) {
      const a = buffer.indexOf("\n\n");
      const b = buffer.indexOf("\r\n\r\n");
      const idx = a === -1 ? b : b === -1 ? a : Math.min(a, b);
      if (idx === -1) break;
      const sepLen = buffer.startsWith("\r\n\r\n", idx) ? 4 : 2;
      const event = buffer.slice(0, idx);
      buffer = buffer.slice(idx + sepLen);
      handleEvent(event);
    }
    if (done) {
      if (buffer.length > 0) handleEvent(buffer);
      break;
    }
  }

  const result = finalResult as InstallResult | null;
  if (!result) {
    throw new Error("install stream closed before reporting a result");
  }
  return result;
}
