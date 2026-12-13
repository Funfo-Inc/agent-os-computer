import assert from "node:assert/strict";
import { test } from "node:test";

import { parseAgentFileLinkReservation } from "@/lib/api/agent-file-links-core";
import { turnDeliveryBody } from "@/lib/feed/turns/delivery";
import type { TurnDelivery } from "@/lib/feed/turns/types";
import { CLIENT_LOCALES } from "./request";

import {
  buttonFileLinkId,
  CLIENT_FILE_KEEP_DAYS,
  CLIENT_FILES_MIN_RUNTIME,
  clientFileDay,
  clientFileDayExpired,
  clientFileHeaders,
  clientFileKey,
  clientFileKeyDay,
  clientFileType,
  fileLinkOfReply,
  fileLinkServable,
  parseFileId,
  publicFileId,
  renderFile,
  replyFileLinks,
  runtimeTakesClientFiles,
  sniffFileType,
  storageFileName,
  storedClientFiles,
  type FileLinkRow,
} from "./file-rules";
import { clientAttachmentLine, clientAudienceLine, clientMissingFilesLine } from "./prompt-copy";
import { renderEvent, renderReply, type RenderContext } from "./render";
import { parsePostMessage } from "./request";

const ORIGIN = "https://www.agent-os.sh";
const TENANT = "11111111-2222-4333-8444-555555555555";
const MESSAGE = "9d0c1d3e-aaaa-4bbb-8ccc-000000000001";
const LINK = "Ab3_-".repeat(6) + "xY"; // 32 characters, the shape of a link id
const DAY_MS = 24 * 60 * 60 * 1000;

const EXAMPLE = {
  conversation: { kind: "group", title: "Shinjuku store" },
  message: { id: "m_1", text: "Check this receipt", author: { id: "u_1", name: "Tanaka" }, created_at: "2026-11-20T01:00:00Z" },
  mentions: ["freee"],
};
const withFiles = (attachments: unknown) => parsePostMessage({ ...EXAMPLE, message: { ...EXAMPLE.message, attachments } });

// ---------------------------------------------------------------------------
// In

test("a file's address must be a public https one, and a file may still come by name only", () => {
  const named = withFiles([{ name: "old.pdf" }]);
  assert.ok(named.ok);
  assert.deepEqual(named.input.message.attachments, [{ name: "old.pdf", type: null, size: null, url: null }]);

  for (const url of [
    "http://files.example/x", // not https
    "https://localhost/x",
    "https://127.0.0.1/x",
    "https://10.0.0.8/x",
    "https://169.254.169.254/latest/meta-data",
    "https://files.internal/x",
    "https://user:pass@files.example/x",
    "https://[::1]/x",
    "file:///etc/passwd",
    "not an address",
    42,
    "",
  ]) {
    const refused = withFiles([{ name: "receipt.jpg", url }]);
    assert.equal(refused.ok, false, String(url));
    if (!refused.ok) assert.match(refused.message, /receipt\.jpg.*public https address/);
  }
  assert.equal(withFiles(Array.from({ length: 21 }, (_, n) => ({ name: `f${n}.png` }))).ok, false, "20 files at most");

  // A signed storage address carries a session token and runs long.
  const long = `https://files.example/x?token=${"a".repeat(3000)}`;
  const accepted = withFiles([{ name: "signed.pdf", url: long }]);
  assert.ok(accepted.ok);
  assert.equal(accepted.input.message.attachments[0]!.url, long);
  assert.equal(withFiles([{ name: "endless.pdf", url: `https://files.example/x?token=${"a".repeat(9000)}` }]).ok, false);
});

test("our copy of a file is kept under its agent computer and its day, and the name cannot leave its folder", () => {
  const key = clientFileKey({ tenantId: TENANT, day: "2026-11-20", message: "a".repeat(32), index: 2, name: "../../レシート 11月.jpg" });
  assert.equal(key, `client-files/${TENANT}/2026-11-20/${"a".repeat(32)}/2-_.._レシート 11月.jpg`);
  assert.equal(clientFileKeyDay(key), "2026-11-20");
  assert.equal(clientFileKeyDay(`file-links/${TENANT}/x`), null);
  assert.equal(storageFileName("a/b\\c:d?e*f.pdf"), "a_b_c_d_e_f.pdf");
  assert.equal(storageFileName("...."), "file");
  assert.equal(storageFileName(""), "file");
  assert.ok(storageFileName("x".repeat(500) + ".png").length <= 120);
  assert.ok(storageFileName("x".repeat(500) + ".png").endsWith(".png"), "the extension survives a long name");
  // A letter outside the basic plane is two code units: cutting between them leaves no text a key can hold.
  const rare = storageFileName("𠮷".repeat(200) + "x.pdf");
  assert.equal(rare, "𠮷".repeat(115) + "x.pdf");
  assert.doesNotThrow(() => encodeURIComponent(rare));
  assert.equal(clientFileDay(Date.parse("2026-11-20T23:59:59Z")), "2026-11-20");
});

