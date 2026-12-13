import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { formatProductCny, parseMapVisual, parseProductsVisual, parseVisualReference, productOfferTotals, rankProductOffers, VISUAL_MAX_BYTES, type VisualReference } from "./visual-artifact";
import { decodeVisualArtifact, readVisualBytes, visualFileUrl } from "./load-visual-artifact";

const map = { version: 1, title: "Kyoto", places: [{ name: "Station", latitude: 34.9858, longitude: 135.7588 }] };
const content = JSON.stringify(map);
const ref: VisualReference = { shown: true, kind: "map", path: "users/alice/workspace/thread/outputs/kyoto.map.json", agentSlug: "guide", title: "Kyoto", sha256: createHash("sha256").update(content).digest("hex") };

test("both independently built planes use exactly the same visual contract", async () => {
  const [app, runtime] = await Promise.all([
    readFile(new URL("./visual-artifact.ts", import.meta.url), "utf8"),
    readFile(new URL("../../../apps/mastra-runtime/src/visual-artifact.ts", import.meta.url), "utf8"),
  ]);
  assert.equal(app, runtime);
});

test("maps validate location ranges, length limits and source link schemes", () => {
  assert.equal(parseMapVisual(map).connectPlaces, false);
  for (const latitude of [NaN, Infinity, 91, "35"]) assert.throws(() => parseMapVisual({ ...map, places: [{ ...map.places[0], latitude }] }));
  assert.throws(() => parseMapVisual({ ...map, places: [{ ...map.places[0], longitude: 181 }] }));
  for (const sourceUrl of ["javascript:alert(1)", "data:text/html,x", "http://example.com", "https://user:pass@example.com"]) assert.throws(() => parseMapVisual({ ...map, places: [{ ...map.places[0], sourceUrl }] }));
  assert.throws(() => parseMapVisual({ ...map, places: [] }));
  assert.throws(() => parseMapVisual({ ...map, places: Array(31).fill(map.places[0]) }));
  assert.throws(() => parseMapVisual({ ...map, title: "x".repeat(161) }));
  assert.throws(() => parseMapVisual({ ...map, version: 2 }));
  assert.throws(() => parseMapVisual({ ...map, connectPlaces: "yes" }));
  const clean = parseMapVisual({ ...map, tileUrl: "https://example.com", callback: "bad()" });
  assert.equal("tileUrl" in clean, false);
  assert.equal("callback" in clean, false);
});

test("only completed, valid artifact references render", () => {
  assert.deepEqual(parseVisualReference(JSON.stringify(ref)), ref);
  assert.equal(parseVisualReference({ ...ref, path: "./kyoto.map.json" }), null);
  for (const bad of [undefined, "{", { ...ref, shown: false }, { ...ref, sha256: "abc" }, { ...ref, kind: "script" }, { ...ref, path: "../kyoto.map.json" }, { ...ref, path: "/etc/a.html" }, { ...ref, path: "users/a.html" }, { ...ref, agentSlug: "../guide" }]) assert.equal(parseVisualReference(bad), null);
  assert.match(visualFileUrl(ref), /agent=guide&path=users%2Falice/);
});

test("reloaded references reconstruct the saved map and reject changed bytes", async () => {
  const restored = parseVisualReference(JSON.parse(JSON.stringify(ref)))!;
  const decoded = await decodeVisualArtifact(new TextEncoder().encode(content), restored);
  assert.equal(decoded.map?.places[0].name, "Station");
  await assert.rejects(decodeVisualArtifact(new TextEncoder().encode(content + " "), restored), /changed since/);
});

test("downloads retain the original bytes including a UTF-8 BOM", async () => {
  const bytes = new TextEncoder().encode("\uFEFF" + content);
  const decoded = await decodeVisualArtifact(bytes, { ...ref, sha256: createHash("sha256").update(bytes).digest("hex") });
  assert.deepEqual(decoded.bytes, bytes);
  assert.equal(decoded.map?.title, "Kyoto");
});

