import assert from "node:assert/strict";
import test from "node:test";

import {
  fileTokensToAgentText,
  fileTokensToPlainText,
  formatFileToken,
  hasFileTokens,
  isImageFilename,
  parseFileTokens,
  stripFileTokens,
} from "./file-tokens";

const FILE_ID = "8f1c2e3a-9b4d-4c5e-8a1f-2b3c4d5e6f70";
const OTHER_ID = "11112222-3333-4444-8555-666677778888";

test("formatFileToken round-trips through parseFileTokens", () => {
  const token = formatFileToken({ id: FILE_ID, name: "report.pdf" });
  assert.equal(token, `<file:${FILE_ID}|report.pdf>`);
  assert.deepEqual(parseFileTokens(`see ${token} attached`), [
    { id: FILE_ID, name: "report.pdf" },
  ]);
});

test("formatFileToken strips characters that would break the token", () => {
  const token = formatFileToken({ id: FILE_ID, name: "we|ird>name\n.png" });
  assert.deepEqual(parseFileTokens(token), [{ id: FILE_ID, name: "we ird name .png" }]);
});

test("parseFileTokens de-duplicates by id and ignores malformed refs", () => {
  const body = [
    formatFileToken({ id: FILE_ID, name: "a.png" }),
    formatFileToken({ id: FILE_ID, name: "a.png" }),
    "<file:not-a-uuid|nope.txt>",
    formatFileToken({ id: OTHER_ID, name: "b.txt" }),
  ].join(" ");
  assert.deepEqual(parseFileTokens(body), [
    { id: FILE_ID, name: "a.png" },
    { id: OTHER_ID, name: "b.txt" },
  ]);
});

test("stripFileTokens removes tokens and tidies the leftover whitespace", () => {
  const token = formatFileToken({ id: FILE_ID, name: "a.png" });
  assert.equal(stripFileTokens(`here you go ${token}`), "here you go");
  assert.equal(stripFileTokens(token), "");
  assert.equal(stripFileTokens(`line one\n${token}\nline two`), "line one\n\nline two");
});

test("plain-text and agent-text conversions", () => {
  const body = `results ${formatFileToken({ id: FILE_ID, name: "q3.xlsx" })}`;
  assert.equal(fileTokensToPlainText(body), "results 📎 q3.xlsx");
  assert.equal(
    fileTokensToAgentText(body),
    `results [Attached file: q3.xlsx — drive_object_id: ${FILE_ID}]`,
  );
});

test("hasFileTokens and image detection", () => {
  assert.equal(hasFileTokens("plain text"), false);
  assert.equal(hasFileTokens(formatFileToken({ id: FILE_ID, name: "x.bin" })), true);
  assert.equal(isImageFilename("photo.JPG"), true);
  assert.equal(isImageFilename("archive.tar.gz"), false);
});
