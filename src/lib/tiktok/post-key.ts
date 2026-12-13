import { createHash } from "node:crypto";

/**
 * The key one post's settings are kept under: the agent's own arguments,
 * hashed. The agent computer computes the same value
 * (apps/mastra-runtime/src/tools/tiktok-api.ts `tiktokPostKey`); the same
 * test vector on both sides keeps them equal. Server only (Node crypto).
 */
export function tiktokPostKey(input: { video: string; caption: string }): string {
  return createHash("sha256").update(JSON.stringify([input.video, input.caption])).digest("hex");
}
