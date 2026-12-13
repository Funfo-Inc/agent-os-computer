import assert from "node:assert/strict";
import { test } from "node:test";
import { strToU8, zipSync } from "fflate";
import * as XLSX from "xlsx";
import type { WorkspaceEntry } from "@/components/shell/types";
import { loadFileThumbnail } from "./thread-file-thumbnail";

const file: WorkspaceEntry = { name: "sales.xlsx", path: "users/u/workspace/t/outputs/sales.xlsx", type: "file", size: 1024, modifiedAt: null };
const signal = new AbortController().signal;

test("the sheet miniature uses formatted cells from the first four columns and six rows", async () => {
  const book = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(Array.from({ length: 12 }, (_, r) =>
    ["店舗", r, 3, 4, 5, 6])), "店舗別売上");
  const body = XLSX.write(book, { type: "buffer", bookType: "xlsx" });
  const preview = await loadFileThumbnail(async () => new Response(body), "cody", file, "sheet", signal);
  assert.equal(preview?.kind, "sheet");
  assert.equal(preview.rows.length, 6);
  assert.deepEqual(preview.rows[5], ["店舗", "5", "3", "4"]);
});

test("slides use the deck's own thumbnail without a PDF conversion", async () => {
  const bytes = strToU8("cover bytes");
  const deck = zipSync({ "docProps/thumbnail.jpeg": bytes });
  const preview = await loadFileThumbnail(async (input) => {
    assert.match(String(input), /mode=inline$/);
    return new Response(new Uint8Array(deck));
  }, "cody", { ...file, name: "menu.pptx" }, "office-pdf", signal);
  assert.equal(preview?.kind, "image");
  assert.equal(await preview.blob.text(), "cover bytes");
});

test("a large image or an unsupported format keeps a type icon without reading bytes", async () => {
  const unused = async () => { throw new Error("unexpected request"); };
  assert.equal(await loadFileThumbnail(unused, "cody", { ...file, size: 48 * 1024 * 1024 }, "image", signal), null);
  assert.equal(await loadFileThumbnail(unused, "cody", file, "fallback", signal), null);
});
