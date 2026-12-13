// The realtime voices the voice-channel UI offers.
//
// The RUNTIME is the source of truth: its settings endpoint reports the list it
// actually supports, and the UI renders that. This copy exists only as the
// fallback when the runtime can't be asked (asleep, or an image predating the
// endpoint) — same standalone-package split as voice-token.ts, and a parity
// test keeps the two lists identical.

export const REALTIME_VOICES = [
  "marin",
  "cedar",
  "alloy",
  "ash",
  "ballad",
  "coral",
  "echo",
  "sage",
  "shimmer",
  "verse",
] as const;

export const DEFAULT_REALTIME_VOICE = "marin";

export function isRealtimeVoice(value: unknown): value is (typeof REALTIME_VOICES)[number] {
  return typeof value === "string" && (REALTIME_VOICES as readonly string[]).includes(value);
}
