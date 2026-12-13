import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { fileLinkTool } from "./file-link.js";
import { HTML_LINK_MAX_BYTES, htmlLinkVisibilityTool } from "./html-link.js";
import { takeReplyButtons } from "../reply-buttons.js";
import { noteSenderWords, resetSenderWordsForTests } from "../sender-words.js";
import { setWorkspaceScopingActive } from "../workspace-scope.js";

type Input = { path: string; buttonLabel?: string; visibility?: "members" | "public"; publicRequest?: string };
type Execute = (input: Input, context: unknown) => Promise<Record<string, unknown>>;
type VisibilityInput = { link: string; visibility: "members" | "public"; publicRequest?: string };
let execute: Execute;
let changeVisibility: (input: VisibilityInput, context: unknown) => Promise<Record<string, unknown>>;

const saved = {
  TENANT_ID: process.env.TENANT_ID,
  FUNFO_GATEWAY_SECRET: process.env.FUNFO_GATEWAY_SECRET,
  MASTRA_ROOT: process.env.MASTRA_ROOT,
  APP_URL: process.env.APP_URL,
};
const realFetch = globalThis.fetch;
const TENANT = "11111111-2222-4333-8444-555555555555";
const LINK_ID = "L".repeat(32);
const EXPIRES = "2026-12-04T00:00:00.000Z";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const workbook = "users/lark-ou_alice/workspace/sales-october.xlsx";
// A real workbook is a zip: bytes that are not valid UTF-8, which html_link would refuse.
const bytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0xff, 0xfe, 0x00, 0x01]);

const lark = { platform: "lark", userId: "ou_alice", threadId: "lark:oc_dm:", messageId: "om_1", isDM: true };
function context(values: Record<string, unknown>) {
  return { agent: { agentId: "guide" }, requestContext: { get: (key: string) => values[key] } };
}
const channelCall = (input: Partial<Input> = {}) =>
  execute({ path: workbook, buttonLabel: "Download the sales", ...input }, context({ channel: lark }));

let calls: { url: string; method: string; body: unknown; headers: Record<string, string> }[] = [];
let respond: (url: string, method: string) => Response;
const okFlow = (url: string, method: string) => {
  if (url.endsWith("/api/runtime/file-links")) {
    return Response.json({ linkId: LINK_ID, uploadUrl: "https://r2.test/put?sig=1", contentType: XLSX });
  }
  if (method === "PUT") return new Response(null, { status: 200 });
  if (url.endsWith("/api/runtime/file-links/finalize")) return Response.json({ viewPath: `/app/files/${LINK_ID}`, expiresAt: EXPIRES });
  return new Response("unexpected", { status: 500 });
};
respond = okFlow;

let root: string;
before(async () => {
  root = await mkdtemp(join(tmpdir(), "agent-os-file-link-"));
  process.env.MASTRA_ROOT = root;
  process.env.TENANT_ID = TENANT;
  process.env.FUNFO_GATEWAY_SECRET = "test-only-secret";
  process.env.APP_URL = "https://agent-os.test/";
  await mkdir(join(root, "agents/guide/users/lark-ou_alice/workspace"), { recursive: true });
  await writeFile(join(root, "agents/guide", workbook), bytes);
  setWorkspaceScopingActive(true);
  const { withWorkspaceScope } = await import("../tools.js");
  // Attached as agents.ts does, so the sender's scope comes from the request context.
  execute = withWorkspaceScope(fileLinkTool).execute as unknown as Execute;
  changeVisibility = withWorkspaceScope(htmlLinkVisibilityTool).execute as unknown as typeof changeVisibility;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : init?.body;
    calls.push({ url, method, body, headers: Object.fromEntries(new Headers(init?.headers).entries()) });
    return respond(url, method);
  }) as typeof fetch;
});
afterEach(() => {
  calls = [];
  respond = okFlow;
  takeReplyButtons(context({ channel: lark }).requestContext);
  resetSenderWordsForTests();
});
after(async () => {
  globalThis.fetch = realFetch;
  setWorkspaceScopingActive(false);
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await rm(root, { recursive: true, force: true });
});

test("links the sender's workbook as a members-only download, under the reply as a button", async () => {
  const result = await channelCall();
  assert.equal(result.linked, true);
  assert.equal(result.url, `https://agent-os.test/app/files/${LINK_ID}`);
  assert.equal(result.expiresAt, EXPIRES);
  assert.equal(result.buttonAttached, true);
  assert.match(String(result.note), /signing in/);
  assert.match(String(result.note), /30 days/);

  const [reserve, put, finalize] = calls;
  assert.deepEqual(reserve!.body, {
    tenantId: TENANT, agentSlug: "guide", path: workbook, sizeBytes: bytes.length, channelPlatform: "lark", visibility: "members",
  });
  // The PUT sends the bytes unchanged, with exactly the Content-Type the URL was signed for.
  assert.equal(put!.method, "PUT");
  assert.equal(put!.headers["content-type"], XLSX);
  assert.deepEqual(Buffer.from(put!.body as Buffer), bytes);
  assert.deepEqual(finalize!.body, { tenantId: TENANT, linkId: LINK_ID });

  assert.deepEqual(takeReplyButtons(context({ channel: lark }).requestContext), [{ label: "Download the sales", url: result.url }]);
});