test("a copy is swept once a full week has passed after the day it was made", () => {
  const made = Date.parse("2026-11-20T00:00:00Z");
  assert.equal(CLIENT_FILE_KEEP_DAYS, 7);
  // Made at 23:59 on the 20th, it is still a week old at the earliest on the 28th.
  assert.equal(clientFileDayExpired("2026-11-20", made + 7 * DAY_MS + DAY_MS - 1), false);
  assert.equal(clientFileDayExpired("2026-11-20", made + 8 * DAY_MS), true);
  assert.equal(clientFileDayExpired("2026-11-20", made), false);
  // Something in the folder that is not a day is never deleted by the sweep.
  assert.equal(clientFileDayExpired("not-a-day", made + 400 * DAY_MS), false);
  assert.equal(clientFileDayExpired("", made + 400 * DAY_MS), false);
});

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
const PDF = Uint8Array.from(Buffer.from("%PDF-1.7\n"));
const WEBP = Uint8Array.from(Buffer.from("RIFF\0\0\0\0WEBPVP8 "));
const TEXT = Uint8Array.from(Buffer.from("name,amount\nA,1\n"));

test("a picture or a PDF is what its bytes say, whatever it was called", () => {
  assert.equal(sniffFileType(PNG), "image/png");
  assert.equal(sniffFileType(JPEG), "image/jpeg");
  assert.equal(sniffFileType(WEBP), "image/webp");
  assert.equal(sniffFileType(PDF), "application/pdf");
  assert.equal(sniffFileType(Uint8Array.from(Buffer.from("GIF89a"))), "image/gif");
  assert.equal(sniffFileType(TEXT), null);
  assert.equal(sniffFileType(new Uint8Array()), null);

  // Unlabelled, as storage serves a file nobody gave a type: still a picture.
  assert.equal(clientFileType(null, "binary/octet-stream", "photo.jpg", JPEG), "image/jpeg");
  assert.equal(clientFileType(null, "application/octet-stream", "IMG_0042", JPEG), "image/jpeg");
  // Mislabelled either way.
  assert.equal(clientFileType("image/png", null, "receipt.png", JPEG), "image/jpeg");
  assert.equal(clientFileType("application/pdf", null, "invoice.pdf", TEXT), "application/octet-stream", "not a PDF: never shown as one");
  assert.equal(clientFileType("image/jpeg", "image/jpeg", "photo.jpg", TEXT), "application/octet-stream");
});

