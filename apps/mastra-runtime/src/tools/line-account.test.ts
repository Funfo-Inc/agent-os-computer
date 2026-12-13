import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import {
  buildRichMenu,
  japanDate,
  lineRichMenuTool,
  lineStatsTool,
  readImageSize,
  richMenuProblem,
} from "./line-account";

// The tool bodies run the way the agentic loop calls them, against a stand-in for
// LINE that records every request. Nothing here reaches the network.

const AGENT = "probe";
const TOKEN_KEY = "LINE_CHANNEL_ACCESS_TOKEN__PROBE";

type Call = { method: string; url: string; headers: Record<string, string>; body: unknown };
type Reply = { status?: number; json?: unknown };

let calls: Call[] = [];
let replies: Record<string, Reply> = {};
const realFetch = globalThis.fetch;
let savedToken: string | undefined;

beforeEach(() => {
  calls = [];
  replies = {};
  savedToken = process.env[TOKEN_KEY];
  process.env[TOKEN_KEY] = "channel-token";
  globalThis.fetch = (async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input);
    const method = init.method ?? "GET";
    calls.push({ method, url, headers: (init.headers ?? {}) as Record<string, string>, body: init.body });
    const path = url.replace(/^https:\/\/api(-data)?\.line\.me/, "");
    const reply = replies[`${method} ${path}`] ?? { status: 200, json: {} };
    return new Response(JSON.stringify(reply.json ?? {}), { status: reply.status ?? 200 });
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
  if (savedToken === undefined) delete process.env[TOKEN_KEY];
  else process.env[TOKEN_KEY] = savedToken;
});

function pngHeader(width: number, height: number): Buffer {
  const head = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head);
  head.writeUInt32BE(13, 8);
  head.write("IHDR", 12, "ascii");
  head.writeUInt32BE(width, 16);
  head.writeUInt32BE(height, 20);
  return head;
}

function jpegHeader(width: number, height: number): Buffer {
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x04, 0x00, 0x00]);
  const frame = Buffer.alloc(11);
  frame.writeUInt8(0xff, 0);
  frame.writeUInt8(0xc0, 1);
  frame.writeUInt16BE(9, 2);
  frame.writeUInt8(8, 4);
  frame.writeUInt16BE(height, 5);
  frame.writeUInt16BE(width, 7);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, frame]);
}

const AREAS = [
  { x: 0, y: 0, width: 1250, height: 843, action: "message" as const, text: "What is Agent OS?" },
  { x: 1250, y: 0, width: 1250, height: 843, action: "uri" as const, uri: "https://example.com" },
];

function run(tool: typeof lineRichMenuTool | typeof lineStatsTool, input: unknown, files: Record<string, Buffer> = {}) {
  const execute = tool.execute as unknown as (i: unknown, c: unknown) => Promise<Record<string, unknown>>;
  return execute(input, {
    agent: { agentId: AGENT },
    workspace: {
      filesystem: {
        readFile: async (path: string) => {
          const file = files[path];
          if (!file) throw new Error("no such file");
          return file;
        },
      },
    },
  });
}

const PUBLISH = {
  action: "publish",
  imagePath: "menu.png",
  name: "main",
  chatBarText: "Menu",
  areas: AREAS,
};

test("reads the real size of a PNG and a JPEG, and refuses anything else", () => {
  assert.deepEqual(readImageSize(pngHeader(2500, 843)), { width: 2500, height: 843, mimeType: "image/png" });
  assert.deepEqual(readImageSize(jpegHeader(1200, 810)), { width: 1200, height: 810, mimeType: "image/jpeg" });
  assert.equal(readImageSize(Buffer.from("GIF89a, not one of ours")), null);
  assert.equal(readImageSize(Buffer.alloc(0)), null);
});

test("names what LINE would refuse, on LINE's own numbers", () => {
  const fine = { width: 2500, height: 843, byteLength: 1000 };
  assert.equal(richMenuProblem(fine, "Menu", AREAS), null);
  assert.match(richMenuProblem({ ...fine, byteLength: 1_000_001 }, "Menu", AREAS) ?? "", /1 MB/);
  assert.match(richMenuProblem({ ...fine, width: 799 }, "Menu", AREAS) ?? "", /wide/);
  assert.match(richMenuProblem({ ...fine, width: 2501 }, "Menu", AREAS) ?? "", /wide/);
  assert.match(richMenuProblem({ ...fine, height: 249, width: 800 }, "Menu", []) ?? "", /tall/);
  assert.match(richMenuProblem({ width: 1000, height: 1000, byteLength: 1 }, "Menu", AREAS) ?? "", /1\.45/);
  assert.match(richMenuProblem(fine, "fifteen chars!!", AREAS) ?? "", /chatBarText/);
  assert.match(richMenuProblem(fine, "Menu", []) ?? "", /1 to 20/);
  assert.match(richMenuProblem(fine, "Menu", Array(21).fill(AREAS[0])) ?? "", /1 to 20/);
  assert.match(richMenuProblem(fine, "Menu", [{ ...AREAS[1]!, x: 1251 }]) ?? "", /outside/);
  assert.match(richMenuProblem(fine, "Menu", [{ ...AREAS[0]!, text: " " }]) ?? "", /no text/);
  assert.match(richMenuProblem(fine, "Menu", [{ ...AREAS[1]!, uri: "" }]) ?? "", /no link/);
});