test("file loading rejects access failures and cancels oversized streams", async () => {
  await assert.rejects(readVisualBytes(new Response("no access", { status: 403 })), /Could not load/);
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({ pull(controller) { controller.enqueue(new Uint8Array(VISUAL_MAX_BYTES + 1)); }, cancel() { cancelled = true; } });
  await assert.rejects(readVisualBytes(new Response(body)), /too large/);
  assert.ok(cancelled);
  const bytes = await readVisualBytes(new Response(content));
  assert.equal(new TextDecoder().decode(bytes), content);
});

const offer = { name: "WAVE RIDER 10", site: "楽天市場", url: "https://item.rakuten.co.jp/mizunoshop/d1ga2104/", price: 12320, shipping: 0, points: [{ label: "通常 1%", amount: 112 }] };
const products = { version: 1, title: "Mizuno", checkedAt: "2026-11-08T14:16:00+09:00", offers: [offer] };

const cnyExchangeRate = { cnyPerJpy: 0.05, asOf: "2026-11-06", source: "Example reference", sourceUrl: "https://example.com/rates" };

test("CNY quotes require a positive rate, dated provenance and safe source, while old cards still load", () => {
  assert.equal(parseProductsVisual(products).cnyExchangeRate, undefined);
  assert.deepEqual(parseProductsVisual({ ...products, cnyExchangeRate: { ...cnyExchangeRate, callback: "buy()" } }).cnyExchangeRate, cnyExchangeRate);
  for (const cnyPerJpy of [0, -0.05, "0.05", NaN, Infinity, 101]) assert.throws(() => parseProductsVisual({ ...products, cnyExchangeRate: { ...cnyExchangeRate, cnyPerJpy } }));
  for (const asOf of ["today", "11/06/2026", "2026-11-06T12:00:00"]) assert.throws(() => parseProductsVisual({ ...products, cnyExchangeRate: { ...cnyExchangeRate, asOf } }));
  for (const sourceUrl of ["javascript:alert(1)", "https://user:secret@example.com", "http://example.com"]) assert.throws(() => parseProductsVisual({ ...products, cnyExchangeRate: { ...cnyExchangeRate, sourceUrl } }));
  assert.throws(() => parseProductsVisual({ ...products, cnyExchangeRate: { cnyPerJpy: 0.05 } }));
});

test("CNY conversion keeps JPY calculations and ranking intact, excludes conditional rewards and rounds only the displayed total", () => {
  const visual = parseProductsVisual({ ...products, cnyExchangeRate, offers: [
    { ...offer, points: [{ label: "base", amount: 112 }, { label: "conditional", amount: 224, conditional: true }] },
    { ...offer, price: 12000, shipping: undefined, points: [] },
  ] });
  const totals = productOfferTotals(visual.offers[0]);
  assert.equal(formatProductCny(totals.pay, cnyExchangeRate), "CNY ¥616.00");
  assert.equal(formatProductCny(totals.effective, cnyExchangeRate), "CNY ¥610.40");
  assert.equal(formatProductCny(12320, { ...cnyExchangeRate, cnyPerJpy: 7.4485 / 176.77 }), "CNY ¥519.12");
  assert.equal(formatProductCny(1, { ...cnyExchangeRate, cnyPerJpy: 0.005 }), "CNY ¥0.01");
  assert.equal(formatProductCny(2, { ...cnyExchangeRate, cnyPerJpy: 0.005 }), "CNY ¥0.01");
  assert.equal(formatProductCny(0, cnyExchangeRate), "CNY ¥0.00");
  assert.equal(productOfferTotals(visual.offers[1]).shippingKnown, false);
  assert.deepEqual(rankProductOffers(visual), [1, 0]);
});

