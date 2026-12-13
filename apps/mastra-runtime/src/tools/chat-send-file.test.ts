import assert from "node:assert/strict";
import { after, before, beforeEach, test } from "node:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  __resetTurnScreenshots,
  CHAT_FILE_MAX_BYTES,
  chatFileAppName,
  chatSendsFiles,
  latestTurnScreenshot,
  rememberTurnScreenshot,
} from "../chat-files.js";
import { formatChannelContextBlock } from "../agent-request-context.js";
import { channelTurnKey } from "../reply-buttons.js";
import { runInWorkspaceScope, setWorkspaceScopingActive } from "../workspace-scope.js";
import { __resetChatSendFileTurns, chatSendFileTool, MAX_FILES_PER_TURN, sendFilename } from "./chat-send-file.js";

type Input = { path?: string; screenshot?: boolean; filename?: string };
type Result = { sent: boolean; delivered?: string; note: string };
type Posted = { markdown?: string; files?: { data: Buffer; filename: string; mimeType: string }[] };
const execute = chatSendFileTool.execute as unknown as (input: Input, context: unknown) => Promise<Result>;

const saved = {
  MASTRA_ROOT: process.env.MASTRA_ROOT,
  TENANT_ID: process.env.TENANT_ID,
  FUNFO_GATEWAY_SECRET: process.env.FUNFO_GATEWAY_SECRET,
};
const workbook = "users/wei_example.com/workspace/日历/2026年11月日历.xlsx";
const picture = "users/wei_example.com/workspace/menu.png";
const xlsxBytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0xff, 0xfe, 0x00, 0x01]);
let root: string;

before(async () => {
  root = await mkdtemp(join(tmpdir(), "agent-os-chat-send-file-"));
  process.env.MASTRA_ROOT = root;
  process.env.TENANT_ID = "11111111-2222-4333-8444-555555555555";
  process.env.FUNFO_GATEWAY_SECRET = "test-only-secret";
  await mkdir(join(root, "agents/sakura/users/wei_example.com/workspace/日历"), { recursive: true });
  await mkdir(join(root, "agents/sakura/users/someone_else/workspace"), { recursive: true });
  await writeFile(join(root, "agents/sakura", workbook), xlsxBytes);
  await writeFile(join(root, "agents/sakura", picture), Buffer.from("PNGDATA"));
  await writeFile(join(root, "agents/sakura/users/wei_example.com/workspace/empty.pdf"), Buffer.alloc(0));
  await writeFile(join(root, "agents/sakura/users/someone_else/workspace/payroll.xlsx"), xlsxBytes);
});

after(async () => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await rm(root, { recursive: true, force: true });
});

beforeEach(() => {
  __resetChatSendFileTurns();
  __resetTurnScreenshots();
});

function harness(options: { platform?: string; refuse?: boolean; noThread?: boolean } = {}) {
  const platform = options.platform ?? "wechat";
  const posted: Posted[] = [];
  const channel = { platform, threadId: `${platform}:buyer`, messageId: "m1", isDM: true, userId: "buyer" };
  const values: Record<string, unknown> = {
    agent_slug: "sakura",
    channel,
    ...(options.noThread
      ? {}
      : {
          __mastra_chat_channel_render: {
            platform,
            chatThread: {
              post: async (message: Posted) => {
                if (options.refuse) throw new Error("WeChat outbound post carried 1 file(s), none could be sent");
                posted.push(message);
                return { id: `sent-${posted.length}` };
              },
            },
          },
        }),
  };
  const context = { agent: { agentId: "sakura" }, requestContext: { get: (key: string) => values[key] } };
  return { posted, context, turnKey: channelTurnKey(context.requestContext)! };
}

test("only WeChat takes files, under its own name", () => {
  assert.equal(chatSendsFiles("wechat"), true);
  assert.equal(chatFileAppName("wechat"), "WeChat");
  for (const other of ["lark", "slack", "line", "agentos", "toString", "", null, undefined]) {
    assert.equal(chatSendsFiles(other), false, String(other));
    assert.equal(chatFileAppName(other), null);
  }
});

test("a workbook goes into the WeChat chat as a file, under the name the person sees", async () => {
  const h = harness();
  const result = await execute({ path: workbook }, h.context);
  assert.equal(result.sent, true);
  assert.equal(result.delivered, "file");
  assert.match(result.note, /2026年11月日历\.xlsx/);
  assert.match(result.note, /WeChat as a file/);
  assert.equal(h.posted.length, 1);
  const file = h.posted[0]!.files![0]!;
  assert.equal(h.posted[0]!.markdown, " ");
  assert.equal(file.filename, "2026年11月日历.xlsx");
  assert.deepEqual(file.data, xlsxBytes);
});

test("a picture goes as a photo, and a chosen name keeps the real extension", async () => {
  const h = harness();
  const result = await execute({ path: picture, filename: "今日菜单" }, h.context);
  assert.equal(result.delivered, "photo");
  const file = h.posted[0]!.files![0]!;
  assert.equal(file.filename, "今日菜单.png");
  assert.equal(file.mimeType, "image/png");
});

test("outside WeChat it sends nothing and points at the usual way", async () => {
  for (const platform of ["lark", "slack", "line"]) {
    const h = harness({ platform });
    const result = await execute({ path: workbook }, h.context);
    assert.equal(result.sent, false);
    assert.match(result.note, /file_link/);
    assert.equal(h.posted.length, 0);
  }
  const web = { agent: { agentId: "sakura" }, requestContext: { get: () => undefined } };
  const result = await execute({ path: workbook }, web);
  assert.equal(result.sent, false);
});

