// The realtime voices this runtime offers, and the default.
//
// Deliberately dependency-free (no imports at all): the control plane's
// fallback copy (src/lib/voice/realtime-voices.ts) keeps parity with this list
// via a test that imports THIS file across the package boundary — and the root
// CI job does not install the runtime's node_modules, so anything imported
// here must resolve with none. Same arrangement as voice-token.ts.

/**
 * Every voice the GA realtime API accepts (openai's realtime types are the
 * source of truth). Order is presentation order: the two OpenAI recommends for
 * the realtime models first (marin is our default), the rest alphabetical. The
 * control plane renders whatever list the runtime reports, so an API addition
 * only needs this constant updated.
 */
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

export type RealtimeVoice = (typeof REALTIME_VOICES)[number];

export const DEFAULT_REALTIME_VOICE: RealtimeVoice = "marin";

export function isRealtimeVoice(value: unknown): value is RealtimeVoice {
  return typeof value === "string" && (REALTIME_VOICES as readonly string[]).includes(value);
}