test("buying steps preserve bilingual instructions, reject unsafe links and remain optional", () => {
  const step = { title: "领取优惠券 · クーポンを獲得", detail: "下单前先领券。", url: "https://example.com/coupon" };
  assert.equal(parseProductsVisual(products).buyingSteps, undefined);
  assert.deepEqual(parseProductsVisual({ ...products, buyingSteps: [{ ...step, onclick: "buy()" }] }).buyingSteps, [step]);
  for (const url of ["javascript:alert(1)", "http://example.com", "https://user:secret@example.com", "data:text/html,x"]) {
    assert.throws(() => parseProductsVisual({ ...products, buyingSteps: [{ ...step, url }] }));
  }
  for (const buyingSteps of [null, "steps", Array(5).fill(step), [{ ...step, title: "x".repeat(101) }], [{ ...step, detail: "x".repeat(301) }]]) {
    assert.throws(() => parseProductsVisual({ ...products, buyingSteps }));
  }
});

test("product comparisons validate yen amounts, links and limits, and drop anything else", () => {
  const clean = parseProductsVisual({ ...products, html: "<script>", offers: [{ ...offer, onclick: "x()" }] });
  assert.equal("html" in clean, false);
  assert.equal("onclick" in clean.offers[0], false);
  assert.deepEqual(clean.assumptions, []);
  assert.deepEqual(clean.offers[0].details, []);
  for (const price of [-1, 1.5, "12320", NaN, 100_000_001]) assert.throws(() => parseProductsVisual({ ...products, offers: [{ ...offer, price }] }));
  for (const url of ["javascript:alert(1)", "http://item.rakuten.co.jp/", "https://u:p@example.com", "data:text/html,x"]) {
    assert.throws(() => parseProductsVisual({ ...products, offers: [{ ...offer, url }] }));
    assert.throws(() => parseProductsVisual({ ...products, offers: [{ ...offer, imageUrl: url }] }));
  }
  assert.throws(() => parseProductsVisual({ ...products, offers: [] }));
  assert.throws(() => parseProductsVisual({ ...products, offers: Array(13).fill(offer) }));
  assert.throws(() => parseProductsVisual({ ...products, checkedAt: "yesterday" }));
  assert.throws(() => parseProductsVisual({ ...products, pick: 1 }));
  assert.throws(() => parseProductsVisual({ ...products, offers: [{ ...offer, discount: 20000 }] }));
  assert.throws(() => parseProductsVisual({ ...products, offers: [{ ...offer, points: [{ label: "x", amount: 1, conditional: "yes" }] }] }));
  assert.equal(parseProductsVisual({ ...products, offers: [{ ...offer, shipping: null, imageUrl: "" }] }).offers[0].shipping, undefined);
});

test("totals come from the offer's own lines, and offers rank by the price after points", () => {
  const visual = parseProductsVisual({
    ...products,
    offers: [
      { ...offer, points: [{ label: "base", amount: 112 }, { label: "entry", amount: 500, conditional: true }] },
      { ...offer, name: "auction", price: 11000, shipping: undefined, points: [] },
      { ...offer, name: "coupon", price: 12500, shipping: 600, discount: 1000, points: [{ label: "base", amount: 120, limited: true }] },
    ],
  });
  assert.deepEqual(productOfferTotals(visual.offers[0]), { pay: 12320, points: 112, conditionalPoints: 500, effective: 12208, shippingKnown: true });
  assert.deepEqual(productOfferTotals(visual.offers[1]), { pay: 11000, points: 0, conditionalPoints: 0, effective: 11000, shippingKnown: false });
  assert.equal(productOfferTotals(visual.offers[2]).effective, 11980);
  assert.deepEqual(rankProductOffers(visual), [1, 2, 0]);
  const ref2: VisualReference = { ...ref, kind: "products", path: "users/alice/workspace/thread/outputs/shoes.products.json" };
  assert.deepEqual(parseVisualReference(ref2), ref2);
  assert.equal(parseVisualReference({ ...ref2, path: "users/alice/workspace/thread/outputs/shoes.json" }), null);
});