test("the size comes from the image and buttons become LINE's shape", () => {
  const menu = buildRichMenu({ width: 2500, height: 843, name: "main", chatBarText: "Menu", openByDefault: true, areas: AREAS });
  assert.deepEqual(menu.size, { width: 2500, height: 843 });
  assert.equal(menu.selected, true);
  assert.deepEqual(menu.areas[0], {
    bounds: { x: 0, y: 0, width: 1250, height: 843 },
    action: { type: "message", text: "What is Agent OS?" },
  });
  assert.deepEqual(menu.areas[1]?.action, { type: "uri", uri: "https://example.com" });
});

test("only buttons that reach the agent are offered", async () => {
  const validate = (input: unknown) =>
    lineRichMenuTool.inputSchema!["~standard"].validate(input) as { issues?: unknown };
  const area = { x: 0, y: 0, width: 10, height: 10, text: "x" };
  assert.equal(validate({ ...PUBLISH, areas: [{ ...area, action: "message" }] }).issues, undefined);
  // Postbacks reach the agent since the adapter turns them into messages.
  assert.equal(validate({ ...PUBLISH, areas: [{ ...area, action: "postback", data: "plan" }] }).issues, undefined);
  // A tab switch needs aliases this tool doesn't make yet.
  assert.notEqual(validate({ ...PUBLISH, areas: [{ ...area, action: "richmenuswitch" }] }).issues, undefined);
});

test("postback and date buttons need data, and become LINE's actions", () => {
  const image = { width: 2500, height: 843, byteLength: 1000 };
  const base = { x: 0, y: 0, width: 100, height: 100 };
  assert.match(
    richMenuProblem(image, "Menu", [{ ...base, action: "postback" }]) ?? "",
    /`postback` button with no data/,
  );
  const menu = buildRichMenu({
    width: 2500,
    height: 843,
    name: "m",
    chatBarText: "Menu",
    openByDefault: true,
    areas: [
      { ...base, action: "postback", data: "plan:b", text: "Plan B" },
      { ...base, action: "datetime", data: "booking", mode: "date" },
    ],
  });
  assert.deepEqual(menu.areas[0]?.action, { type: "postback", data: "plan:b", displayText: "Plan B" });
  assert.deepEqual(menu.areas[1]?.action, { type: "datetimepicker", data: "booking", mode: "date" });
});

test("publish validates, creates, uploads to the data host, then makes it the default", async () => {
  replies["POST /v2/bot/richmenu"] = { json: { richMenuId: "richmenu-new" } };
  replies["GET /v2/bot/user/all/richmenu"] = { json: { richMenuId: "richmenu-old" } };
  const result = await run(lineRichMenuTool, PUBLISH, { "menu.png": pngHeader(2500, 843) });

  assert.deepEqual(
    calls.map((call) => `${call.method} ${call.url}`),
    [
      "POST https://api.line.me/v2/bot/richmenu/validate",
      "GET https://api.line.me/v2/bot/user/all/richmenu",
      "POST https://api.line.me/v2/bot/richmenu",
      "POST https://api-data.line.me/v2/bot/richmenu/richmenu-new/content",
      "POST https://api.line.me/v2/bot/user/all/richmenu/richmenu-new",
    ],
  );
  assert.equal(calls[0]?.headers.Authorization, "Bearer channel-token");
  assert.equal(calls[3]?.headers["Content-Type"], "image/png");
  assert.deepEqual(JSON.parse(String(calls[0]?.body)).size, { width: 2500, height: 843 });
  assert.equal(result.richMenuId, "richmenu-new");
  assert.equal(result.previousDefaultMenuId, "richmenu-old");
  assert.match(String(result.note), /earlier menu still exists/);
});

test("a failed upload leaves no half-made menu, and the default never moves", async () => {
  replies["POST /v2/bot/richmenu"] = { json: { richMenuId: "richmenu-new" } };
  replies["POST /v2/bot/richmenu/richmenu-new/content"] = { status: 400, json: { message: "bad image" } };
  replies["GET /v2/bot/user/all/richmenu"] = { status: 404, json: { message: "no default richmenu" } };
  await assert.rejects(() => run(lineRichMenuTool, PUBLISH, { "menu.png": pngHeader(2500, 843) }), /upload the image.*bad image/);
  assert.equal(calls.at(-1)?.method, "DELETE");
  assert.equal(calls.at(-1)?.url, "https://api.line.me/v2/bot/richmenu/richmenu-new");
  assert.equal(calls.some((call) => call.url.includes("/user/all/richmenu/")), false);
});

