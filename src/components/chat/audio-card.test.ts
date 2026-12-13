import assert from "node:assert/strict";
import { test } from "node:test";

import { audioCardTimeLabel, formatAudioTime } from "./audio-card";

test("formatAudioTime: writes minutes and seconds under an hour", () => {
  assert.equal(formatAudioTime(0), "0:00");
  assert.equal(formatAudioTime(83.9), "1:23");
  assert.equal(formatAudioTime(30 * 60 + 54), "30:54");
});

test("formatAudioTime: adds hours from an hour up", () => {
  assert.equal(formatAudioTime(3600), "1:00:00");
  assert.equal(formatAudioTime(2 * 3600 + 5 * 60 + 9), "2:05:09");
});

test("formatAudioTime: reads an unknown or broken length as zero", () => {
  assert.equal(formatAudioTime(Number.POSITIVE_INFINITY), "0:00");
  assert.equal(formatAudioTime(Number.NaN), "0:00");
  assert.equal(formatAudioTime(-3), "0:00");
});

test("audioCardTimeLabel: shows the length before the first press", () => {
  assert.equal(audioCardTimeLabel(0, 1854, false), "30:54");
});

test("audioCardTimeLabel: shows nothing before the first press when the length is unknown", () => {
  // The card then says what the file is ("Audio · WAV") instead.
  assert.equal(audioCardTimeLabel(0, null, false), "");
});

test("audioCardTimeLabel: shows elapsed / length once started", () => {
  assert.equal(audioCardTimeLabel(2.5, 83, true), "0:02 / 1:23");
});

test("audioCardTimeLabel: shows only the elapsed time when the length never arrives", () => {
  // A browser recording saved as WebM has no length until it is read to the end.
  assert.equal(audioCardTimeLabel(65, null, true), "1:05");
});
