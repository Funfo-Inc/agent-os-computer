import assert from "node:assert/strict";
import { test } from "node:test";

import { messageBody, messageCells } from "./reception.js";
import {
  detectReceptionLocale,
  RECEPTION_FIELD_NAMES,
  RECEPTION_LOCALES,
  receptionProjectId,
  receptionTableFields,
} from "./reception-schema.js";

test("the Reception project id is a stable, valid UUID per agent", () => {
  const id = receptionProjectId("tenant-1", "rosa-abc");
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(receptionProjectId("tenant-1", "rosa-abc"), id);
  assert.notEqual(receptionProjectId("tenant-1", "rosa-def"), id);
  assert.notEqual(receptionProjectId("tenant-2", "rosa-abc"), id);
});

test("every locale names every column, and no two columns alike", () => {
  for (const locale of RECEPTION_LOCALES) {
    const names = receptionTableFields(locale).map((field) => field.name);
    assert.equal(new Set(names).size, names.length, locale);
    assert.equal(detectReceptionLocale(names), locale);
  }
});

test("a message fills the table's own columns in the table's language", () => {
  const names = receptionTableFields("ja").map((field) => field.name);
  const { cells, locale } = messageCells(
    { callerName: "田中", callerIdNumber: "+819011112222", reason: "予約変更", urgency: "urgent" },
    names,
  );
  assert.equal(locale, "ja");
  assert.deepEqual(cells, {
    お名前: "田中",
    発信者番号: "+819011112222",
    用件: "予約変更",
    緊急度: "至急",
    状況: "新規",
  });
});

test("a renamed column is skipped, and the body still carries the whole message", () => {
  const names = receptionTableFields("en")
    .map((field) => field.name)
    .filter((name) => name !== RECEPTION_FIELD_NAMES.en.about)
    .concat("What they want");
  const message = { callerIdNumber: "+15550001111", reason: "Quote for 40 people", urgency: "normal" as const };
  const { cells } = messageCells(message, names);
  assert.equal("About" in cells, false);
  assert.equal(cells.Status, "New");
  assert.match(messageBody(message, "en"), /Caller ID: \+15550001111[\s\S]*\n\nQuote for 40 people$/);
});
