import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { parseRemovalReport, removalScriptLines, shQuote, type RemovalEntry } from "./runtime-storage-cleanup";

import {
  STORAGE_INSPECT_SCRIPT,
  buildCleanupItems,
  cleanupPathKind,
  parseStorageInspect,
  stagedCopyName,
  type CleanupScanRecord,
  type DriveOriginal,
} from "./runtime-storage-inspect";

const MB = 1024 ** 2;
const encode = (path: string) => Buffer.from(path).toString("base64");
const copyLine = (path: string, bytes = 2 * MB) => `COPY64\t${bytes}\t${encode(path)}`;
const cacheLine = (kind: string, path: string, bytes = 2 * MB) => `CACHE64\t${kind}\t${bytes}\t${encode(path)}`;

const FILE_ID = "2a010371-9aba-4a1c-a7ae-98fc7ebbaf4a";
const OTHER_ID = "56d2c41a-f6fe-4053-b6d0-5be7cb2abc84";
const CHAT = "1e9be155-190c-4610-9a4f-90443689a954";
const MY_CHAT = `agents/meeting-minutes/users/owner_agent-os.local/workspace/${CHAT}`;
const THEIR_CHAT = "agents/codex/users/someone_example.com/workspace/7ace7e41-3bbf-4f59-bec8-7d3558c2cf5f";

test("only copies and downloads inside a chat folder are removable by their shape", () => {
  const removable: [string, string][] = [
    [`${MY_CHAT}/attachments/${FILE_ID}/meeting-you.m4a`, "attachment-copies"],
    [`${MY_CHAT}/sharing-guide/.guide-validation/node_modules`, "packages"],
    [`${MY_CHAT}/node_modules`, "packages"],
    [`${MY_CHAT}/sharing-guide/.guide-validation/npm-cache/_cacache`, "npm-cache"],
    [`${MY_CHAT}/x/browsers/chromium_headless_shell-1255`, "browser"],
    [`${MY_CHAT}/x/browsers/ffmpeg-1013`, "browser"],
    [`${MY_CHAT}/x/browsers/chromium-tip-of-tree-1300`, "browser"],
  ];
  for (const [path, kind] of removable) assert.equal(cleanupPathKind(path)?.kind, kind, path);
  assert.equal(cleanupPathKind(removable[0][0])?.driveObjectId, FILE_ID);
  assert.equal(cleanupPathKind(removable[0][0])?.chat.chatFolder, MY_CHAT);

  const kept = [
    MY_CHAT, // a whole chat folder
    `${MY_CHAT}/`,
    `${MY_CHAT}/sharing-guide/ChatGPT-sharing-guide.html`, // what an agent made
    `${MY_CHAT}/outputs/2026-12-04 議事録.md`,
    `${MY_CHAT}/x/browsers/chromium_headless_shell-1255/chrome-headless-shell-linux-arm64/chrome-headless-shell`,
    `${MY_CHAT}/attachments/${FILE_ID}`, // the copy's folder, not the copy
    `${MY_CHAT}/attachments/not-a-file-id/meeting.m4a`,
    `${MY_CHAT}/attachments/${FILE_ID}/sub/meeting.m4a`,
    `${MY_CHAT}/x/chromium-latest`,
    "agents/codex/skills/tool/node_modules", // outside any chat
    "agents/codex/users/owner/node_modules",
    "data/mastra.db",
    "data/background-run-events/run.ndjson",
    "opt/claude-code/node_modules",
    `/${MY_CHAT}/node_modules`,
    `${MY_CHAT}/../../../../../../data/node_modules`,
    `${MY_CHAT}/./node_modules`,
    `${MY_CHAT}//node_modules`,
    `${MY_CHAT}/node_modules\0`,
    "",
  ];
  for (const path of kept) assert.equal(cleanupPathKind(path), null, JSON.stringify(path));
});

