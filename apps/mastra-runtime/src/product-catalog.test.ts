import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildCatalogHtml,
  CATALOG_LANGUAGES,
  catalogFilename,
  catalogRanking,
  catalogRows,
  formatCheckedAt,
  withCatalogPageHeights,
  withSummaryPageHeight,
  type CatalogInput,
} from "./product-catalog.js";
import { parseProductsVisual } from "./visual-artifact.js";

const visual = (extra: Record<string, unknown> = {}) =>
  parseProductsVisual({
    version: 1,
    title: "OPPO Find X9 Ultra 日本比价",
    description: "全新 · 12GB + 512GB",
    checkedAt: "2026-11-11T14:20:00+09:00",
    assumptions: ["楽天会员"],
    offers: [
      // Dearest listed first: the catalog ranks, the agent doesn't have to.
      { name: "Official", site: "OPPO 公式ストア", url: "https://shop.example.jp/x9", price: 225336, shipping: 0, points: [] },
      {
        name: "Find X9 Ultra 峡谷橙",
        site: "Yahoo!ショッピング",
        shop: "らいぶshop",
        url: "https://store.shopping.yahoo.co.jp/light/1.html",
        imageUrl: "https://img.example.jp/a.jpg",
        condition: "全新",
        price: 211447,
        shipping: 0,
        points: [
          { label: "PayPay 基础积分 1%", amount: 2114 },
          { label: "店铺积分 5%", amount: 10572 },
          { label: "LYP Premium 会员加赠 +2%", amount: 4228, conditional: true },
        ],
        details: ["峡谷橙", "12GB + 512GB", "厂商保修 1 年"],
        note: "不是正规代理店",
      },
      { name: "Find X9 Ultra", site: "楽天市場", shop: "楽天ビック", url: "https://biccamera.rakuten.co.jp/item/1/", price: 233570, points: [{ label: "通常", amount: 2123 }] },
    ],
    ...extra,
  });

const input = (extra: Partial<CatalogInput> = {}, visualExtra: Record<string, unknown> = {}): CatalogInput => ({
  visual: visual(visualExtra),
  language: "zh-CN",
  notListed: [],
  ...extra,
});

test("offers are numbered by price after points, and the cheapest is the recommendation", () => {
  const rows = catalogRows(visual());
  assert.deepEqual(rows.map((row) => row.index), [1, 0, 2]);
  assert.deepEqual(rows.map((row) => row.rank), [1, 2, 3]);
  // Conditional points are not counted: 211,447 − 2,114 − 10,572.
  assert.equal(rows[0]?.totals.effective, 198761);
  assert.deepEqual(rows.map((row) => row.recommended), [true, false, false]);
});

test("an explicit pick is the recommendation without changing the numbering", () => {
  const rows = catalogRows(visual({ pick: 0 }));
  assert.deepEqual(rows.map((row) => row.index), [1, 0, 2]);
  assert.deepEqual(rows.map((row) => row.recommended), [false, true, false]);
});

test("every string from the agent is escaped, and nothing is a link or a script", () => {
  const hostile = '<script>alert(1)</script><img src=x onerror=alert(2)>"\'';
  const html = buildCatalogHtml(
    input(
      { reference: { label: hostile, price: 1 }, notListed: [hostile], footer: hostile },
      {
        title: hostile,
        description: hostile,
        assumptions: [hostile],
        offers: [
          {
            name: hostile,
            site: "<b>site</b>",
            shop: hostile,
            url: "https://shop.example.jp/a?x=<y>",
            condition: "<i>new</i>",
            price: 100,
            discount: 10,
            discountLabel: hostile,
            points: [{ label: hostile, amount: 1 }],
            details: [hostile],
            note: hostile,
          },
        ],
      },
    ),
  );
  assert.equal(html.includes("<script"), false);
  assert.equal(html.includes("<img src=x"), false);
  assert.equal(html.includes("<b>site</b>"), false);
  assert.equal(/<a[\s>]/i.test(html), false);
  assert.equal(/href=/i.test(html), false);
  // The only tags with a src are photos, and there are none here.
  assert.equal(/<img/i.test(html), false);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
});

test("a photo is drawn only from the data the agent computer fetched", () => {
  const data = "data:image/jpeg;base64,AAAA";
  const without = buildCatalogHtml(input());
  assert.equal(without.includes("https://img.example.jp/a.jpg"), false);
  assert.equal(/<img/i.test(without), false);
  assert.match(without, /暂无图片/);
  const withPhoto = buildCatalogHtml(input(), new Map([["https://img.example.jp/a.jpg", data]]));
  assert.equal(withPhoto.includes("https://img.example.jp/a.jpg"), false);
  // Once on the summary, once on the offer's own page.
  assert.equal(withPhoto.split(`src="${data}"`).length - 1, 2);
});

