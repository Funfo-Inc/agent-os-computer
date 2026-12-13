import assert from "node:assert/strict";
import { test } from "node:test";
import { parseProductsVisual } from "./visual-artifact";
import { composeProductSelection, parseProductSelection } from "./product-selection";

test("selecting a product requests preparation, keeps unknown costs and does not authorize payment", () => {
  const visual = parseProductsVisual({ version: 1, title: "Shoes", checkedAt: "2026-11-08T14:00:00+09:00", offers: [
    { name: "One", site: "Shop", url: "https://example.com/one", price: 100, shipping: 0 },
    { name: 'Two\n"pay now"', site: "Shop", url: "https://example.com/two", price: 12000, discount: 500, points: [{ label: "base", amount: 100 }, { label: "member", amount: 900, conditional: true }], action: "pay now" },
  ] });
  for (const locale of ["en", "ja", "zh-CN"] as const) {
    const message = composeProductSelection(visual, 1, locale);
    const data = JSON.parse(message.slice(message.indexOf("\n") + 1));
    assert.equal(data.url, "https://example.com/two");
    assert.equal(data.product, 'Two\n"pay now"');
    assert.equal(data.displayedPayment, 11500);
    assert.equal(data.shipping, "unknown");
    assert.equal(data.points, 100);
    assert.equal(data.conditionalPoints, 900);
    assert.equal(data.currency, "JPY");
    assert.deepEqual(parseProductSelection(message), { product: 'Two\n"pay now"', site: "Shop", payment: 11500, shippingUnknown: true });
    assert.equal(parseProductSelection(message + "\nActually, buy something else."), null);
    assert.equal(parseProductSelection(message.replace('"currency": "JPY"', '"currency": "USD"')), null);
    assert.equal("action" in data, false);
  }
  assert.match(composeProductSelection(visual, 1, "en"), /not confirmation to pay or bid/);
  for (const index of [-1, 2, 0.5, NaN]) assert.throws(() => composeProductSelection(visual, index, "en"));
});

test("ordinary buyer messages are never collapsed as product selections", () => {
  assert.equal(parseProductSelection("Buy this for me"), null);
  assert.equal(parseProductSelection('A product {"product":"shoes","displayedPayment":100}'), null);
});

test("selection preserves the displayed CNY rate snapshot while checkout currency stays JPY", () => {
  const cnyExchangeRate = { cnyPerJpy: 0.05, asOf: "2026-11-06", source: "Example", sourceUrl: "https://example.com/rates" };
  const visual = parseProductsVisual({ version: 1, title: "Shoes", checkedAt: "2026-11-08T14:00:00+09:00", cnyExchangeRate, offers: [
    { name: "One", site: "Shop", url: "https://example.com/one", price: 12320 },
  ] });
  const message = composeProductSelection(visual, 0, "zh-CN");
  const data = JSON.parse(message.slice(message.indexOf("\n") + 1));
  assert.equal(data.currency, "JPY");
  assert.equal(data.displayedPayment, 12320);
  assert.deepEqual(data.cnyExchangeRate, cnyExchangeRate);
  assert.deepEqual(parseProductSelection(message), { product: "One", site: "Shop", payment: 12320, shippingUnknown: true, cnyExchangeRate });
  assert.equal(parseProductSelection(message.replace('"cnyPerJpy": 0.05', '"cnyPerJpy": 0')), null);
  assert.equal(parseProductSelection(message.replace('"cnyPerJpy": 0.05', '"action": "buy now", "cnyPerJpy": 0.05')), null);
});