test("the scan's records are re-checked against the kind they claim", () => {
  const scan = parseStorageInspect([
    "TOTAL\t123\r",
    "EVENTS\t100\t4\t60\t2\r",
    "DUCKDB\t23\r",
    copyLine(`${MY_CHAT}/attachments/${FILE_ID}/売上\t\n.xlsx `),
    cacheLine("packages", `${MY_CHAT}/node_modules`),
    cacheLine("browser", `${MY_CHAT}/node_modules`), // claims the wrong kind
    cacheLine("packages", `${MY_CHAT}/report.html`), // not a download
    copyLine(`${MY_CHAT}/outputs/minutes.md`), // not a copy
    copyLine(MY_CHAT),
    `COPY64\t${MB}\t%%%`,
    `COPY64\t${MB}\t/w==`, // invalid UTF-8
    `ITEM64\t${21 * MB}\td\t${encode(MY_CHAT)}`, // the old scan's whole-folder rows
  ].join("\n"));
  assert.equal(scan.totalBytes, 123);
  assert.deepEqual(scan.events, { totalBytes: 100, totalCount: 4, staleBytes: 60, staleCount: 2 });
  assert.deepEqual(scan.observability, { bytes: 23 });
  assert.deepEqual(scan.records, [
    { kind: "attachment-copies", path: `${MY_CHAT}/attachments/${FILE_ID}/売上\t\n.xlsx `, bytes: 2 * MB },
    { kind: "packages", path: `${MY_CHAT}/node_modules`, bytes: 2 * MB },
  ]);
});

test("the copy's name follows the agent computer's staging", () => {
  assert.equal(stagedCopyName("meeting-20261204-1100-you.m4a"), "meeting-20261204-1100-you.m4a");
  assert.equal(stagedCopyName("a/b\\c.txt"), "a_b_c.txt");
  assert.equal(stagedCopyName(`  tab${String.fromCharCode(9)}and${String.fromCharCode(0)}.pdf  `), "taband.pdf");
  assert.equal(stagedCopyName("   "), "file");
  assert.equal(stagedCopyName("x".repeat(250)).length, 200);
});

const original = (over: Partial<DriveOriginal> = {}): DriveOriginal => ({
  id: FILE_ID,
  filename: "meeting-you.m4a",
  size_bytes: 16 * MB,
  status: "ready",
  trashed_at: null,
  ...over,
});
const labels = {
  agentNames: new Map([["meeting-minutes", "Meeting Minutes Emma"]]),
  ownChatTitles: new Map([[CHAT, "Agent OS事前ヒアリング"]]),
  ownSegments: new Set(["owner_agent-os.local"]),
};

test("a copy is offered only while Drive holds its original, ready, out of the trash, same name and size", () => {
  const copy: CleanupScanRecord = {
    kind: "attachment-copies",
    path: `${MY_CHAT}/attachments/${FILE_ID}/meeting-you.m4a`,
    bytes: 16 * MB,
  };
  const offered = (o: DriveOriginal | null, record = copy) =>
    buildCleanupItems([record], { ...labels, originals: new Map(o ? [[FILE_ID, o]] : []) }).length === 1;

  assert.equal(offered(original()), true);
  assert.equal(offered(original({ size_bytes: String(16 * MB) })), true, "bigint comes back as a string");
  assert.equal(offered(null), false, "gone from Drive");
  assert.equal(offered(original({ trashed_at: "2026-12-04T00:00:00Z" })), false, "in the trash");
  assert.equal(offered(original({ status: "pending" })), false);
  assert.equal(offered(original({ size_bytes: 16 * MB + 1 })), false, "changed since");
  assert.equal(offered(original({ size_bytes: null })), false);
  assert.equal(offered(original({ filename: "renamed.m4a" })), false);
  // What an agent wrote next to the copy (the transcript beside a recording)
  // is never the copy, even at the copy's size.
  assert.equal(
    offered(original(), { ...copy, path: `${MY_CHAT}/attachments/${FILE_ID}/transcript-meeting-you.speakers.json` }),
    false,
  );
});

