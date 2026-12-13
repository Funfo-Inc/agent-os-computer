import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { htmlLinkTool, htmlLinkVisibilityTool, HTML_LINK_MAX_BYTES } from "./html-link.js";
import { takeReplyButtons } from "../reply-buttons.js";
import { noteSenderWords, resetSenderWordsForTests } from "../sender-words.js";
import { setWorkspaceScopingActive } from "../workspace-scope.js";

type Input = { path: string; title: string; buttonLabel: string; visibility?: "members" | "public"; publicRequest?: string };
type Execute = (input: Input, context: unknown) => Promise<Record<string, unknown>>;
type VisibilityInput = { link: string; visibility: "members" | "public"; publicRequest?: string };
type ExecuteVisibility = (input: VisibilityInput, context: unknown) => Promise<Record<string, unknown>>;
let execute: Execute;
let changeVisibility: ExecuteVisibility;

const saved = {
  TENANT_ID: process.env.TENANT_ID,
  FUNFO_GATEWAY_SECRET: process.env.FUNFO_GATEWAY_SECRET,
  MASTRA_ROOT: process.env.MASTRA_ROOT,
  APP_URL: process.env.APP_URL,
};
const realFetch = globalThis.fetch;
const TENANT = "11111111-2222-4333-8444-555555555555";
const page = "users/lark-ou_alice/workspace/pages/report.html";
const html = "<!doctype html><html><body><h1>Q3 report</h1></body></html>";

const lark = { platform: "lark", userId: "ou_alice", threadId: "lark:oc_dm:", messageId: "om_1", isDM: true };
function context(values: Record<string, unknown>) {
  return { agent: { agentId: "guide" }, requestContext: { get: (key: string) => values[key] } };
}
const channelCall = (input: Partial<Input> = {}, channel: Record<string, unknown> = lark) =>
  execute({ path: page, title: "Q3 report", buttonLabel: "Open the report", ...input }, context({ channel }));

let calls: { url: string; method: string; body: unknown; headers: Record<string, string> }[] = [];
let respond: (url: string, method: string) => Response;
const okFlow = (url: string, method: string) => {
  if (url.endsWith("/api/runtime/file-links")) {
    return Response.json({ linkId: "L".repeat(32), uploadUrl: "https://r2.test/put?sig=1", contentType: "text/html; charset=utf-8" });
  }
  if (method === "PUT") return new Response(null, { status: 200 });
  if (url.endsWith("/api/runtime/file-links/finalize")) return Response.json({ viewPath: `/app/files/${"L".repeat(32)}` });
  return new Response("unexpected", { status: 500 });
};

