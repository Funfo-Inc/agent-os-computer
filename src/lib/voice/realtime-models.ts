// The realtime models the voice-channel UI offers.
//
// The RUNTIME is the source of truth: its settings endpoint reports the list
// it actually supports, and the UI renders that. This copy exists only as the
// fallback when the runtime can't be asked (asleep, or an image predating the
// model field) — same standalone-package split as realtime-voices.ts, and a
// parity test keeps the two lists identical.

export const REALTIME_MODELS = ["gpt-realtime-2.1-mini", "gpt-realtime-2.1"] as const;

export const DEFAULT_REALTIME_MODEL = "gpt-realtime-2.1-mini";

export function isRealtimeModel(value: unknown): value is (typeof REALTIME_MODELS)[number] {
  return typeof value === "string" && (REALTIME_MODELS as readonly string[]).includes(value);
}
