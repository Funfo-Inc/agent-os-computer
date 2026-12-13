import assert from "node:assert/strict";
import { test } from "node:test";

import { parseDurationBanner, pcm16Wav, wavDurationSeconds } from "./media-common";

// --- wavDurationSeconds ------------------------------------------------------

/** A structurally minimal WAV: RIFF/WAVE + fmt (byteRate) + data. */
function tinyWav(byteRate: number, dataBytes: number, dataSizeField?: number): Buffer {
  const fmt = Buffer.alloc(8 + 16);
  fmt.write("fmt ", 0, "ascii");
  fmt.writeUInt32LE(16, 4);
  fmt.writeUInt16LE(1, 8); // PCM
  fmt.writeUInt16LE(1, 10); // mono
  fmt.writeUInt32LE(24_000, 12); // sample rate
  fmt.writeUInt32LE(byteRate, 16);
  const data = Buffer.alloc(8 + dataBytes);
  data.write("data", 0, "ascii");
  data.writeUInt32LE(dataSizeField ?? dataBytes, 4);
  const riff = Buffer.alloc(12);
  riff.write("RIFF", 0, "ascii");
  riff.writeUInt32LE(4 + fmt.length + data.length, 4);
  riff.write("WAVE", 8, "ascii");
  return Buffer.concat([riff, fmt, data]);
}

test("wavDurationSeconds: dataBytes / byteRate", () => {
  assert.equal(wavDurationSeconds(tinyWav(48_000, 96_000)), 2);
});

test("wavDurationSeconds: streaming header (size 0xffffffff) measures the tail", () => {
  assert.equal(wavDurationSeconds(tinyWav(48_000, 48_000, 0xffffffff)), 1);
});

test("wavDurationSeconds: zero-size data header measures the tail", () => {
  assert.equal(wavDurationSeconds(tinyWav(24_000, 12_000, 0)), 0.5);
});

test("wavDurationSeconds: non-RIFF bytes → null", () => {
  assert.equal(wavDurationSeconds(Buffer.from("OggS not a wav")), null);
  assert.equal(wavDurationSeconds(Buffer.alloc(4)), null);
});

// --- pcm16Wav ----------------------------------------------------------------

test("pcm16Wav: a 44-byte header that wavDurationSeconds reads back exactly", () => {
  const pcm = Buffer.alloc(72_000); // 1.5 s of mono 16-bit at 24 kHz
  const wav = pcm16Wav(pcm, 24_000);
  assert.equal(wav.length, 44 + pcm.length);
  assert.equal(wav.readUInt32LE(4), 36 + pcm.length);
  assert.equal(wavDurationSeconds(wav), 1.5);
});

// --- parseDurationBanner -------------------------------------------------------

test("parseDurationBanner: reads HH:MM:SS.cc", () => {
  const banner = "Input #0, matroska,webm, from 'clip.webm':\n  Duration: 00:00:26.05, start: 0.0";
  assert.equal(parseDurationBanner(banner), 26.05);
});

test("parseDurationBanner: hours and minutes carry", () => {
  assert.equal(parseDurationBanner("Duration: 01:02:03.50"), 3723.5);
});

test("parseDurationBanner: N/A or absent → null", () => {
  assert.equal(parseDurationBanner("Duration: N/A, bitrate: N/A"), null);
  assert.equal(parseDurationBanner("no banner at all"), null);
});