let root: string;
before(async () => {
  root = await mkdtemp(join(tmpdir(), "agent-os-html-link-"));
  process.env.MASTRA_ROOT = root;
  process.env.TENANT_ID = TENANT;
  process.env.FUNFO_GATEWAY_SECRET = "test-only-secret";
  process.env.APP_URL = "https://agent-os.test/";
  await mkdir(join(root, "agents/guide/users/lark-ou_alice/workspace/pages"), { recursive: true });
  await writeFile(join(root, "agents/guide", page), html);
  setWorkspaceScopingActive(true);
  const { withWorkspaceScope } = await import("../tools.js");
  // Attached as agents.ts does, so the sender's scope comes from the request context.
  execute = withWorkspaceScope(htmlLinkTool).execute as unknown as Execute;
  changeVisibility = withWorkspaceScope(htmlLinkVisibilityTool).execute as unknown as ExecuteVisibility;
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
respond = okFlow;

test("links the sender's page and puts it under the reply as a button", async () => {
  const result = await channelCall();
  assert.equal(result.linked, true);
  assert.equal(result.url, `https://agent-os.test/app/files/${"L".repeat(32)}`);
  assert.equal(result.buttonAttached, true);

  const [reserve, put, finalize] = calls;
  assert.equal(reserve!.url, "https://agent-os.test/api/runtime/file-links");
  assert.deepEqual(reserve!.body, {
    tenantId: TENANT, agentSlug: "guide", path: page, sizeBytes: Buffer.byteLength(html), title: "Q3 report", channelPlatform: "lark",
    visibility: "members",
  });
  assert.equal(reserve!.headers.authorization, "Bearer test-only-secret");
  // The PUT sends the bytes with exactly the Content-Type the URL was signed for.
  assert.equal(put!.method, "PUT");
  assert.equal(put!.url, "https://r2.test/put?sig=1");
  assert.equal(put!.headers["content-type"], "text/html; charset=utf-8");
  assert.equal(Buffer.from(put!.body as Buffer).toString("utf8"), html);
  assert.deepEqual(finalize!.body, { tenantId: TENANT, linkId: "L".repeat(32) });

  const buttons = takeReplyButtons(context({ channel: lark }).requestContext);
  assert.deepEqual(buttons, [{ label: "Open the report", url: result.url }]);
});

test("off a chat channel it links nothing and says what to do instead", async () => {
  for (const values of [{ user_id: "alice", user_email: "alice", session_id: "t" }, {}]) {
    const result = await execute({ path: page, title: "x", buttonLabel: "Open" }, context(values));
    assert.equal(result.linked, false);
    assert.match(String(result.note), /present_visual/);
  }
  assert.equal(calls.length, 0);
});

test("only the sender's own files can be linked", async () => {
  await mkdir(join(root, "agents/guide/users/lark-ou_bob/workspace/pages"), { recursive: true });
  await writeFile(join(root, "agents/guide/users/lark-ou_bob/workspace/pages/private.html"), html);
  await assert.rejects(channelCall({ path: "users/lark-ou_bob/workspace/pages/private.html" }), /another person/);
  await mkdir(join(root, "agents/guide/users/alice@example.com/workspace"), { recursive: true });
  await writeFile(join(root, "agents/guide/users/alice@example.com/workspace/notes.html"), html);
  await assert.rejects(channelCall({ path: "users/alice@example.com/workspace/notes.html" }), /another person/);
  // In a group chat, only this chat's folder: not the sender's DM pages.
  const group = { platform: "lark", userId: "ou_alice", channelId: "oc_team", threadId: "lark:oc_team:om_9", messageId: "om_9", isDM: false };
  await assert.rejects(channelCall({}, group), /another person/);
  await assert.rejects(channelCall({ path: "../escape.html" }), /normalized/);
  assert.equal(calls.length, 0);
});

test("refuses files that aren't a usable HTML page", async () => {
  const dir = join(root, "agents/guide/users/lark-ou_alice/workspace/pages");
  await assert.rejects(channelCall({ path: "users/lark-ou_alice/workspace/pages/report.md" }), /\.html file/);
  await writeFile(join(dir, "plain.html"), "just text, no markup");
  await assert.rejects(channelCall({ path: "users/lark-ou_alice/workspace/pages/plain.html" }), /HTML markup/);
  await writeFile(join(dir, "empty.html"), "");
  await assert.rejects(channelCall({ path: "users/lark-ou_alice/workspace/pages/empty.html" }), /empty/);
  await writeFile(join(dir, "binary.html"), Buffer.from([0x3c, 0x70, 0x3e, 0xff, 0xfe]));
  await assert.rejects(channelCall({ path: "users/lark-ou_alice/workspace/pages/binary.html" }), /UTF-8/);
  await writeFile(join(dir, "huge.html"), Buffer.alloc(HTML_LINK_MAX_BYTES + 1, 0x61));
  await assert.rejects(channelCall({ path: "users/lark-ou_alice/workspace/pages/huge.html" }), /10 MB/);
  assert.equal(calls.length, 0);
});

test("a failed step surfaces the control plane's reason and attaches no button", async () => {
  respond = (url, method) => url.endsWith("/api/runtime/file-links") && method === "POST"
    ? Response.json({ error: "a linked page must be 10 MB or smaller" }, { status: 400 })
    : okFlow(url, method);
  await assert.rejects(channelCall(), /10 MB or smaller/);
  respond = (url, method) => method === "PUT" ? new Response("denied", { status: 403 }) : okFlow(url, method);
  await assert.rejects(channelCall(), /HTTP 403/);
  respond = (url, method) => url.endsWith("/finalize")
    ? Response.json({ error: "The upload did not match the page. Create the link again." }, { status: 409 })
    : okFlow(url, method);
  await assert.rejects(channelCall(), /did not match/);
  assert.deepEqual(takeReplyButtons(context({ channel: lark }).requestContext), []);
});

const LINK = `https://agent-os.test/app/files/${"L".repeat(32)}`;
const said = (text: string, senderId = "ou_alice", agentSlug = "guide") => noteSenderWords({ agentSlug, platform: "lark", senderId, text });

test("a public page needs the sender's own words, checked before anything is uploaded", async () => {
  await assert.rejects(channelCall({ visibility: "public" }), /sender's own request/);
  // The model can't invent the request: the words must be in what the sender wrote.
  said("10月の売上をまとめて");
  await assert.rejects(channelCall({ visibility: "public", publicRequest: "公開して" }), /aren't in what the sender wrote/);
  // Not someone else's words, nor words said to another agent.
  said("公開して", "ou_bob");
  said("公開して", "ou_alice", "other-agent");
  await assert.rejects(channelCall({ visibility: "public", publicRequest: "公開して" }), /aren't in what the sender wrote/);
  said("はい");
  await assert.rejects(channelCall({ visibility: "public", publicRequest: "はい" }), /at least 3 characters/);
  assert.equal(calls.length, 0);

  said("取引先にも見せたいので、公開リンクにしてください");
  const result = await channelCall({ visibility: "public", publicRequest: "「公開リンクにしてください」" });
  assert.equal(result.visibility, "public");
  assert.match(String(result.note), /Anyone with the link/);
  assert.deepEqual((calls[0]!.body as Record<string, unknown>).publicRequest, { quote: "「公開リンクにしてください」", senderId: "ou_alice" });
  assert.equal((calls[0]!.body as Record<string, unknown>).visibility, "public");
});

test("in another app's conversation the page is attached to the reply and never made public", async () => {
  const inOtherApp = context({ channel: lark, client_files: "1" });
  // Asking for a public page there needs no request and makes none.
  const result = await execute({ path: page, title: "Q3 report", buttonLabel: "Open the report", visibility: "public" } as Input, inOtherApp);
  assert.equal(result.linked, true);
  assert.equal(result.visibility, "members");
  assert.match(String(result.note), /attached to your reply as a file/);
  assert.doesNotMatch(String(result.note), /signing in|Members of this agent computer/);
  const reserve = calls[0]!.body as Record<string, unknown>;
  assert.equal(reserve.channelPlatform, "agentos-client");
  assert.equal(reserve.visibility, "members");
  assert.equal("publicRequest" in reserve, false);
  takeReplyButtons(inOtherApp.requestContext);
});

test("html_link_visibility makes the agent's own link public on the sender's request, on the same URL", async () => {
  const lookups: unknown[] = [];
  respond = (url) => {
    if (url.endsWith("/lookup")) { lookups.push(url); return Response.json({ agentSlug: "guide", path: page, visibility: "members", viewPath: `/app/files/${"L".repeat(32)}` }); }
    if (url.endsWith("/visibility")) return Response.json({ visibility: "public", viewPath: `/app/files/${"L".repeat(32)}` });
    return new Response("unexpected", { status: 500 });
  };
  await assert.rejects(changeVisibility({ link: LINK, visibility: "public" }, context({ channel: lark })), /sender's own request/);
  assert.equal(lookups.length, 0, "refused before any lookup");
  said("この資料を社外の人にも見せたいので公開して");
  const result = await changeVisibility({ link: LINK, visibility: "public", publicRequest: "公開して" }, context({ channel: lark }));
  assert.equal(result.changed, true);
  assert.equal(result.url, LINK);
  const [lookup, change] = calls;
  assert.deepEqual(lookup!.body, { tenantId: TENANT, linkId: "L".repeat(32) });
  assert.deepEqual(change!.body, { tenantId: TENANT, linkId: "L".repeat(32), visibility: "public", publicRequest: { quote: "公開して", senderId: "ou_alice" } });
  // Back to members-only needs no request, and a bare id works too.
  calls = [];
  const back = await changeVisibility({ link: "L".repeat(32), visibility: "members" }, context({ channel: lark }));
  assert.equal(back.changed, true);
  assert.deepEqual(calls[1]!.body, { tenantId: TENANT, linkId: "L".repeat(32), visibility: "members" });
});

test("html_link_visibility refuses links it may not change", async () => {
  said("公開してください");
  const ask = (link = LINK) => changeVisibility({ link, visibility: "public", publicRequest: "公開してください" }, context({ channel: lark }));
  await assert.rejects(ask("https://example.com/report"), /isn't a page or file link/);
  respond = (url) => url.endsWith("/lookup") ? Response.json({ agentSlug: "someone-else", path: page }) : okFlow(url, "POST");
  await assert.rejects(ask(), /Another agent made that link/);
  respond = (url) => url.endsWith("/lookup") ? Response.json({ agentSlug: "guide", path: "users/lark-ou_bob/workspace/pages/report.html" }) : okFlow(url, "POST");
  await assert.rejects(ask(), /another person/);
  respond = (url) => url.endsWith("/lookup") ? Response.json({ error: "Link not found." }, { status: 404 }) : okFlow(url, "POST");
  await assert.rejects(ask(), /No such link/);
  assert.equal(calls.some(call => call.url.endsWith("/visibility")), false);
  const offChannel = await changeVisibility({ link: LINK, visibility: "members" }, context({ user_id: "alice", session_id: "t" }));
  assert.equal(offChannel.changed, false);
});