test("rows group by chat and kind, and say nothing of another member's chat", () => {
  const records: CleanupScanRecord[] = [
    { kind: "attachment-copies", path: `${MY_CHAT}/attachments/${FILE_ID}/meeting-you.m4a`, bytes: 16 * MB },
    { kind: "attachment-copies", path: `${MY_CHAT}/attachments/${OTHER_ID}/meeting-meeting.m4a`, bytes: 15 * MB },
    { kind: "attachment-copies", path: `${THEIR_CHAT}/attachments/${OTHER_ID}/x.m4a`, bytes: 15 * MB },
    { kind: "browser", path: `${THEIR_CHAT}/b/chromium_headless_shell-1255`, bytes: 287 * MB },
    { kind: "browser", path: `${THEIR_CHAT}/b/ffmpeg-1013`, bytes: 4 * MB },
    { kind: "packages", path: `${THEIR_CHAT}/node_modules`, bytes: 42 * MB },
    { kind: "npm-cache", path: `${THEIR_CHAT}/npm-cache/_cacache`, bytes: MB / 2 }, // too small for a row
  ];
  const originals = new Map<string, DriveOriginal>([
    [FILE_ID, original()],
    [OTHER_ID, original({ id: OTHER_ID, filename: "meeting-meeting.m4a", size_bytes: 15 * MB })],
  ]);
  const items = buildCleanupItems(records, { ...labels, originals });

  assert.deepEqual(
    items.map((i) => [i.kind, i.bytes / MB, i.agentName, i.mine, i.chatTitle]),
    [
      ["browser", 291, null, false, null],
      ["packages", 42, null, false, null],
      ["attachment-copies", 31, "Meeting Minutes Emma", true, "Agent OS事前ヒアリング"],
    ],
  );
  const mine = items[2];
  assert.deepEqual(mine.fileNames, ["meeting-meeting.m4a", "meeting-you.m4a"]);
  assert.equal(mine.paths.length, 2);
  assert.equal(mine.id, `attachment-copies:${MY_CHAT}`);
  // The other member's copy's original has another name, so it isn't offered
  // at all; their rows carry no file names either way.
  assert.ok(items.filter((i) => !i.mine).every((i) => i.fileNames.length === 0 && i.chatTitle === null));
  assert.deepEqual(items[0].paths, [`${THEIR_CHAT}/b/chromium_headless_shell-1255`, `${THEIR_CHAT}/b/ffmpeg-1013`]);
});

// Exercise the actual shell script with GNU tools and a real ASCII-locale PTY,
// matching runtimeExec. macOS has BSD find; CI and the agent computer use GNU.
const hasGnuFind = spawnSync("find", ["--version"], { encoding: "utf8" })
  .stdout?.includes("GNU findutils");
const PTY_RUNNER = String.raw`
import errno, os, pty, sys
script = sys.stdin.read()
pid, fd = pty.fork()
if pid == 0:
    os.execvpe("bash", ["bash", "-c", script], os.environ)
while True:
    try:
        chunk = os.read(fd, 65536)
    except OSError as e:
        if e.errno == errno.EIO:
            break
        raise
    if not chunk:
        break
    sys.stdout.buffer.write(chunk)
os.close(fd)
_, status = os.waitpid(pid, 0)
sys.exit(os.waitstatus_to_exitcode(status))
`;

function runInPty(script: string, root: string) {
  return spawnSync("python3", ["-c", PTY_RUNNER], {
    input: script,
    encoding: "utf8",
    env: { ...process.env, MASTRA_ROOT: root, LC_ALL: "C", LANG: "C" },
    timeout: 30_000,
  });
}

/** Write a file of `bytes` and date everything on its path two hours back. */
function writeOld(root: string, rel: string, bytes: number, content = "x") {
  const abs = join(root, rel);
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content);
  truncateSync(abs, bytes);
}

