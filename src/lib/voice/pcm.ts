// PCM conversions for the browser voice client.
//
// The realtime session's web codec is `audio/pcm` at 24 kHz: signed 16-bit
// little-endian mono, base64 on the wire. The browser gives us Float32 in
// [-1, 1] and wants Float32 back for playback, so every frame crosses this
// boundary twice per call. Kept pure and separate from the AudioContext so the
// conversion — the part that is silently wrong rather than loudly broken if
// you get endianness or clamping fixed — is testable in Node.

/** What the session speaks. AudioContext is asked for the same rate. */
export const VOICE_SAMPLE_RATE = 24000;

/**
 * Float32 [-1, 1] → base64 PCM16 LE.
 *
 * Clamping before scaling is not optional: a sample slightly outside the range
 * (which browsers do produce) would wrap around the Int16 boundary and turn a
 * loud moment into a burst of noise rather than clipping cleanly.
 */
export function floatToPcm16Base64(samples: ArrayLike<number>): string {
  const buffer = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]!));
    // Asymmetric scale: Int16 runs -32768..32767, so the negative side has one
    // more step than the positive.
    view.setInt16(i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }
  return bytesToBase64(new Uint8Array(buffer));
}

/** base64 PCM16 LE → Float32 [-1, 1], for an AudioBuffer. */
export function pcm16Base64ToFloat(base64: string): Float32Array<ArrayBuffer> {
  const bytes = base64ToBytes(base64);
  // An odd byte count means a truncated frame; drop the dangling byte rather
  // than reading past the end.
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
  const out = new Float32Array(new ArrayBuffer(sampleCount * 4));
  for (let i = 0; i < sampleCount; i += 1) {
    const value = view.getInt16(i * 2, true);
    out[i] = value < 0 ? value / 0x8000 : value / 0x7fff;
  }
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  // Chunked because a spread over a large array blows the call-stack limit —
  // at 24 kHz a few seconds of audio is already past it.
  let binary = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return typeof btoa === "function" ? btoa(binary) : Buffer.from(binary, "binary").toString("base64");
}

export function base64ToBytes(base64: string): Uint8Array {
  if (typeof atob === "function") {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }
  return new Uint8Array(Buffer.from(base64, "base64"));
}