test("a turn with no conversation to post into sends nothing", async () => {
  const h = harness({ noThread: true });
  const result = await execute({ path: workbook }, h.context);
  assert.equal(result.sent, false);
});

test("WeChat refusing the file is reported, never claimed as sent", async () => {
  const h = harness({ refuse: true });
  const result = await execute({ path: workbook }, h.context);
  assert.equal(result.sent, false);
  assert.match(result.note, /did not take the file/);
  assert.match(result.note, /file_link/);
});

test("bad paths, missing and empty files are refused with a reason", async () => {
  const h = harness();
  await assert.rejects(() => execute({ path: "/etc/passwd" }, h.context), /normalized/);
  await assert.rejects(() => execute({ path: "users/../../secrets.json" }, h.context), /normalized/);
  await assert.rejects(() => execute({ path: "users/wei_example.com/workspace/nope.xlsx" }, h.context), /no file at that path/);
  await assert.rejects(() => execute({ path: "users/wei_example.com/workspace/empty.pdf" }, h.context), /empty/);
  await assert.rejects(() => execute({ path: "users/wei_example.com/workspace" }, h.context), /not a file/);
  await assert.rejects(() => execute({}, h.context), /either `path`/);
  await assert.rejects(() => execute({ path: workbook, screenshot: true }, h.context), /either `path`/);
  assert.equal(h.posted.length, 0);
});

test("a file over WeChat's cap is refused before anything is sent", async () => {
  const big = "users/wei_example.com/workspace/big.pdf";
  await writeFile(join(root, "agents/sakura", big), Buffer.alloc(CHAT_FILE_MAX_BYTES + 1, 1));
  const h = harness();
  await assert.rejects(() => execute({ path: big }, h.context), /larger than 20 MB/);
  assert.equal(h.posted.length, 0);
});

test("with workspace scoping on, another person's file is refused", async () => {
  setWorkspaceScopingActive(true);
  try {
    const h = harness();
    const scope = { kind: "person" as const, key: "p-wei", person: "wei_example.com" };
    await assert.rejects(() =>
      runInWorkspaceScope(scope, () => execute({ path: "users/someone_else/workspace/payroll.xlsx" }, h.context)),
    );
    const own = await runInWorkspaceScope(scope, () => execute({ path: workbook }, h.context));
    assert.equal(own.sent, true);
    assert.equal(h.posted.length, 1);
  } finally {
    setWorkspaceScopingActive(false);
  }
});

test("the latest browser screenshot of this turn goes as a photo", async () => {
  const h = harness();
  await assert.rejects(() => execute({ screenshot: true }, h.context), /no browser screenshot/);
  rememberTurnScreenshot(h.turnKey, { bytes: Buffer.from("OLD") });
  rememberTurnScreenshot(h.turnKey, { bytes: Buffer.from("NEW"), url: "https://item.rakuten.co.jp/x/" });
  const result = await execute({ screenshot: true, filename: "商品页面.png" }, h.context);
  assert.equal(result.sent, true);
  assert.equal(result.delivered, "photo");
  const file = h.posted[0]!.files![0]!;
  assert.equal(file.data.toString(), "NEW");
  assert.equal(file.mimeType, "image/png");
  assert.equal(file.filename, "商品页面.png");
});

test("screenshots are kept per turn, for 30 minutes, a few turns at a time", () => {
  const now = 1_000_000;
  rememberTurnScreenshot("a", { bytes: Buffer.from("A") }, now);
  assert.equal(latestTurnScreenshot("a", now + 29 * 60_000)?.bytes.toString(), "A");
  assert.equal(latestTurnScreenshot("a", now + 31 * 60_000), null);
  for (let i = 0; i < 12; i += 1) rememberTurnScreenshot(`t${i}`, { bytes: Buffer.from(String(i)) }, now);
  assert.equal(latestTurnScreenshot("t0", now), null);
  assert.equal(latestTurnScreenshot("t11", now)?.bytes.toString(), "11");
});

test("one turn sends at most a handful of files", async () => {
  const h = harness();
  for (let i = 0; i < MAX_FILES_PER_TURN; i += 1) {
    assert.equal((await execute({ path: picture }, h.context)).sent, true);
  }
  const over = await execute({ path: picture }, h.context);
  assert.equal(over.sent, false);
  assert.match(over.note, /already sent/);
  assert.equal(h.posted.length, MAX_FILES_PER_TURN);
});

test("names are cleaned to one plain file name", () => {
  assert.equal(sendFilename(undefined, "report.pdf"), "report.pdf");
  assert.equal(sendFilename("../../etc/passwd", "report.pdf"), "passwd.pdf");
  assert.equal(sendFilename("月报.PDF", "report.pdf"), "月报.PDF");
  assert.equal(sendFilename(`a${String.fromCharCode(0)}b.pdf`, "report.pdf"), "ab.pdf");
  assert.equal(sendFilename("   ", "report.pdf"), "report.pdf");
});

test("the WeChat context block tells the agent to send files itself; other chats and visitors don't get it", () => {
  const wechat = { platform: "wechat", isDM: true, userId: "buyer" } as never;
  const block = formatChannelContextBlock({ channel: wechat, sendsFiles: true });
  assert.match(block, /- Files: WeChat takes files from you/);
  assert.match(block, /chat_send_file/);
  assert.match(block, /screenshot: true/);
  assert.doesNotMatch(formatChannelContextBlock({ channel: wechat }), /- Files:/);
  assert.doesNotMatch(formatChannelContextBlock({ channel: wechat, sendsFiles: true, visitor: true }), /- Files:/);
  const lark = { platform: "lark", isDM: true, userId: "ou_1" } as never;
  assert.doesNotMatch(formatChannelContextBlock({ channel: lark, sendsFiles: true }), /- Files:/);
});
