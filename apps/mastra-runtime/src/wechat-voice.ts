// A WeChat voice note as audio the agent computer can transcribe.
//
// WeChat attaches its own transcript to a voice note (`voice_item.text`) most
// of the time, and the adapter uses it as the message text. The field is
// optional, though: on 2026-11-16 two notes in a row came without it, and the
// agent could only ask the person to type. Tencent's reference client
// (`@tencent-weixin/openclaw-weixin`, `src/media/silk-transcode.ts`) falls back
// to the recording itself: download, decrypt, decode the SILK audio to WAV with
// `silk-wasm` at 24 kHz. Some clients instead send Tencent's raw Opus container.
// Both become WAV; the shared hydrator saves it and points at `transcribe_audio`.

import { setImmediate } from "node:timers/promises";

import { OpusDecoder } from "opus-decoder";
import { decode, isSilk } from "silk-wasm";

/** WeChat records voice notes at 24 kHz (the reference client's SILK_SAMPLE_RATE). */
export const WECHAT_SILK_SAMPLE_RATE = 24_000;

/** Wrap mono pcm_s16le in a WAV container. */
export function pcmToWav(pcm: Uint8Array, sampleRate: number): Buffer {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(36 + pcm.byteLength, 4);
  header.write("WAVE", 8, "ascii");
  header.write("fmt ", 12, "ascii");
  header.writeUInt32LE(16, 16); // fmt chunk size
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28); // byte rate, 16-bit mono
  header.writeUInt16LE(2, 32); // block align
  header.writeUInt16LE(16, 34); // bits per sample
  header.write("data", 36, "ascii");
  header.writeUInt32LE(pcm.byteLength, 40);
  return Buffer.concat([header, Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength)]);
}

export type VoiceAudio = { bytes: Buffer; mimeType: string; name: string; durationMs: number | null };

const startsWith = (bytes: Buffer, text: string, at = 0) =>
  bytes.byteLength >= at + text.length && bytes.toString("latin1", at, at + text.length) === text;

const OPUS_RAW_MAGIC = "#!OPUS_RAW_V1";
const OPUS_OUTPUT_RATE = 24_000;
const MAX_OPUS_SAMPLES = OPUS_OUTPUT_RATE * 5 * 60;

/**
 * Tencent's container: 13-byte magic, rate index, channel count, reserved byte,
 * then uint16_le packet lengths followed by raw Opus packets. Framing reference:
 * https://github.com/nomoat/free-asr/blob/8a683de180cedc7a11722b7aeb06ccf6640cf88d/PROTOCOL.md#11-opus_raw_v1-audio-framing--phase-b-polling
 * The source rate is informational: libopus resamples to our fixed output rate.
 * No Ogg header is present, so a generic audio-file decoder can't open this.
 */
async function opusRawToAudio(bytes: Buffer): Promise<VoiceAudio> {
  if (bytes.length < 16) throw new Error("truncated raw Opus header");
  const channels = bytes[14]!;
  if ((channels !== 1 && channels !== 2) || bytes[15] !== 0) {
    throw new Error("unsupported raw Opus header");
  }
  const decoder = new OpusDecoder({ sampleRate: OPUS_OUTPUT_RATE, channels });
  await decoder.ready;
  try {
    const chunks: Buffer[] = [];
    let samples = 0;
    let packets = 0;
    for (let at = 16; at < bytes.length;) {
      if (at + 2 > bytes.length) throw new Error("truncated raw Opus packet length");
      const length = bytes.readUInt16LE(at);
      at += 2;
      if (length === 0 || at + length > bytes.length) throw new Error("invalid raw Opus packet length");
      const decoded = decoder.decodeFrame(bytes.subarray(at, at + length));
      if (decoded.errors.length || decoded.samplesDecoded === 0) throw new Error("invalid raw Opus packet");
      samples += decoded.samplesDecoded;
      if (samples > MAX_OPUS_SAMPLES) throw new Error("raw Opus recording exceeds five minutes");
      const pcm = Buffer.alloc(decoded.samplesDecoded * 2);
      for (let i = 0; i < decoded.samplesDecoded; i += 1) {
        const mono = decoded.channelData.reduce((sum, channel) => sum + channel[i]!, 0) / channels;
        pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, mono)) * (mono < 0 ? 32768 : 32767)), i * 2);
      }
      chunks.push(pcm);
      at += length;
      // A long recording must not hold up every other channel on this process.
      if (++packets % 100 === 0) await setImmediate();
    }
    if (samples === 0) throw new Error("the raw Opus recording contains no audio");
    return {
      bytes: pcmToWav(Buffer.concat(chunks), OPUS_OUTPUT_RATE),
      mimeType: "audio/wav",
      name: "voice.wav",
      durationMs: samples / OPUS_OUTPUT_RATE * 1000,
    };
  } finally {
    decoder.free();
  }
}

/**
 * The downloaded recording as a file `transcribe_audio` reads: SILK and raw
 * Opus decoded to WAV; MP3, WAV and AMR passed through as they are.
 * Sniff the bytes: iLink's encode_type=7 has arrived as raw Opus, not MP3.
 */
export async function voiceAudioFrom(
  bytes: Buffer,
  sampleRate: number = WECHAT_SILK_SAMPLE_RATE,
): Promise<VoiceAudio> {
  if (startsWith(bytes, OPUS_RAW_MAGIC)) return opusRawToAudio(bytes);
  if (isSilk(bytes)) {
    // The decoder wants Tencent's spelling, which leads with a 0x02 byte; a
    // plain `#!SILK_V3` file gets it added.
    const tencent = bytes[0] === 0x02 ? bytes : Buffer.concat([Buffer.from([0x02]), bytes]);
    const decoded = await decode(tencent, sampleRate);
    if (decoded.data.byteLength === 0) throw new Error("the SILK recording decoded to no audio");
    return {
      bytes: pcmToWav(decoded.data, sampleRate),
      mimeType: "audio/wav",
      name: "voice.wav",
      durationMs: Number.isFinite(decoded.duration) ? decoded.duration : null,
    };
  }
  if (startsWith(bytes, "RIFF") && startsWith(bytes, "WAVE", 8)) {
    return { bytes, mimeType: "audio/wav", name: "voice.wav", durationMs: null };
  }
  if (startsWith(bytes, "ID3") || (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0)) {
    return { bytes, mimeType: "audio/mpeg", name: "voice.mp3", durationMs: null };
  }
  if (startsWith(bytes, "#!AMR")) {
    return { bytes, mimeType: "audio/amr", name: "voice.amr", durationMs: null };
  }
  throw new Error(`unrecognized voice format (first bytes ${bytes.subarray(0, 16).toString("hex")})`);
}
