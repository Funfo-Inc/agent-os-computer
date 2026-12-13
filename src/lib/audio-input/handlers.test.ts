import assert from "node:assert/strict";
import { test } from "node:test";
import { audioInputHandlers } from "./handlers";
import { AUDIO_INPUT_MAX_BYTES } from "./protocol";

const context = { tenantId: "computer-a", userId: "member-a", role: "member", isEmbedViewer: false };
const request = (method: string, body?: BodyInit, headers?: HeadersInit) => new Request("https://app.test/api/audio-input", { method, body, headers });

test("unauthenticated and embed visitors cannot read, enable, or transcribe", async () => {
  for (const auth of [Response.json({}, { status: 401 }), { ...context, isEmbedViewer: true }]) {
    const handlers = audioInputHandlers({ authorize: async () => auth, request: async () => { throw new Error("must not call runtime"); } });
    for (const method of ["GET", "PUT", "POST"] as const) {
      assert.equal((await handlers[method](request(method))).status, auth instanceof Response ? 401 : 403);
    }
  }
});

test("only owners/admins can save; status contains no credentials", async () => {
  let calls = 0;
  for (const role of ["member", "owner", "admin"]) {
    const handlers = audioInputHandlers({
      authorize: async () => ({ ...context, role }),
      request: async (tenant, path, init) => {
        calls++;
        assert.equal(tenant, "computer-a");
        assert.equal(path, "/admin/audio-input");
        assert.deepEqual(JSON.parse(String(init?.body)), { enabled: true });
        return Response.json({ enabled: true, hasKey: true, supported: true, secret: "must-never-leave" });
      },
    });
    const response = await handlers.PUT(request("PUT", JSON.stringify({ enabled: true, tenantId: "computer-b" })));
    assert.equal(response.status, role === "member" ? 403 : 200);
    assert.doesNotMatch(await response.text(), /must-never-leave/);
  }
  assert.equal(calls, 2);
});

test("members transcribe on the authorized computer with their server-resolved identity", async () => {
  const handlers = audioInputHandlers({
    authorize: async () => context,
    request: async (tenant, path, init) => {
      assert.equal(tenant, context.tenantId);
      assert.equal(path, "/admin/audio-input/transcriptions");
      assert.equal(new Headers(init?.headers).get("x-audio-input-user-id"), context.userId);
      assert.equal(new Headers(init?.headers).get("content-type"), "audio/webm");
      assert.equal(await new Response(init?.body).text(), "test audio");
      return Response.json({ text: "こんにちは。", ignored: "private" });
    },
  });
  const response = await handlers.POST(request("POST", "test audio", { "Content-Type": "audio/webm;codecs=opus", "X-Audio-Input-User-Id": "forged" }));
  assert.deepEqual(await response.json(), { text: "こんにちは。" });
  assert.equal(response.headers.get("cache-control"), "no-store");
});

test("invalid formats, empty audio, and oversized bodies never reach the runtime", async () => {
  let called = false;
  const handlers = audioInputHandlers({ authorize: async () => context,
    request: async () => { called = true; return Response.json({}); } });
  assert.equal((await handlers.POST(request("POST", "text", { "Content-Type": "text/plain" }))).status, 415);
  assert.equal((await handlers.POST(request("POST", "", { "Content-Type": "audio/mp4" }))).status, 400);
  assert.equal((await handlers.POST(request("POST", new Uint8Array(AUDIO_INPUT_MAX_BYTES + 1), { "Content-Type": "audio/webm" }))).status, 413);
  assert.equal(called, false);
});

test("older and sleeping computers fail closed and strip upstream details", async () => {
  for (const status of [404, 503]) {
    const handlers = audioInputHandlers({ authorize: async () => context,
      request: async () => Response.json({ error: "private upstream detail" }, { status }) });
    const response = await handlers.GET(request("GET"));
    const body = await response.json();
    if (status === 404) assert.deepEqual(body, { enabled: false, hasKey: false, supported: false, canManage: false });
    else assert.deepEqual(body, { code: "unavailable" });
  }
});
