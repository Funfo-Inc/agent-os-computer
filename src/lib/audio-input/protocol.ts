/** Keep uploads below the hosting platform's request-body limit. */
export const AUDIO_INPUT_MAX_BYTES = 4_000_000;
export const AUDIO_INPUT_MAX_SECONDS = 180;

export type AudioInputSettings = {
  enabled: boolean;
  hasKey: boolean;
  supported: boolean;
  canManage: boolean;
};

export const AUDIO_INPUT_ERRORS = {
  unavailable: "Audio input is unavailable. Wake the agent computer and try again.",
  upgrade: "Update the agent computer in Settings → Overview to use audio input.",
  missing_key: "Add an OpenAI API key in Settings → Providers to enable audio input.",
  disabled: "Audio input is turned off in Settings → Overview.",
  invalid_audio: "This recording format is not supported. Try another browser.",
  too_large: "The recording is too large. Try a shorter recording.",
  empty: "No speech was detected. Please try again.",
  busy: "Too many recordings are being transcribed. Please try again shortly.",
  invalid_key: "The OpenAI API key was rejected. Ask an owner or admin to check it in Settings → Keychain.",
  rate_limited: "OpenAI's transcription limit was reached. Check the API quota or try again later.",
  failed: "Could not transcribe the recording. Please try again.",
  forbidden: "Only an owner or admin can change audio input settings.",
} as const;

export function audioInputError(code: unknown): string {
  return typeof code === "string" && Object.hasOwn(AUDIO_INPUT_ERRORS, code)
    ? AUDIO_INPUT_ERRORS[code as keyof typeof AUDIO_INPUT_ERRORS]
    : AUDIO_INPUT_ERRORS.failed;
}

export function audioInputMimeType(type: string): string | null {
  const base = type.split(";")[0].trim().toLowerCase();
  return ["audio/webm", "audio/mp4", "audio/ogg", "audio/wav"].includes(base) ? base : null;
}

export class AudioInputTooLargeError extends Error {}

/** Check the stream itself too: Content-Length may be absent or forged. */
export async function readAudioInput(request: Request): Promise<Uint8Array<ArrayBuffer>> {
  if (Number(request.headers.get("content-length")) > AUDIO_INPUT_MAX_BYTES) {
    throw new AudioInputTooLargeError();
  }
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > AUDIO_INPUT_MAX_BYTES) {
        await reader.cancel();
        throw new AudioInputTooLargeError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}
