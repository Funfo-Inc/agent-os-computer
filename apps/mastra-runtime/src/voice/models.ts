// The realtime models this runtime offers, and the default.
//
// Deliberately dependency-free (no imports at all), like voices.ts: the
// control plane's fallback copy (src/lib/voice/realtime-models.ts) keeps
// parity with this list via a test that imports THIS file across the package
// boundary — and the root CI job does not install the runtime's node_modules,
// so anything imported here must resolve with none.

/**
 * The realtime speech-to-speech models a call may run on. Order is
 * presentation order: the mini (our default — fast and cheap enough for
 * every workspace out of the box) first, then the flagship for agents whose
 * calls need the extra capability. The control plane renders whatever list
 * the runtime reports, so an API addition only needs this constant updated.
 */
export const REALTIME_MODELS = ["gpt-realtime-2.1-mini", "gpt-realtime-2.1"] as const;

export type RealtimeModel = (typeof REALTIME_MODELS)[number];

export const DEFAULT_REALTIME_MODEL: RealtimeModel = "gpt-realtime-2.1-mini";

export function isRealtimeModel(value: unknown): value is RealtimeModel {
  return typeof value === "string" && (REALTIME_MODELS as readonly string[]).includes(value);
}
