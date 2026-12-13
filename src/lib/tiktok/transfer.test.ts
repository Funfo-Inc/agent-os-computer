import assert from "node:assert/strict";
import { test } from "node:test";
import { reserveTiktokTransfer, serveTiktokTransfer, tiktokTransfer, TIKTOK_TRANSFER_TTL_MS } from "./transfer";
import { tiktokFormIdFromResult } from "./post-settings";

const tenant = "cccccccc-1111-4111-8111-cccccccccccc";

test("transfer capabilities name one immutable object and expire with their original path", () => {
  const now = Date.now();
  const media = reserveTiktokTransfer(tenant, "tia", "video/mp4", now)!;
  const parts = media.pathname.split("/").slice(4);
  assert.deepEqual(tiktokTransfer(parts, now), { key: media.key, mime: "video/mp4" });
  assert.equal(tiktokTransfer(parts, now + TIKTOK_TRANSFER_TTL_MS), null);
  assert.notEqual(reserveTiktokTransfer(tenant, "tia", "video/mp4", now)?.key, media.key);
  assert.notEqual(tiktokTransfer([tenant, "another-agent", parts[2]], now)?.key, media.key);
  assert.equal(tiktokTransfer([tenant, "..", parts[2]], now), null);
  assert.equal(tiktokTransfer([...parts, "other.mp4"], now), null);
  assert.equal(reserveTiktokTransfer(tenant, "tia", "text/html", now), null);
});

test("only a completed form result can open its local posting card", () => {
  const url = `https://www.agent-os.sh/app/tiktok/posts/${tenant}`;
  assert.equal(tiktokFormIdFromResult({ status: "form_ready", url }), tenant);
  assert.equal(tiktokFormIdFromResult({ status: "failed", url }), null);
  assert.equal(tiktokFormIdFromResult({ status: "form_ready", url: url + "/video" }), null);
  assert.equal(tiktokFormIdFromResult({ status: "form_ready", url: "/bad" }), null);
});

test("the TikTok URL serves HEAD and range requests without redirecting or trusting object metadata", async () => {
  const media = reserveTiktokTransfer(tenant, "tia", "video/mp4")!;
  const path = media.pathname.split("/").slice(4);
  const url = new URL(media.pathname, "https://example.com");
  const head = await serveTiktokTransfer(new Request(url, { method: "HEAD" }), path, async (key, method) => {
    assert.equal(key, media.key);
    assert.equal(method, "HEAD");
    return new Response(null, { headers: { "Content-Length": "8" } });
  });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("content-length"), "8");
  assert.equal(head.body, null);
  const response = await serveTiktokTransfer(new Request(url, { headers: { Range: "bytes=3-5" } }), path, async (key, method, range) => {
    assert.equal(key, media.key);
    assert.equal(method, "GET");
    assert.equal(range, "bytes=3-5");
    return new Response("345", { status: 206, headers: { "Content-Type": "text/html", "Content-Range": "bytes 3-5/8", "Content-Length": "3" } });
  });
  assert.equal(response.status, 206);
  assert.equal(response.headers.get("content-type"), "video/mp4");
  assert.equal(response.headers.get("content-range"), "bytes 3-5/8");
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("location"), null);
  assert.equal(await response.text(), "345");
  assert.equal((await serveTiktokTransfer(new Request(url), ["bad"], async () => { throw Error("must not read"); })).status, 404);
});