test("any other file is typed by its label, then the download, then its name", () => {
  assert.equal(clientFileType("text/csv", "application/octet-stream", "sales.bin", TEXT), "text/csv");
  assert.equal(clientFileType(" Text/CSV; charset=utf-8 ", null, "sales", TEXT), "text/csv");
  assert.equal(clientFileType(null, "audio/mp4; codecs=aac", "voice", TEXT), "audio/mp4");
  assert.equal(clientFileType("application/octet-stream", "binary/octet-stream", "sales.XLSX", TEXT), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  assert.equal(clientFileType("a spreadsheet", null, "voice.m4a", TEXT), "audio/mp4");
  assert.equal(clientFileType(null, null, "mystery", TEXT), "application/octet-stream");
  assert.equal(clientFileType("<script>", "nonsense", "x.unknownext", TEXT), "application/octet-stream");
  // A common misspelling, read as what it means when the bytes are not looked at.
  assert.equal(clientFileType("image/jpg", null, "a.jpg"), "image/jpeg");
});

test("what is kept on a message reads back as its files, and a key outside our folder is no copy", () => {
  assert.deepEqual(
    storedClientFiles([
      { name: "a.jpg", type: "image/jpeg", size: 10, key: `client-files/${TENANT}/2026-11-20/m/0-a.jpg` },
      { name: "b.pdf", type: null, size: null },
      { name: "c.pdf", key: "tenants/other/secret.pdf" },
      { key: "client-files/x" },
      "junk",
      null,
    ]),
    [
      { name: "a.jpg", type: "image/jpeg", size: 10, key: `client-files/${TENANT}/2026-11-20/m/0-a.jpg` },
      { name: "b.pdf", type: null, size: null, key: null },
      { name: "c.pdf", type: null, size: null, key: null },
    ],
  );
  assert.deepEqual(storedClientFiles(null), []);
  assert.deepEqual(storedClientFiles({ name: "x" }), []);
});

test("only an agent computer from the files version takes them", () => {
  assert.equal(CLIENT_FILES_MIN_RUNTIME, "0.307.0");
  assert.equal(runtimeTakesClientFiles("ghcr.io/x/mastra-runtime:0.307.0-abc1234"), true);
  assert.equal(runtimeTakesClientFiles("ghcr.io/x/mastra-runtime:0.310.2-abc1234"), true);
  assert.equal(runtimeTakesClientFiles("ghcr.io/x/mastra-runtime:0.306.0-0f71c74"), false, "the release before it");
  assert.equal(runtimeTakesClientFiles("ghcr.io/x/mastra-runtime:0.305.0-8266b06"), false);
  assert.equal(runtimeTakesClientFiles(null), false, "an unknown version reads as too old");
  assert.equal(runtimeTakesClientFiles("ghcr.io/x/mastra-runtime:latest"), false);
});

test("the agent is told how files travel only where they do", () => {
  for (const locale of CLIENT_LOCALES) {
    const before = clientAudienceLine(locale, "Buddy");
    const withFilesLine = clientAudienceLine(locale, "Buddy", { files: true });
    assert.notEqual(before, withFilesLine, locale);
    assert.match(withFilesLine, /`file_link`/);
    assert.match(withFilesLine, /`html_link`/);
    assert.match(withFilesLine, /Buddy/);
    assert.ok(!withFilesLine.includes("{app}"), "the app's name is filled in");
    const missing = clientMissingFilesLine(locale, [{ name: "a.pdf", type: null, size: null }, { name: "b.png", type: null, size: null }]);
    assert.match(missing ?? "", /a\.pdf, b\.png/);
    assert.equal(clientMissingFilesLine(locale, []), null);
    assert.notEqual(missing, clientAttachmentLine(locale, [{ name: "a.pdf", type: null, size: null }]));
  }
  // Translated, not English in every language.
  assert.notEqual(clientAudienceLine("ja", "Buddy", { files: true }), clientAudienceLine("en", "Buddy", { files: true }));
  assert.notEqual(clientAudienceLine("zh-CN", "Buddy", { files: true }), clientAudienceLine("en", "Buddy", { files: true }));
  assert.notEqual(
    clientMissingFilesLine("ja", [{ name: "a", type: null, size: null }]),
    clientMissingFilesLine("en", [{ name: "a", type: null, size: null }]),
  );
});

test("a client's message carries its files to the agent computer, and nothing else in the delivery changes", () => {
  const delivery = {
    turn: {
      id: "turn-1", tenant_id: TENANT, agent_slug: "freee", attempts: 0, redeliveries: 0, requested_by: null, locale: "ja",
      conversation_key: "client:c1", status: "ready", joined_turn_id: null,
    },
    inputs: [
      {
        id: MESSAGE, kind: "client", external_id: "m_1", author_external_id: "u_1", author_name: "Tanaka", agent_id: null,
        body: "Check this", created_at: "2026-11-20T01:00:00Z", recent: null, attachments: null,
      },
      {
        id: "9d0c1d3e-aaaa-4bbb-8ccc-000000000002", kind: "client", external_id: "m_2", author_external_id: "u_1", author_name: "Tanaka",
        agent_id: null, body: "and this", created_at: "2026-11-20T01:00:05Z", recent: null, attachments: null,
      },
    ],
  } as unknown as TurnDelivery;
  const file = { name: "receipt.jpg", type: "image/jpeg", size: 1200, url: "https://storage.example/a?sig=1" };
  const body = turnDeliveryBody(delivery, new Map(), {
    conversation: { key: "client:c1", surface: "client", id: "c1", title: "Shinjuku store" },
    memory: { thread: null, resource: "client_conversation:c1" },
    asker: null,
    requestContext: { tenant_id: TENANT },
    instructions: "…",
    context: null,
    files: { [MESSAGE]: [file] },
    notes: { "9d0c1d3e-aaaa-4bbb-8ccc-000000000002": "These files could not be handed to you: b.pdf." },
  });
  assert.deepEqual(body.messages[0]!.files, [file]);
  assert.equal("files" in body.messages[1]!, false, "a message without files carries no field");
  assert.equal("files" in body, false, "the map by message is not part of what is sent");
  assert.equal("notes" in body, false);
  assert.equal(body.messages[0]!.text, "Check this");
  // Said under the message it belongs to, so a message that joins a running turn says it too.
  assert.equal(body.messages[1]!.text, "and this\n\n[These files could not be handed to you: b.pdf.]");
  assert.equal(body.messages[1]!.body, "and this", "the client's own words stay as they were");
});

// ---------------------------------------------------------------------------
// Out

const TURN = { agentSlug: "freee", startedAt: "2026-11-20T01:00:00.000Z" };
const row = (over: Partial<FileLinkRow> = {}): FileLinkRow => ({
  link_id: LINK,
  tenant_id: TENANT,
  agent_slug: "freee",
  channel_platform: "agentos-client",
  created_at: "2026-11-20T01:00:30.000Z",
  filename: "sales-october.xlsx",
  title: null,
  mime_type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  size_bytes: 20480,
  status: "ready",
  expires_at: "2026-12-20T00:00:00.000Z",
  r2_key: `file-links/${TENANT}/obj`,
  ...over,
});

test("a reply file's id names its reply and its link, and nothing else parses as one", () => {
  const id = publicFileId(MESSAGE, LINK);
  assert.equal(id, `file_${MESSAGE.replace(/-/g, "")}${LINK}`);
  assert.deepEqual(parseFileId(id), { messageId: MESSAGE, linkId: LINK });
  for (const bad of [`file_${LINK}`, `card_${MESSAGE.replace(/-/g, "")}${LINK}`, id + "x", id.slice(0, -1), id.replace("file_", "file_/"), "", null, 7]) {
    assert.equal(parseFileId(bad), null, String(bad));
  }
});

test("only a button to one of our own file links is a file", () => {
  const own = [ORIGIN, "https://preview.agent-os.sh"];
  assert.equal(buttonFileLinkId(`${ORIGIN}/app/files/${LINK}`, own), LINK);
  assert.equal(buttonFileLinkId(`https://preview.agent-os.sh/app/files/${LINK}/`, own), LINK);
  for (const url of [
    `https://evil.example/app/files/${LINK}`, // not ours
    `${ORIGIN}/app/files/${LINK}/content`,
    `${ORIGIN}/app/files/short`,
    `${ORIGIN}/app/files/../${LINK}`,
    `${ORIGIN}/acme-hq/chat`,
    "not a url",
  ]) {
    assert.equal(buttonFileLinkId(url, own), null, url);
  }
  const other = "Zz9_-".repeat(6) + "Qq";
  const card = {
    state: "done",
    steps: [],
    buttons: [
      { label: "October sales", url: `${ORIGIN}/app/files/${LINK}` },
      { label: "Docs", url: "https://docs.example/guide" },
      { label: "Again", url: `${ORIGIN}/app/files/${LINK}` },
      { label: "Chart", url: `${ORIGIN}/app/files/${other}` },
    ],
  };
  assert.deepEqual(replyFileLinks(card, own), [
    { linkId: LINK, label: "October sales" },
    { linkId: other, label: "Chart" },
  ]);
  assert.deepEqual(replyFileLinks(null, own), []);
});

test("a file is offered while its link is ready and kept", () => {
  const now = Date.parse("2026-11-20T00:00:00Z");
  assert.equal(fileLinkServable(row(), now), true);
  assert.equal(fileLinkServable(row({ expires_at: null }), now), true, "a page is kept");
  assert.equal(fileLinkServable(row({ status: "pending" }), now), false);
  assert.equal(fileLinkServable(row({ expires_at: "2026-11-19T23:59:59.000Z" }), now), false);
});

test("a link is a reply's file only when the replying agent made it for that turn, in a client's conversation", () => {
  const now = Date.parse("2026-11-20T02:00:00Z");
  assert.equal(fileLinkOfReply(row(), TURN, now), true);
  assert.equal(fileLinkOfReply(row({ created_at: TURN.startedAt }), TURN, now), true);
  // A button is not proof. Each of these is a real link of the same agent computer that an agent could be talked into pointing at.
  for (const [why, other] of [
    ["made for members in a group", { channel_platform: "agentos" }],
    ["made for a chat channel", { channel_platform: "lark" }],
    ["made by a task", { channel_platform: null }],
    ["made by another agent", { agent_slug: "sales-sam" }],
    ["made before this turn began", { created_at: "2026-11-20T00:59:59.999Z" }],
    ["made yesterday, in another conversation", { created_at: "2026-11-19T01:00:30.000Z" }],
    ["not uploaded yet", { status: "pending" }],
    ["no longer kept", { expires_at: "2026-11-20T01:30:00.000Z" }],
    ["with a time that does not parse", { created_at: "soon" }],
  ] as const) {
    assert.equal(fileLinkOfReply(row(other as Partial<FileLinkRow>), TURN, now), false, why);
  }
  assert.equal(fileLinkOfReply(row(), { agentSlug: "freee", startedAt: "whenever" }, now), false);
});

test("a file's bytes are always a download, and a page keeps the charset it is read by", () => {
  const headers = clientFileHeaders({ contentType: "text/html; charset=utf-8" }, "2048");
  assert.equal(headers["Content-Type"], "text/html; charset=utf-8");
  assert.equal(headers["Content-Disposition"], "attachment");
  assert.equal(headers["X-Content-Type-Options"], "nosniff");
  assert.match(headers["Content-Security-Policy"]!, /sandbox/);
  assert.equal(headers["Cache-Control"], "private, no-store");
  assert.equal(headers["Content-Length"], "2048");
  assert.equal("Content-Length" in clientFileHeaders({ contentType: "image/png" }, null), false);
});

test("a reply's files come out beside its buttons, at an address of ours that takes the client's key", () => {
  const file = renderFile({ messageId: MESSAGE, row: row(), label: "October sales", origin: ORIGIN });
  assert.deepEqual(file, {
    id: publicFileId(MESSAGE, LINK),
    name: "sales-october.xlsx",
    label: "October sales",
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    size: 20480,
    url: `${ORIGIN}/api/v1/files/${publicFileId(MESSAGE, LINK)}`,
  });
  // A button that only repeats the file name is no label; a page's title is one.
  assert.equal(renderFile({ messageId: MESSAGE, row: row(), label: "sales-october.xlsx", origin: ORIGIN }).label, null);
  const page = renderFile({
    messageId: MESSAGE,
    row: row({ filename: "answer.html", title: "October in detail", mime_type: "text/html; charset=utf-8", expires_at: null }),
    label: "answer.html",
    origin: ORIGIN,
  });
  assert.equal(page.label, "October in detail");
  assert.equal(page.type, "text/html");

  const context: RenderContext = { locale: "en", agentName: "freee ふみ", ownOrigins: [ORIGIN], files: new Map([[MESSAGE, [file]]]) };
  const stored = {
    id: MESSAGE,
    body: "Here are the October sales.",
    status: "complete",
    card: {
      state: "done",
      steps: [],
      buttons: [
        { label: "October sales", url: `${ORIGIN}/app/files/${LINK}` },
        { label: "Docs", url: "https://docs.example/guide" },
      ],
    },
  };
  const reply = renderReply(stored, "done", context);
  assert.deepEqual(reply.files, [file]);
  assert.deepEqual(reply.buttons, [{ label: "Docs", url: "https://docs.example/guide" }], "the link itself is never handed to a client");
  assert.deepEqual(renderReply(stored, "done", { ...context, files: undefined }).files, []);

  const event = renderEvent(
    {
      id: "9d0c1d3e-aaaa-4bbb-8ccc-0000000000e1",
      type: "turn.completed",
      seq: 4,
      created_at: "2026-11-20T01:01:00Z",
      payload: { turn: { id: "9d0c1d3e-aaaa-4bbb-8ccc-0000000000a1", agent_slug: "freee", status: "done", created_at: "", completed_at: null }, message: stored },
    } as never,
    { computerId: "9d0c1d3e-aaaa-4bbb-8ccc-0000000000c1", conversation: "c_1", context },
  );
  assert.deepEqual(event.turn.files, [file]);
});

test("a picture can be linked as a file, and a script-carrying one cannot", () => {
  const body = { tenantId: TENANT, agentSlug: "iris", sizeBytes: 2048 };
  for (const [name, type] of [
    ["chart.png", "image/png"],
    ["photo.JPG", "image/jpeg"],
    ["photo.jpeg", "image/jpeg"],
    ["anim.gif", "image/gif"],
    ["shot.webp", "image/webp"],
  ] as const) {
    const parsed = parseAgentFileLinkReservation({ ...body, path: `users/agentos-u_1/workspace/c/${name}` });
    assert.ok(!("error" in parsed), name);
    assert.equal(parsed.contentType, type);
    assert.ok(parsed.expiresAt, "a picture is a file: its link ends after 30 days");
  }
  for (const name of ["logo.svg", "macro.xlsm", "run.exe", "page.php"]) {
    assert.ok("error" in parseAgentFileLinkReservation({ ...body, path: `users/agentos-u_1/workspace/c/${name}` }), name);
  }
});
