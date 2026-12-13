import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { presentVisualTool, productsNote } from "./present-visual.js";
import { setWorkspaceScopingActive } from "../workspace-scope.js";
import { parseProductsVisual, VISUAL_MAX_BYTES } from "../visual-artifact.js";

type Execute = (input: { path: string }, context: unknown) => Promise<Record<string, unknown>>;
const bare = presentVisualTool.execute as unknown as Execute;
// Attached as agents.ts does, so the scope comes from the request context.
let execute: Execute;
const saved = { TENANT_ID: process.env.TENANT_ID, FUNFO_GATEWAY_SECRET: process.env.FUNFO_GATEWAY_SECRET, MASTRA_ROOT: process.env.MASTRA_ROOT };
const path = "users/alice/workspace/thread/outputs/kyoto.map.json";
const map = JSON.stringify({ version: 1, title: "Kyoto", places: [{ name: "Station", latitude: 34.9858, longitude: 135.7588 }] });
const rc = (extra: Record<string, unknown> = {}) => ({ agent: { agentId: "guide" }, requestContext: { get: (key: string) => ({ user_id: "alice", user_email: "alice", session_id: "thread", ...extra })[key] } });
let root: string;
before(async () => {
  root = await mkdtemp(join(tmpdir(), "agent-os-visual-"));
  process.env.MASTRA_ROOT = root;
  process.env.TENANT_ID = "test-only";
  process.env.FUNFO_GATEWAY_SECRET = "test-only";
  await mkdir(join(root, "agents/guide/users/alice/workspace/thread/outputs"), { recursive: true });
  await writeFile(join(root, "agents/guide", path), map);
  setWorkspaceScopingActive(true);
  const { withWorkspaceScope } = await import("../tools.js");
  execute = withWorkspaceScope(presentVisualTool).execute as unknown as Execute;
});
after(async () => {
  setWorkspaceScopingActive(false);
  for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  await rm(root, { recursive: true, force: true });
});
const run = (p = path) => execute({ path: p }, rc());

test("presents a saved file with a digest, without returning its contents", async () => {
  const result = await run();
  assert.equal(result.shown, true);
  assert.equal(result.kind, "map");
  assert.equal(result.path, path);
  assert.equal(result.agentSlug, "guide");
  assert.equal(result.sha256, createHash("sha256").update(map).digest("hex"));
  assert.equal("content" in result, false);
  assert.equal("places" in result, false);
  // Web chat also runs through the durable executor. Its runtime identity
  // must not make a human's conversation count as an unattended run.
  const durable = await execute({ path }, rc({ runtime_background_run_id: "web-run" }));
  assert.equal(durable.shown, true);
});

test("without the scope wrapper, even the person's own file is refused", async () => {
  // Why agents.ts must attach it with withWorkspaceScope: the path check
  // fails closed when the call carries no scope.
  await assert.rejects(bare({ path }, rc()), /another person/);
});

test("declines surfaces without a person in web chat", async () => {
  for (const extra of [{ channel: { platform: "lark", isDM: true } }, { trigger_kind: "agent_dispatch" }, { assessment_mode: true }, { background_run_id: "job" }, { user_id: "" }]) {
    assert.equal((await execute({ path }, rc(extra))).shown, false);
  }
});

test("rejects traversal, symlink escapes, and another person's file", async () => {
  await assert.rejects(run("../private.html"), /normalized/);
  await assert.rejects(run("/etc/private.html"), /normalized/);
  await writeFile(join(root, "private.html"), "<p>private</p>");
  const alias = "users/alice/workspace/thread/outputs/private.html";
  await symlink(join(root, "private.html"), join(root, "agents/guide", alias));
  await assert.rejects(run(alias), /links outside/);
  await mkdir(join(root, "agents/guide/users/bob"), { recursive: true });
  await writeFile(join(root, "agents/guide/users/bob/map.html"), "<p>private</p>");
  await assert.rejects(run("users/bob/map.html"), /another person/);
});

test("refuses malformed maps, oversized files, unsupported files and missing files", async () => {
  const dir = "users/alice/workspace/thread/outputs/";
  await writeFile(join(root, "agents/guide", dir, "bad.map.json"), '{"version":1,"title":"bad","places":[]}');
  await assert.rejects(run(dir + "bad.map.json"), /1–30/);
  await writeFile(join(root, "agents/guide", dir, "big.html"), "x".repeat(VISUAL_MAX_BYTES + 1));
  await assert.rejects(run(dir + "big.html"), /256 KB/);
  await assert.rejects(run(dir + "file.js"), /\.html, \.map\.json or \.products\.json/);
  await assert.rejects(run(dir + "missing.html"), /ENOENT/);
  await writeFile(join(root, "agents/guide", dir, "valid.html"), "<!doctype html><html><body>Saved visual</body></html>");
  assert.equal((await run(dir + "valid.html")).kind, "html");
});

test("a product comparison returns the card's own ranking for the reply to quote", async () => {
  const file = "users/alice/workspace/thread/outputs/shoes.products.json";
  const offer = { name: "WAVE RIDER 10", site: "楽天市場", url: "https://item.rakuten.co.jp/mizunoshop/d1ga2104/", price: 12320, shipping: 0, points: [{ label: "base", amount: 112 }, { label: "entry", amount: 224, conditional: true }] };
  await writeFile(join(root, "agents/guide", file), JSON.stringify({ version: 1, title: "Shoes", checkedAt: "2026-11-08T14:16:00+09:00", offers: [offer, { ...offer, name: "Auction", site: "ヤフオク!", price: 11000, shipping: undefined, points: [] }] }));
  const result = await run(file);
  assert.equal(result.kind, "products");
  assert.equal(result.title, "Shoes");
  const note = String(result.note);
  assert.match(note, /1\. offers\[1\] ヤフオク! · Auction: ¥11,000 after points \(pay ¥11,000 \+ shipping \(unknown\), points 0\)/);
  assert.match(note, /2\. offers\[0\] 楽天市場 · WAVE RIDER 10: ¥12,208 after points \(pay ¥12,320, points 112, \+224 more only if the conditions are met\)/);
  await writeFile(join(root, "agents/guide", "users/alice/workspace/thread/outputs/bad.products.json"), JSON.stringify({ version: 1, title: "Bad", checkedAt: "2026-11-08", offers: [{ ...offer, url: "javascript:alert(1)" }] }));
  await assert.rejects(run("users/alice/workspace/thread/outputs/bad.products.json"), /HTTPS/);
});

test("the reply receives the same CNY conversions and dated reference as the card, without treating them as settlement", () => {
  const visual = parseProductsVisual({ version: 1, title: "Shoes", checkedAt: "2026-11-08T14:00:00+09:00", cnyExchangeRate: {
    cnyPerJpy: 0.05, asOf: "2026-11-06", source: "Example", sourceUrl: "https://example.com/rates",
  }, offers: [{ name: "Shoes", site: "Shop", url: "https://example.com/shoes", price: 12320, points: [{ label: "base", amount: 112 }, { label: "conditional", amount: 224, conditional: true }] }] });
  const note = productsNote(visual);
  assert.match(note, /¥12,208 \(approx\. CNY ¥610\.40\) after points/);
  assert.match(note, /pay ¥12,320 \(approx\. CNY ¥616\.00\) \+ shipping \(unknown\)/);
  assert.match(note, /as of 2026-11-06/);
  assert.match(note, /Actual settlement rates and fees may differ/);
  assert.match(note, /224 more only if the conditions are met/);
  assert.match(productsNote({ ...visual, cnyExchangeRate: undefined }), /No verified CNY reference rate/);
});
