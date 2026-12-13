import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { browserLinkPath, browserLinkTool } from "./browser-link.js";
import { CLIENT_FILES_CONTEXT_KEY } from "../client-files.js";
import { takeReplyButtons } from "../reply-buttons.js";

type Execute = (input: { buttonLabel: string }, context: unknown) => Promise<Record<string, unknown>>;
const execute = browserLinkTool.execute as unknown as Execute;

const saved = {
  TENANT_ID: process.env.TENANT_ID,
  FUNFO_GATEWAY_SECRET: process.env.FUNFO_GATEWAY_SECRET,
  MASTRA_ROOT: process.env.MASTRA_ROOT,
  APP_URL: process.env.APP_URL,
  AGENT_OS_EDITION: process.env.AGENT_OS_EDITION,
};
const THREAD = "0b6f2c1e-3d4a-4b5c-8d6e-7f8091a2b3c4";
const lark = { platform: "lark", userId: "ou_alice", threadId: "lark:oc_dm:", messageId: "om_1", isDM: true };

function context(values: Record<string, unknown>, threadId: string | null = THREAD) {
  return { agent: { agentId: "browser-ben", threadId: threadId ?? undefined }, requestContext: { get: (key: string) => values[key] } };
}

let root: string;
before(async () => {
  root = await mkdtemp(join(tmpdir(), "agent-os-browser-link-"));
  process.env.MASTRA_ROOT = root;
  process.env.TENANT_ID = "11111111-2222-4333-8444-555555555555";
  process.env.FUNFO_GATEWAY_SECRET = "test-only-secret";
});
afterEach(() => {
  process.env.APP_URL = "https://agent-os.test/";
  delete process.env.AGENT_OS_EDITION;
  takeReplyButtons(context({ channel: lark }).requestContext);
});
after(async () => {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  await rm(root, { recursive: true, force: true });
});

test("in a chat app it hangs a button under the reply that opens this conversation's browser", async () => {
  process.env.APP_URL = "https://agent-os.test/";
  const ctx = context({ channel: lark });
  const result = await execute({ buttonLabel: "ブラウザを開く" }, ctx);
  const url = `https://agent-os.test/app/browser/${THREAD}`;
  assert.equal(result.linked, true);
  assert.equal(result.url, url);
  assert.equal(result.buttonAttached, true);
  assert.match(String(result.note), /don't send screenshots unless asked/);
  assert.deepEqual(takeReplyButtons(ctx.requestContext), [{ label: "ブラウザを開く", url }]);
});

test("the link is the conversation's own address: its memory thread, not the chat app's thread", () => {
  assert.equal(browserLinkPath(THREAD), `/app/browser/${THREAD}`);
  assert.equal(browserLinkPath("a/b"), "/app/browser/a%2Fb");
});

test("no link outside a chat app, on a person's own computer, in another app's conversation or without a thread", async () => {
  const web = await execute({ buttonLabel: "Open the browser" }, context({}));
  assert.equal(web.linked, false);
  assert.match(String(web.note), /Browser tab beside the chat/);

  process.env.AGENT_OS_EDITION = "local";
  const local = await execute({ buttonLabel: "Open the browser" }, context({ channel: lark }));
  assert.equal(local.linked, false);
  delete process.env.AGENT_OS_EDITION;

  const client = await execute({ buttonLabel: "Open the browser" }, context({ channel: lark, [CLIENT_FILES_CONTEXT_KEY]: "1" }));
  assert.equal(client.linked, false);

  const noThread = await execute({ buttonLabel: "Open the browser" }, context({ channel: lark }, null));
  assert.equal(noThread.linked, false);

  for (const result of [local, client, noThread]) {
    assert.match(String(result.note), /only if the person asks for a picture/);
  }
  assert.deepEqual(takeReplyButtons(context({ channel: lark }).requestContext), []);
});
