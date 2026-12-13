import assert from "node:assert/strict";
import { test } from "node:test";
import type { UserMessage } from "@ag-ui/core";
import type { AttachmentPreview } from "./attachment-preview-dialog";
import {
  normalizeFilename, scopeFileReferenceLookup, tokenizeFileReferences,
  unreferencedDocuments, userMessageFiles,
} from "./user-message-files";

function file(filename: string, id = filename): AttachmentPreview {
  return { filename, driveObjectId: id, mimeType: "application/pdf", downloadUrl: `https://example.com/${id}`, previewUrl: `/preview/${id}` };
}
const lookup = (files: AttachmentPreview[]) => scopeFileReferenceLookup({ byFilename: new Map() }, files);

test("decomposed Japanese filenames become pills without eating following text", () => {
  const invoice = file("請求書_株式会社ジェイエムインテグラル.pdf");
  const raw = invoice.filename.normalize("NFD");
  const body = `前文 📎 ${raw} を確認。📎 ${raw}\n次の行`;
  const segments = tokenizeFileReferences(body, lookup([invoice]));
  assert.deepEqual(segments.map((s) => s.kind), ["text", "ref", "text", "ref", "text"]);
  assert.equal(segments.map((s) => s.kind === "text" ? s.text : s.rawToken).join(""), body);
  assert.deepEqual(segments.filter((s) => s.kind === "ref").map((s) => s.preview), [invoice, invoice]);
  assert.deepEqual(unreferencedDocuments([invoice], segments), []);
});

test("NFC messages resolve NFD metadata, spaces, emoji and case variants", () => {
  const invoice = file("ガイド 🧑‍💻 FINAL.PDF".normalize("NFD"));
  const segments = tokenizeFileReferences("📎 ガイド 🧑‍💻 final.pdf 続き", lookup([invoice]));
  assert.equal(segments[0].kind, "ref");
  assert.deepEqual(segments[1], { kind: "text", text: " 続き" });
  assert.equal(normalizeFilename(invoice.filename), "ガイド 🧑‍💻 final.pdf");
});

test("longest known names win and unknown references keep their original text", () => {
  const short = file("report.pdf");
  const long = file("report.pdf notes.xlsx");
  const segments = tokenizeFileReferences("📎 report.pdf notes.xlsx 📎 missing.pdf", lookup([short, long]));
  assert.equal(segments[0].kind === "ref" && segments[0].preview, long);
  assert.equal(segments.slice(1).map((s) => s.kind === "text" ? s.text : s.rawToken).join(""), " 📎 missing.pdf");
  assert.deepEqual(unreferencedDocuments([short, long], segments), [short]);
});

test("same-named uploads use this message's identities and preserve all documents", () => {
  const old = file("invoice.pdf", "old");
  const first = file("invoice.pdf", "first");
  const second = file("invoice.pdf", "second");
  const scoped = scopeFileReferenceLookup(lookup([old]), [first, second, first]);
  const occurrences = new Map<string, number>();
  const one = tokenizeFileReferences("📎 invoice.pdf", scoped, occurrences);
  assert.equal(one[0].kind === "ref" && one[0].preview.driveObjectId, "first");
  assert.deepEqual(unreferencedDocuments([first, second], one), [second]);
  // Template blocks can split the message; occurrences span those text runs.
  const two = tokenizeFileReferences("📎 invoice.pdf", scoped, occurrences);
  assert.equal(two[0].kind === "ref" && two[0].preview.driveObjectId, "second");
  assert.deepEqual(unreferencedDocuments([first, second], [...one, ...two]), []);
});

test("a reference-only follow-up still resolves an earlier turn's file", () => {
  const old = file("先月.pdf");
  const scoped = scopeFileReferenceLookup(lookup([old]), []);
  const segments = tokenizeFileReferences("📎 先月.pdf と比較", scoped);
  assert.equal(segments[0].kind === "ref" && segments[0].preview, old);
});

test("file-only and legacy messages keep document pills but not extra media pills", () => {
  const content: UserMessage["content"] = [
    { type: "document", source: { type: "url", value: "https://example.com/file", mimeType: "application/pdf" }, metadata: { filename: "請求書.pdf", driveObjectId: "document" } },
    { type: "image", source: { type: "url", value: "https://example.com/image", mimeType: "image/png" }, metadata: { filename: "画像.png", driveObjectId: "image" } },
    { type: "audio", source: { type: "url", value: "https://example.com/audio", mimeType: "audio/mpeg" }, metadata: { filename: "音声.mp3", driveObjectId: "audio" } },
  ];
  const { files, documents } = userMessageFiles(content);
  assert.equal(files.length, 3);
  assert.deepEqual(documents.map((f) => f.filename), ["請求書.pdf"]);
  assert.equal(documents[0].previewUrl, "/api/chat/attachments/document/preview");
  assert.deepEqual(unreferencedDocuments(documents, []), documents);
  assert.deepEqual(unreferencedDocuments(documents, [{ kind: "text" }]), documents);
  assert.deepEqual(userMessageFiles("plain text"), { files: [], documents: [] });
});

test("document metadata remains usable before thread hydration and without a URL", () => {
  const { documents } = userMessageFiles([
    { type: "document", source: { type: "url", value: "", mimeType: "application/pdf" }, metadata: { filename: "receipt.pdf", driveObjectId: "id/encoded" } },
  ]);
  assert.equal(documents[0].previewUrl, "/api/chat/attachments/id%2Fencoded/preview");
  assert.equal(documents[0].downloadUrl, documents[0].previewUrl);
});
