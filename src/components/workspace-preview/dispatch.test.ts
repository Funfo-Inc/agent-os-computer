import assert from "node:assert/strict";
import { test } from "node:test";

import { PDF_RENDERABLE_EXTENSIONS } from "@/lib/api/workspace-file-formats";

import { pickRenderer } from "./dispatch";

// The renderer dispatch decides whether a file previews at all. The cases that
// matter are the ones where two branches could plausibly claim a file — a
// `.doc` that must not be dumped as source, a `.docx` that must NOT take the
// runtime conversion path when docx-preview handles it in-browser.

test("slide decks route to the runtime PDF conversion", () => {
  for (const name of ["deck.pptx", "deck.ppt", "deck.ppsx", "deck.pps", "deck.odp"]) {
    assert.equal(pickRenderer({ name, path: `a/${name}` }), "office-pdf", name);
  }
});

test("legacy word formats route to conversion rather than a source dump", () => {
  // `.doc` and `.rtf` are binary-ish; before conversion existed they landed in
  // `fallback` (or worse, `code`, which would render mojibake).
  for (const name of ["memo.doc", "memo.odt", "memo.rtf"]) {
    assert.equal(pickRenderer({ name, path: `a/${name}` }), "office-pdf", name);
  }
});

test("formats with a good in-browser renderer keep it", () => {
  // Conversion costs a runtime round-trip, so anything docx-preview / SheetJS
  // renders well must never be routed through LibreOffice.
  assert.equal(pickRenderer({ name: "report.docx", path: "a/report.docx" }), "docx");
  assert.equal(pickRenderer({ name: "book.xlsx", path: "a/book.xlsx" }), "sheet");
  assert.equal(pickRenderer({ name: "book.xls", path: "a/book.xls" }), "sheet");
  assert.equal(pickRenderer({ name: "data.csv", path: "a/data.csv" }), "sheet");
  assert.equal(pickRenderer({ name: "doc.pdf", path: "a/doc.pdf" }), "pdf");
});

test("the presentation MIME wins even when the name has no extension", () => {
  assert.equal(
    pickRenderer({
      name: "download",
      path: "a/download",
      contentType:
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    }),
    "office-pdf",
  );
});

test("every convertible format actually reaches the conversion branch", () => {
  // The format list is shared with the server-side converter, but an earlier
  // branch in `pickRenderer` could still shadow one of these (that is exactly
  // what `.doc` → `code` would have done).
  for (const ext of PDF_RENDERABLE_EXTENSIONS) {
    assert.equal(
      pickRenderer({ name: `file.${ext}`, path: `a/file.${ext}` }),
      "office-pdf",
      `${ext} converts server-side but dispatch does not route it there`,
    );
  }
});
