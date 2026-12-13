import { parseMapVisual, parseProductsVisual, VISUAL_MAX_BYTES, type VisualReference } from "./visual-artifact";

export function visualFileUrl(ref: VisualReference, mode: "inline" | "download" = "inline"): string {
  return `/api/workspace/file?${new URLSearchParams({ agent: ref.agentSlug, path: ref.path, mode })}`;
}

export async function readVisualBytes(response: Response): Promise<Uint8Array> {
  if (!response.ok || !response.body) throw new Error("Could not load this visual.");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > VISUAL_MAX_BYTES) throw new Error("This visual is too large to display inline.");
      chunks.push(value);
    }
  } finally { await reader.cancel(); }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return bytes;
}

export async function decodeVisualArtifact(bytes: Uint8Array, ref: VisualReference) {
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  const hash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  if (hash !== ref.sha256) throw new Error("This file has changed since it was presented. Ask the agent to present the new version.");
  const content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  return {
    bytes,
    content,
    map: ref.kind === "map" ? parseMapVisual(JSON.parse(content)) : null,
    products: ref.kind === "products" ? parseProductsVisual(JSON.parse(content)) : null,
  };
}