test("a menu LINE won't take is reported with its detail and nothing is created", async () => {
  replies["POST /v2/bot/richmenu/validate"] = {
    status: 400,
    json: { message: "The request body has 1 error(s)", details: [{ property: "areas[0].action.uri", message: "invalid uri" }] },
  };
  await assert.rejects(
    () => run(lineRichMenuTool, PUBLISH, { "menu.png": pngHeader(2500, 843) }),
    /areas\[0\]\.action\.uri: invalid uri/,
  );
  assert.equal(calls.length, 1);
});

test("a bad image is refused before anything reaches LINE", async () => {
  await assert.rejects(() => run(lineRichMenuTool, PUBLISH, { "menu.png": pngHeader(1000, 1000) }), /1\.45/);
  await assert.rejects(() => run(lineRichMenuTool, PUBLISH, { "menu.png": Buffer.from("not an image") }), /PNG or JPEG/);
  await assert.rejects(() => run(lineRichMenuTool, PUBLISH), /could not read menu\.png/);
  await assert.rejects(() => run(lineRichMenuTool, { action: "publish" }), /needs imagePath/);
  assert.equal(calls.length, 0);
});

test("list marks the default, and says when the Manager holds it", async () => {
  const menu = { richMenuId: "richmenu-1", name: "main", chatBarText: "Menu", areas: [{}, {}] };
  replies["GET /v2/bot/richmenu/list"] = { json: { richmenus: [menu] } };
  replies["GET /v2/bot/user/all/richmenu"] = { json: { richMenuId: "richmenu-1" } };
  const own = await run(lineRichMenuTool, { action: "list" });
  assert.deepEqual(own.menus, [{ richMenuId: "richmenu-1", name: "main", chatBarText: "Menu", buttons: 2, isDefault: true }]);
  assert.equal(own.note, null);

  replies["GET /v2/bot/user/all/richmenu"] = { status: 403, json: { message: "the richmenu is owned by another channel" } };
  const manager = await run(lineRichMenuTool, { action: "list" });
  assert.equal(manager.defaultMenuId, null);
  assert.match(String(manager.note), /Official Account Manager/);
});

test("set_default, clear_default and delete act on the named menu", async () => {
  await run(lineRichMenuTool, { action: "set_default", richMenuId: "richmenu-1" });
  assert.equal(calls.at(-1)?.url, "https://api.line.me/v2/bot/user/all/richmenu/richmenu-1");
  await run(lineRichMenuTool, { action: "clear_default" });
  assert.deepEqual([calls.at(-1)?.method, calls.at(-1)?.url], ["DELETE", "https://api.line.me/v2/bot/user/all/richmenu"]);
  await run(lineRichMenuTool, { action: "delete", richMenuId: "richmenu-1" });
  assert.deepEqual([calls.at(-1)?.method, calls.at(-1)?.url], ["DELETE", "https://api.line.me/v2/bot/richmenu/richmenu-1"]);
  await assert.rejects(() => run(lineRichMenuTool, { action: "delete" }), /needs richMenuId/);
});

test("messages reports what's left, and says when no limit is set", async () => {
  replies["GET /v2/bot/message/quota"] = { json: { type: "limited", value: 200 } };
  replies["GET /v2/bot/message/quota/consumption"] = { json: { totalUsage: 150 } };
  const limited = await run(lineStatsTool, { report: "messages" });
  assert.deepEqual(limited.data, { limit: 200, used: 150, remaining: 50 });

  replies["GET /v2/bot/message/quota"] = { json: { type: "none" } };
  const open = await run(lineStatsTool, { report: "messages" });
  assert.deepEqual(open.data, { limit: null, used: 150, remaining: null });
  assert.match(String(open.note), /No target limit/);
});

test("followers default to yesterday in Japan and say when a day isn't counted yet", async () => {
  const date = japanDate(1);
  replies[`GET /v2/bot/insight/followers?date=${date}`] = { json: { status: "unready", followers: null } };
  const result = await run(lineStatsTool, { report: "followers" });
  assert.equal((result.data as { date: string }).date, date);
  assert.match(String(result.note), /finished counting/);
});

test("a rich menu's numbers need its id and default to the last week", async () => {
  await assert.rejects(() => run(lineStatsTool, { report: "rich_menu" }), /needs richMenuId/);
  await run(lineStatsTool, { report: "rich_menu", richMenuId: "richmenu-1" });
  assert.equal(
    calls.at(-1)?.url,
    `https://api.line.me/v2/bot/insight/richmenu/richmenu-1/summary?from=${japanDate(7)}&to=${japanDate(1)}`,
  );
});

test("Japan's date turns over nine hours before UTC's", () => {
  assert.equal(japanDate(0, Date.parse("2026-11-07T14:59:00Z")), "20261107");
  assert.equal(japanDate(0, Date.parse("2026-11-07T15:00:00Z")), "20261108");
  assert.equal(japanDate(1, Date.parse("2026-11-07T15:00:00Z")), "20261107");
});

test("neither tool does anything without this agent's own LINE channel", async () => {
  delete process.env[TOKEN_KEY];
  await assert.rejects(() => run(lineRichMenuTool, { action: "list" }), /no LINE channel connected/);
  await assert.rejects(() => run(lineStatsTool, { report: "messages" }), /no LINE channel connected/);
  assert.equal(calls.length, 0);
});
