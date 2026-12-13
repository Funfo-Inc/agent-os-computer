import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it, type TestContext } from "node:test";

import { encode } from "silk-wasm";

import type { HydratableMessage } from "./lark-attachments.js";
import { createWechatAdapter, inboundText, wechatSecretKeys } from "./wechat-adapter.js";
import type { IlinkMessage } from "./wechat-ilink.js";
import { pcmToWav, voiceAudioFrom, WECHAT_SILK_SAMPLE_RATE } from "./wechat-voice.js";

/** One second of a 440 Hz tone, mono pcm_s16le at 24 kHz. */
function tone(ms = 1000): Buffer {
  const samples = Math.round((WECHAT_SILK_SAMPLE_RATE * ms) / 1000);
  const pcm = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i += 1) {
    pcm.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / WECHAT_SILK_SAMPLE_RATE) * 12_000), i * 2);
  }
  return pcm;
}

async function wechatSilk(ms = 1000): Promise<Buffer> {
  return Buffer.from((await encode(tone(ms), WECHAT_SILK_SAMPLE_RATE)).data);
}

// Synthetic 440 Hz tone encoded by libopus, then framed in Tencent's raw
// container. Not a person's voice. See test-fixtures/wechat-opus.md.
const rawOpus = readFileSync(new URL("./test-fixtures/wechat-opus.raw", import.meta.url));

describe("voiceAudioFrom", () => {
  it("decodes Tencent raw Opus to audible mono WAV with the correct timing", async () => {
    const audio = await voiceAudioFrom(rawOpus);
    assert.equal(audio.mimeType, "audio/wav");
    assert.equal(audio.name, "voice.wav");
    assert.equal(audio.bytes.readUInt32LE(24), 24_000);
    assert.equal(audio.bytes.readUInt16LE(22), 1);
    assert.equal(audio.durationMs, 220); // eleven 20 ms packets, including encoder padding
    assert.equal(audio.bytes.length, 44 + 24_000 * 0.22 * 2);
    // Check the decoded waveform, not just a WAV-shaped output or silence.
    const samples = Array.from({ length: 2400 }, (_, i) => audio.bytes.readInt16LE(44 + (i + 1200) * 2));
    const rms = Math.sqrt(samples.reduce((sum, sample) => sum + sample ** 2, 0) / samples.length);
    assert.ok(rms > 1000 && rms < 5000, `RMS ${rms}`);
    const crossings = samples.slice(1).filter((sample, i) => samples[i]! <= 0 && sample > 0).length;
    assert.ok(crossings >= 42 && crossings <= 46, `${crossings} cycles in 100 ms`);
  });

  it("rejects truncated, empty and corrupt raw Opus without returning partial audio", async () => {
    for (const length of [13, 15, 16, 17, 20, rawOpus.length - 1]) {
      await assert.rejects(() => voiceAudioFrom(rawOpus.subarray(0, length)), /Opus/);
    }
    const zeroLength = Buffer.from(rawOpus);
    zeroLength.writeUInt16LE(0, 16);
    await assert.rejects(() => voiceAudioFrom(zeroLength), /packet length/);
    const corrupt = Buffer.concat([rawOpus.subarray(0, 16), Buffer.from([1, 0, 0xff])]);
    await assert.rejects(() => voiceAudioFrom(corrupt), /invalid raw Opus packet/);
    const multichannel = Buffer.from(rawOpus);
    multichannel[14] = 255;
    await assert.rejects(() => voiceAudioFrom(multichannel), /unsupported raw Opus header/);
  });

  it("bounds decoded audio even when a small Opus input expands a lot", async () => {
    const silence = Buffer.from([3, 0, 0xf8, 0xff, 0xfe]); // 20 ms Opus silence packet
    const long = Buffer.concat([rawOpus.subarray(0, 16), ...Array<Buffer>(15_001).fill(silence)]);
    await assert.rejects(() => voiceAudioFrom(long), /exceeds five minutes/);
  });

  it("decodes WeChat's SILK (with its 0x02 byte) to a 24 kHz mono WAV", async () => {
    const silk = await wechatSilk(1000);
    assert.equal(silk[0], 0x02);
    assert.equal(silk.toString("latin1", 1, 10), "#!SILK_V3");
    const audio = await voiceAudioFrom(silk);
    assert.equal(audio.mimeType, "audio/wav");
    assert.equal(audio.name, "voice.wav");
    assert.equal(audio.bytes.toString("ascii", 0, 4), "RIFF");
    assert.equal(audio.bytes.toString("ascii", 8, 12), "WAVE");
    assert.equal(audio.bytes.readUInt16LE(22), 1);
    assert.equal(audio.bytes.readUInt32LE(24), 24_000);
    const seconds = (audio.bytes.byteLength - 44) / (24_000 * 2);
    assert.ok(seconds > 0.9 && seconds < 1.2, `decoded ${seconds}s`);
  });

  it("decodes a plain #!SILK_V3 file too", async () => {
    const audio = await voiceAudioFrom((await wechatSilk(500)).subarray(1));
    assert.equal(audio.mimeType, "audio/wav");
    assert.ok(audio.bytes.byteLength > 44 + 20_000, `${audio.bytes.byteLength} bytes`);
  });

  it("passes MP3, WAV and AMR through and refuses anything else", async () => {
    const wav = pcmToWav(tone(100), 24_000);
    assert.equal((await voiceAudioFrom(wav)).mimeType, "audio/wav");
    assert.equal((await voiceAudioFrom(Buffer.from("ID3\x04\x00rest", "latin1"))).mimeType, "audio/mpeg");
    assert.equal((await voiceAudioFrom(Buffer.from([0xff, 0xfb, 0x90, 0x00]))).mimeType, "audio/mpeg");
    assert.equal((await voiceAudioFrom(Buffer.from("#!AMR\nxx", "latin1"))).mimeType, "audio/amr");
    await assert.rejects(() => voiceAudioFrom(Buffer.from("not audio at all")), /unrecognized voice format/);
  });
});