const said = (text: string, senderId = "ou_alice") => noteSenderWords({ agentSlug: "guide", platform: "lark", senderId, text });

test("in another app's conversation the file is attached to the reply, a picture included, and never made public", async () => {
  const picture = "users/lark-ou_alice/workspace/chart.png";
  await writeFile(join(root, "agents/guide", picture), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const inOtherApp = context({ channel: lark, client_files: "1" });

  // Asking for a public link there is not an error and makes none: nobody is handed the link.
  const result = await execute({ path: picture, buttonLabel: "October chart", visibility: "public" }, inOtherApp);
  assert.equal(result.linked, true);
  assert.equal(result.visibility, "members");
  assert.equal(result.buttonAttached, true);
  assert.match(String(result.note), /attached to your reply as a file/);
  assert.doesNotMatch(String(result.note), /signing in|30 days|members of this agent computer/i);
  // Recorded as made in another app's conversation, not under the chat platform: the control plane
  // hands a client only links recorded this way.
  assert.deepEqual(calls[0]!.body, {
    tenantId: TENANT, agentSlug: "guide", path: picture, sizeBytes: 8, channelPlatform: "agentos-client", visibility: "members",
  });
  assert.deepEqual(takeReplyButtons(inOtherApp.requestContext), [{ label: "October chart", url: result.url }]);

  // A workbook goes the same way, and a type that is neither is still refused.
  const workbookResult = await execute({ path: workbook }, inOtherApp);
  assert.match(String(workbookResult.note), /attached to your reply as a file/);
  takeReplyButtons(inOtherApp.requestContext);
  await assert.rejects(execute({ path: "users/lark-ou_alice/workspace/run.exe" }, inOtherApp), /Attach a picture/);
  await assert.rejects(execute({ path: "users/lark-ou_alice/workspace/drawing.svg" }, inOtherApp), /Attach a picture/);

  // Nor is a link opened up from there afterwards, the sender's own words or not: nothing is even looked up.
  said("make it public please");
  calls = [];
  const changed = await changeVisibility({ link: String(result.url), visibility: "public", publicRequest: "make it public" }, inOtherApp);
  assert.equal(changed.changed, false);
  assert.match(String(changed.note), /not as a link/);
  assert.equal(calls.length, 0);
});

test("anywhere else a picture is not something to link", async () => {
  await assert.rejects(channelCall({ path: "users/lark-ou_alice/workspace/chart.png" }), /Link an Excel/);
  assert.equal(calls.length, 0);
});

test("a button defaults to the file name", async () => {
  const result = await execute({ path: workbook }, context({ channel: lark }));
  assert.deepEqual(takeReplyButtons(context({ channel: lark }).requestContext), [{ label: "sales-october.xlsx", url: result.url }]);
});

const taskRun = {
  trigger_kind: "task_ticket", task_ticket_id: "ticket-1", background_run_id: "run-1", session_id: "s1",
  user_id: "alice-id", user_email: "alice@example.com", owner_user_id: "alice-id",
};
const taskWorkbook = "users/alice_example.com/workspace/s1/sales-october.xlsx";

test("a task gets the URL to put in the message it sends, with no button", async () => {
  await mkdir(join(root, "agents/guide/users/alice_example.com/workspace/s1"), { recursive: true });
  await writeFile(join(root, "agents/guide", taskWorkbook), bytes);
  const values = { ...taskRun };
  const result = await execute({ path: taskWorkbook }, context(values));
  assert.equal(result.linked, true);
  assert.equal(result.url, `https://agent-os.test/app/files/${LINK_ID}`);
  assert.equal(result.expiresAt, EXPIRES);
  assert.equal(result.buttonAttached, false);
  assert.match(String(result.note), /Put this URL in the message/);
  assert.match(String(result.note), /signing in/);
  assert.match(String(result.note), /30 days/);
  assert.deepEqual(calls[0]!.body, {
    tenantId: TENANT, agentSlug: "guide", path: taskWorkbook, sizeBytes: bytes.length, visibility: "members",
  });
  assert.deepEqual(takeReplyButtons(context(values).requestContext), []);
});


test("a public file needs the sender's own words, checked before anything is uploaded", async () => {
  const askPublic = (publicRequest?: string) => channelCall({ visibility: "public", ...(publicRequest ? { publicRequest } : {}) });
  await assert.rejects(askPublic(), /sender's own request/);
  // The model can't invent the request, and someone else's words don't count.
  said("10月の売上をまとめて");
  said("公開してください", "ou_bob");
  await assert.rejects(askPublic("公開してください"), /aren't in what the sender wrote/);
  said("はい");
  await assert.rejects(askPublic("はい"), /at least 3 characters/);
  assert.equal(calls.length, 0);

  said("取引先にも見せたいので、公開リンクにしてください");
  const result = await askPublic("公開リンクにしてください");
  assert.equal(result.linked, true);
  assert.equal(result.visibility, "public");
  assert.match(String(result.note), /Anyone with the link/);
  assert.match(String(result.note), /30 days/);
  const body = calls[0]!.body as Record<string, unknown>;
  assert.equal(body.visibility, "public");
  assert.deepEqual(body.publicRequest, { quote: "公開リンクにしてください", senderId: "ou_alice" });
});

test("a task can't make a link public, whatever it quotes", async () => {
  await assert.rejects(
    execute({ path: taskWorkbook, visibility: "public", publicRequest: "公開してください" }, context(taskRun)),
    /A task can't make a link public/,
  );
  assert.equal(calls.length, 0);
});

test("html_link_visibility makes a file's link public on the sender's request, and says it still expires", async () => {
  const LINK = `https://agent-os.test/app/files/${LINK_ID}`;
  respond = (url) => {
    if (url.endsWith("/lookup")) return Response.json({ agentSlug: "guide", path: workbook, visibility: "members", viewPath: `/app/files/${LINK_ID}`, expiresAt: EXPIRES });
    if (url.endsWith("/visibility")) return Response.json({ visibility: "public", viewPath: `/app/files/${LINK_ID}` });
    return new Response("unexpected", { status: 500 });
  };
  said("この資料を社外の人にも見せたいので公開して");
  const result = await changeVisibility({ link: LINK, visibility: "public", publicRequest: "公開して" }, context({ channel: lark }));
  assert.equal(result.changed, true);
  assert.equal(result.url, LINK);
  assert.match(String(result.note), new RegExp(`stops working at ${EXPIRES}`));
  assert.deepEqual(calls[1]!.body, { tenantId: TENANT, linkId: LINK_ID, visibility: "public", publicRequest: { quote: "公開して", senderId: "ou_alice" } });
});

test("a task can only link its owner's files", async () => {
  await mkdir(join(root, "agents/guide/users/bob_example.com/workspace"), { recursive: true });
  await writeFile(join(root, "agents/guide/users/bob_example.com/workspace/payroll.xlsx"), bytes);
  await assert.rejects(execute({ path: "users/bob_example.com/workspace/payroll.xlsx" }, context(taskRun)), /another person/);
  assert.equal(calls.length, 0);
});

test("anywhere else it links nothing and says what to do instead", async () => {
  for (const values of [
    { user_id: "alice", session_id: "t" },
    { ...taskRun, trigger_kind: "agent_run_dispatch" },
    { ...taskRun, trigger_kind: "feed_channel" },
    {},
  ]) {
    const result = await execute({ path: workbook, buttonLabel: "Download" }, context(values));
    assert.equal(result.linked, false, JSON.stringify(values));
    assert.match(String(result.note), /drive_upload/);
  }
  assert.equal(calls.length, 0);
});

test("only the sender's own files can be linked", async () => {
  await mkdir(join(root, "agents/guide/users/lark-ou_bob/workspace"), { recursive: true });
  await writeFile(join(root, "agents/guide/users/lark-ou_bob/workspace/payroll.xlsx"), bytes);
  await assert.rejects(channelCall({ path: "users/lark-ou_bob/workspace/payroll.xlsx" }), /another person/);
  await assert.rejects(channelCall({ path: "../escape.xlsx" }), /normalized/);
  assert.equal(calls.length, 0);
});

test("refuses other file types, empty files and files over the cap", async () => {
  const dir = join(root, "agents/guide/users/lark-ou_alice/workspace");
  await assert.rejects(channelCall({ path: "users/lark-ou_alice/workspace/report.html" }), /html_link/);
  await assert.rejects(channelCall({ path: "users/lark-ou_alice/workspace/macros.xlsm" }), /Link an Excel/);
  await assert.rejects(channelCall({ path: "users/lark-ou_alice/workspace/run.exe" }), /Link an Excel/);
  await writeFile(join(dir, "empty.csv"), "");
  await assert.rejects(channelCall({ path: "users/lark-ou_alice/workspace/empty.csv" }), /file is empty/);
  await writeFile(join(dir, "huge.xlsx"), Buffer.alloc(HTML_LINK_MAX_BYTES + 1, 0x61));
  await assert.rejects(channelCall({ path: "users/lark-ou_alice/workspace/huge.xlsx" }), /10 MB/);
  assert.equal(calls.length, 0);
});

test("a failed step surfaces the reason and attaches no button", async () => {
  respond = (url, method) => url.endsWith("/api/runtime/file-links") && method === "POST"
    ? Response.json({ error: "Could not reserve the link. Try again." }, { status: 503 })
    : okFlow(url, method);
  await assert.rejects(channelCall(), /Could not reserve/);
  respond = (url, method) => method === "PUT" ? new Response("denied", { status: 403 }) : okFlow(url, method);
  await assert.rejects(channelCall(), /HTTP 403/);
  assert.deepEqual(takeReplyButtons(context({ channel: lark }).requestContext), []);
});