function ageTree(root: string, rels: string[]) {
  const past = new Date(Date.now() - 2 * 60 * 60 * 1000);
  for (const rel of rels) {
    const parts = rel.split("/");
    for (let i = parts.length; i > 0; i--) utimesSync(join(root, ...parts.slice(0, i)), past, past);
  }
}

test("the storage scan finds only copies and downloads, in chats not used in the last hour", { skip: !hasGnuFind }, () => {
  const root = mkdtempSync(join(tmpdir(), "agent-os-storage-inspect-"));
  const chat = `agents/a/users/owner/workspace/${CHAT}`;
  const busy = "agents/a/users/owner/workspace/busy-chat";
  const elsewhere = mkdtempSync(join(tmpdir(), "agent-os-storage-elsewhere-"));
  const copy = `${chat}/attachments/${FILE_ID}/売上\t.xlsx `;
  const files = [
    copy,
    `${chat}/attachments/${FILE_ID}/transcript.speakers.json`,
    `${chat}/attachments/${FILE_ID}/tiny.txt`,
    `${chat}/outputs/minutes.md`,
    `${chat}/guide/node_modules/pkg/index.js`,
    `${chat}/guide/node_modules/pkg/node_modules/inner/index.js`,
    `${chat}/guide/npm-cache/_cacache/content/blob`,
    `${chat}/guide/browsers/chromium_headless_shell-1255/INSTALLATION_COMPLETE`,
    `${chat}/guide/browsers/chromium_headless_shell-1255/chrome`,
    `${chat}/guide/browsers/chromium-1300/chrome`, // an unfinished download: no marker
    `${busy}/node_modules/pkg/index.js`,
    "agents/a/skills/tool/node_modules/pkg/index.js",
  ];
  try {
    for (const rel of files) writeOld(root, rel, rel.endsWith("tiny.txt") ? 10 : MB);
    writeOld(elsewhere, "node_modules/pkg/index.js", MB);
    mkdirSync(join(root, "agents/a/users/owner/workspace"), { recursive: true });
    symlinkSync(elsewhere, join(root, "agents/a/users/owner/workspace/linked-chat"));
    ageTree(root, files.filter((rel) => !rel.startsWith(busy)));
    ageTree(elsewhere, ["node_modules/pkg/index.js"]);

    const scan = runInPty(STORAGE_INSPECT_SCRIPT, root);
    assert.equal(scan.status, 0, scan.stderr);
    const { records } = parseStorageInspect(scan.stdout);
    assert.deepEqual(
      records.map((r) => [r.kind, r.path]).sort(),
      [
        ["attachment-copies", copy],
        ["attachment-copies", `${chat}/attachments/${FILE_ID}/transcript.speakers.json`],
        ["browser", `${chat}/guide/browsers/chromium_headless_shell-1255`],
        ["npm-cache", `${chat}/guide/npm-cache/_cacache`],
        ["packages", `${chat}/guide/node_modules`],
      ].sort(),
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(elsewhere, { recursive: true, force: true });
  }
});

test("the removal script quotes every path and reports what it did", () => {
  const lines = removalScriptLines([
    { kind: "packages", path: "agents/a/users/o/workspace/c/it's here/node_modules", chatFolder: "agents/a/users/o/workspace/c", expectedBytes: null },
  ]);
  assert.equal(lines.at(-2), `busy_0="$(chat_busy 'agents/a/users/o/workspace/c')"`);
  assert.equal(
    lines.at(-1),
    `remove_safe 'packages' ${shQuote("agents/a/users/o/workspace/c/it's here/node_modules")} '' "$busy_0"`,
  );
  assert.deepEqual(removalScriptLines([]), []);
  assert.deepEqual(
    parseRemovalReport([
      `REMOVED64\t${encode("a/売上\n.xlsx")}\r`,
      `KEPT64\trecent\t${encode("b")}`,
      `KEPT64\tsomething-else\t${encode("c")}`,
      "noise",
    ].join("\n")),
    { removed: ["a/売上\n.xlsx"], kept: [{ path: "b", reason: "recent" }] },
  );
});

test("removal re-checks each path on the agent computer and keeps what changed", { skip: !hasGnuFind }, () => {
  const root = mkdtempSync(join(tmpdir(), "agent-os-storage-cleanup-"));
  const elsewhere = mkdtempSync(join(tmpdir(), "agent-os-storage-elsewhere-"));
  const chat = `agents/a/users/owner/workspace/${CHAT}`;
  const busy = "agents/a/users/owner/workspace/busy-chat";
  const linked = "agents/a/users/owner/workspace/linked-chat";
  const copy = `${chat}/attachments/${FILE_ID}/it's 売上.xlsx`;
  const resized = `${chat}/attachments/${OTHER_ID}/resized.m4a`;
  const files = [
    copy,
    resized,
    `${chat}/outputs/minutes.md`,
    `${chat}/guide/node_modules/pkg/index.js`,
    `${chat}/guide/browsers/chromium_headless_shell-1255/INSTALLATION_COMPLETE`,
    `${chat}/guide/browsers/chromium-1300/chrome`,
    `${busy}/node_modules/pkg/index.js`,
  ];
  const entry = (kind: RemovalEntry["kind"], path: string, folder = chat, expectedBytes: number | null = null): RemovalEntry =>
    ({ kind, path, chatFolder: folder, expectedBytes });
  try {
    for (const rel of files) writeOld(root, rel, MB);
    writeOld(elsewhere, "node_modules/pkg/index.js", MB);
    symlinkSync(elsewhere, join(root, linked));
    ageTree(root, files.filter((rel) => !rel.startsWith(busy)));

    const script = [
      "set -uo pipefail",
      'ROOT="${MASTRA_ROOT:-/home/mastra}"',
      ...removalScriptLines([
        entry("attachment-copies", copy, chat, MB),
        entry("attachment-copies", resized, chat, 2 * MB),
        entry("packages", `${chat}/guide/node_modules`),
        entry("browser", `${chat}/guide/browsers/chromium_headless_shell-1255`),
        entry("browser", `${chat}/guide/browsers/chromium-1300`),
        entry("packages", `${busy}/node_modules`, busy),
        entry("packages", `${linked}/node_modules`, linked),
        entry("npm-cache", `${chat}/gone/_cacache`),
      ]),
    ].join("\n");
    const run = runInPty(script, root);
    assert.equal(run.status, 0, run.stderr);
    const report = parseRemovalReport(run.stdout);

    assert.deepEqual(report.removed.sort(), [
      copy,
      `${chat}/guide/browsers/chromium_headless_shell-1255`,
      `${chat}/guide/node_modules`,
    ].sort());
    assert.deepEqual(
      report.kept.map((k) => [k.reason, k.path]).sort(),
      [
        ["changed", resized],
        ["changed", `${chat}/guide/browsers/chromium-1300`],
        ["recent", `${busy}/node_modules`],
        ["link", `${linked}/node_modules`],
        ["missing", `${chat}/gone/_cacache`],
      ].sort(),
    );
    assert.equal(existsSync(join(root, copy)), false);
    assert.equal(existsSync(join(root, `${chat}/attachments/${FILE_ID}`)), false, "the empty folder goes too");
    assert.equal(existsSync(join(root, resized)), true);
    assert.equal(existsSync(join(root, `${chat}/outputs/minutes.md`)), true);
    assert.equal(existsSync(join(root, `${busy}/node_modules/pkg/index.js`)), true);
    assert.equal(existsSync(join(elsewhere, "node_modules/pkg/index.js")), true, "nothing behind a link is touched");
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(elsewhere, { recursive: true, force: true });
  }
});