describe("a voice note without WeChat's transcript", () => {
  const media = { encrypt_query_param: "q=1" };

  it("is marked as a voice message whose recording follows, not as unheard", () => {
    assert.equal(inboundText([{ type: 3, voice_item: { media } }]), "[voice message]");
    assert.equal(inboundText([{ type: 3, voice_item: { media, text: "明天提醒我" } }]), "[voice message] 明天提醒我");
    assert.match(inboundText([{ type: 3, voice_item: {} }]), /no transcript/);
  });

  function setup(t: TestContext) {
    const keys = wechatSecretKeys("voice");
    const dir = mkdtempSync(path.join(tmpdir(), "wechat-voice-"));
    process.env[keys.botToken] = "bot-token";
    process.env[keys.ownerId] = "owner@im.wechat";
    const originalFetch = globalThis.fetch;
    t.after(() => {
      globalThis.fetch = originalFetch;
      rmSync(dir, { recursive: true, force: true });
      delete process.env[keys.botToken];
      delete process.env[keys.ownerId];
    });
    const adapter = createWechatAdapter({
      agentSlug: "voice",
      envKeys: { botToken: keys.botToken, ownerId: keys.ownerId, baseUrl: keys.baseUrl },
      userName: "Voice Agent",
      stateFile: path.join(dir, "voice.json"),
    });
    // The shared hydrator saves files and uploads; here only the decode matters.
    const seen: HydratableMessage[] = [];
    (adapter as unknown as { hydrator: (m: HydratableMessage) => Promise<void> }).hydrator = async (m) => {
      seen.push(m);
    };
    const message = (items: IlinkMessage["item_list"]): IlinkMessage => ({
      message_id: "v1",
      from_user_id: "owner@im.wechat",
      message_type: 1,
      context_token: "ctx",
      create_time_ms: 1_760_000_000_000,
      item_list: items,
    });
    return { adapter, seen, message };
  }

  it("fetches the recording and hands the hydrator a WAV", async (t) => {
    const { adapter, seen, message } = setup(t);
    const silk = await wechatSilk(800);
    globalThis.fetch = (async () => new Response(silk, { status: 200 })) as unknown as typeof fetch;
    const parsed = adapter.parseMessage(message([{ type: 3, voice_item: { media, encode_type: 6, playtime: 800 } }]));
    assert.equal(parsed.text, "[voice message]");
    assert.equal(parsed.attachments.length, 1);
    assert.equal(parsed.attachments[0]!.type, "audio");
    await adapter.hydrateInboundAttachments(parsed as unknown as HydratableMessage);
    const attachment = seen[0]!.attachments[0]!;
    assert.equal(attachment.mimeType, "audio/wav");
    assert.equal(attachment.name, "voice.wav");
    const bytes = await attachment.fetchData!();
    assert.equal(Buffer.from(bytes).toString("ascii", 0, 4), "RIFF");
  });

  it("handles encode_type=7 as raw Opus by inspecting the bytes, not the enum", async (t) => {
    const { adapter, seen, message } = setup(t);
    let downloads = 0;
    globalThis.fetch = (async () => {
      downloads += 1;
      return new Response(rawOpus, { status: 200 });
    }) as unknown as typeof fetch;
    const parsed = adapter.parseMessage(message([{ type: 3, voice_item: { media, encode_type: 7, playtime: 220 } }]));
    await adapter.hydrateInboundAttachments(parsed as unknown as HydratableMessage);
    const attachment = seen[0]!.attachments[0]!;
    assert.equal(attachment.mimeType, "audio/wav");
    assert.equal(attachment.name, "voice.wav");
    assert.equal((await attachment.fetchData!()).length, 44 + 24_000 * 0.22 * 2);
    assert.equal(downloads, 1);
    assert.doesNotMatch(parsed.text, /could not be opened/);
  });

  it("tells the agent to ask again when the recording can't be opened", async (t) => {
    const { adapter, seen, message } = setup(t);
    globalThis.fetch = (async () => new Response("<html>gone</html>", { status: 200 })) as unknown as typeof fetch;
    const parsed = adapter.parseMessage(message([{ type: 3, voice_item: { media } }]));
    await adapter.hydrateInboundAttachments(parsed as unknown as HydratableMessage);
    assert.equal(seen[0]!.attachments.length, 0);
    assert.match(seen[0]!.text, /could not be opened/);
  });

  it("downloads nothing when WeChat sent its own transcript", (t) => {
    const { adapter, message } = setup(t);
    const parsed = adapter.parseMessage(message([{ type: 3, voice_item: { media, text: "你好" } }]));
    assert.equal(parsed.attachments.length, 0);
    assert.equal(parsed.text, "[voice message] 你好");
  });
});