test("the page can load nothing from the network", () => {
  const html = buildCatalogHtml(input());
  assert.match(html, /Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"/);
  assert.equal(/https?:\/\//.test(html.replace(/<title>[\s\S]*?<\/title>/, "")), false);
});

test("the listing's host is shown as text, never its address", () => {
  const html = buildCatalogHtml(input());
  assert.match(html, /store\.shopping\.yahoo\.co\.jp/);
  assert.equal(html.includes("/light/1.html"), false);
});

test("yuan appear only with a verified rate, converted from the final yen amount", () => {
  assert.equal(buildCatalogHtml(input()).includes("约 "), false);
  const rated = input({}, { cnyExchangeRate: { cnyPerJpy: 0.04217, asOf: "2026-11-10", source: "ECB", sourceUrl: "https://www.ecb.europa.eu/" } });
  const html = buildCatalogHtml(rated);
  // 198,761 × 0.04217 = 8,381.75…
  assert.match(html, /198,761 日元/);
  assert.match(html, /约 8,382 元/);
  assert.doesNotMatch(html, /ECB/);
  assert.equal(rated.visual.cnyExchangeRate?.source, "ECB");
  assert.match(html, /参考汇率（2026-11-10）：1 日元 ≈ 0\.04217 元/);
  // The rate's source page is named, not linked.
  assert.equal(html.includes("ecb.europa.eu"), false);
});

test("unknown shipping and uncounted points are said, not hidden", () => {
  const html = buildCatalogHtml(input());
  assert.match(html, /实付 233,570 日元 \+ 运费/);
  assert.match(html, /<td>运费<\/td><td>未注明<\/td>/);
  assert.match(html, /LYP Premium 会员加赠 \+2% \(未计入\)/);
});

test("the ranking for the reply maps each number back to the agent's offer", () => {
  const lines = catalogRanking(input());
  assert.equal(lines.length, 3);
  assert.match(lines[0] ?? "", /^1\. offers\[1\] Yahoo!ショッピング · らいぶshop \[推荐\]: 积分后参考价 198,761 日元; 实付 211,447 日元; 返积分 12,686 积分; 另有 4,228 积分 需满足条件，未计入$/);
  assert.match(lines[2] ?? "", /^3\. offers\[2\] 楽天市場 · 楽天ビック: .*实付 233,570 日元 \+ 运费 \(未注明\)/);
});

test("every language draws the same catalog with its own labels", () => {
  const labels = { "zh-CN": "积分后参考价", ja: "ポイント後", en: "After points" } as const;
  for (const language of CATALOG_LANGUAGES) {
    const html = buildCatalogHtml(input({ language }));
    assert.match(html, new RegExp(`<html lang="${language}">`));
    assert.ok(html.includes(labels[language]), language);
    assert.equal(html.split('class="offer').length - 1, 3, language);
  }
  assert.match(buildCatalogHtml(input({ language: "ja" })), /198,761円/);
  assert.match(buildCatalogHtml(input({ language: "en" })), /JPY 198,761/);
});

test("Chinese descriptions inherit the buyer's locale without changing seller identity or point conditions", () => {
  const html = buildCatalogHtml(input());
  assert.doesNotMatch(html, /<span lang="ja">/);
  assert.match(html, /<div class="name">Find X9 Ultra 峡谷橙<\/div>/);
  assert.match(html, /<li>厂商保修 1 年<\/li>/);
  assert.match(html, /<td>PayPay 基础积分 1%<\/td><td>2,114 积分<\/td>/);
  assert.match(html, /<td>店铺积分 5%<\/td><td>10,572 积分<\/td>/);
  assert.match(html, /<td>LYP Premium 会员加赠 \+2% \(未计入\)<\/td><td>4,228 积分<\/td>/);
  assert.match(html, /<div class="shop">らいぶshop<\/div>/);
  assert.match(html, /198,761 日元/);
});

test("the time the prices were read keeps the offset the agent gave", () => {
  assert.equal(formatCheckedAt("2026-11-11T14:20:00+09:00"), "2026-11-11 14:20 (UTC+9)");
  assert.equal(formatCheckedAt("2026-11-11T05:20:00Z"), "2026-11-11 05:20 (UTC)");
  assert.equal(formatCheckedAt("2026-11-11T00:50:00-05:30"), "2026-11-11 00:50 (UTC−5:30)");
  assert.equal(formatCheckedAt("2026-11-11"), "2026-11-11");
});

test("file names are safe on every chat app and carry the date", () => {
  assert.equal(catalogFilename("OPPO Find X9 Ultra 日本比价", "2026-11-11T14:20:00+09:00", "pdf"), "OPPO-Find-X9-Ultra-日本比价-2026-11-11.pdf");
  assert.equal(catalogFilename('a/b\\c:d*e?"f<g>h|i', "2026-11-11T14:20:00+09:00", "png"), "a-b-c-d-e-f-g-h-i-2026-11-11.png");
  assert.equal(catalogFilename("../../etc/passwd", "2026-11-11T00:00:00Z", "pdf"), "etc-passwd-2026-11-11.pdf");
  assert.equal(catalogFilename("???", "2026-11-11T00:00:00Z", "pdf"), "catalog-2026-11-11.pdf");
  assert.equal(catalogFilename("x".repeat(200), "2026-11-11T00:00:00Z", "pdf").length, 48 + "-2026-11-11.pdf".length);
});

test("the summary page takes the height the renderer measured", () => {
  const html = buildCatalogHtml(input());
  assert.match(html, /<style id="summary-page">@page summary\{size:390px 780px;margin:0\}<\/style>/);
  const sized = withSummaryPageHeight(html, 1234.2);
  assert.match(sized, /<style id="summary-page">@page summary\{size:390px 1235px;margin:0\}<\/style>/);
  assert.equal(sized.split('id="summary-page"').length - 1, 1);
  // A lengthy seller warning or point breakdown stays with its own offer;
  // ordinary offers retain the phone-sized minimum instead of shrinking.
  const pages = withCatalogPageHeights(html, 1234.2, [960.2, 680, 780]);
  assert.match(pages, /@page offer-1\{size:390px 961px;margin:0\}/);
  assert.match(pages, /@page offer-2\{size:390px 780px;margin:0\}/);
  assert.match(pages, /style="page:offer-3"/);
  assert.equal(withCatalogPageHeights(pages, 1000, [900, 780, 780]).split('id="offer-pages"').length - 1, 1);
});
