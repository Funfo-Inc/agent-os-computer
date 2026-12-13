// The product catalog an agent sends into a chat channel: one summary picture
// or a requested PDF, drawn from the same data as the web chat's comparison card
// (visual-artifact.ts) so both show the same ranking and the same totals.
//
// A chat channel shows no card and no screenshot (only `file` parts of the
// reply reach it), so a comparison there used to be a text list without a
// single product photo. This module is the fixed template: the agent passes
// data, never HTML, and every string below is escaped. The page is rendered
// with scripts off and the network off (product-catalog-render.ts); photos are
// fetched beforehand and embedded as data URIs (product-catalog-images.ts).
//
// Listing URLs are never drawn as links. The catalog goes to people outside
// the agent computer, and a document we generate must not carry a link the
// model wrote. Only the listing's host name is shown, as plain text.

import {
  productOfferTotals,
  rankProductOffers,
  type ProductOffer,
  type ProductOfferTotals,
  type ProductsVisual,
} from "./visual-artifact.js";

export const CATALOG_LANGUAGES = ["zh-CN", "ja", "en"] as const;
export type CatalogLanguage = (typeof CATALOG_LANGUAGES)[number];

/** The price the comparison is measured against: the maker's own store, or a market price. */
export type CatalogReference = { label: string; price: number };

export type CatalogInput = {
  visual: ProductsVisual;
  language: CatalogLanguage;
  reference?: CatalogReference;
  /** Shops that were checked and have no listing, or would not open. */
  notListed: string[];
  /** One closing line from the agent, e.g. how to order. */
  footer?: string;
};

export type CatalogRow = {
  /** 1 = lowest price after points. The number the buyer replies with. */
  rank: number;
  /** Index in `visual.offers`, as the agent passed them. */
  index: number;
  offer: ProductOffer;
  totals: ProductOfferTotals;
  recommended: boolean;
};

/** Phone-sized pages: readable in a chat app's viewer without zooming. */
export const CATALOG_PAGE = { width: 390, height: 780 } as const;

export function catalogRows(visual: ProductsVisual): CatalogRow[] {
  const ranked = rankProductOffers(visual);
  const pick = visual.pick ?? ranked[0];
  return ranked.flatMap((index, place) => {
    const offer = visual.offers[index];
    if (!offer) return [];
    return [{ rank: place + 1, index, offer, totals: productOfferTotals(offer), recommended: index === pick }];
  });
}

type Copy = {
  catalog: string;
  comparison: string;
  sorting: string;
  breakdown: string;
  pointsTiming: string;
  jpy: (amount: number) => string;
  cny: (amount: number) => string;
  points: (amount: number) => string;
  checked: string;
  recommended: string;
  afterPoints: string;
  pay: string;
  price: string;
  shipping: string;
  shippingUnknown: string;
  shippingFree: string;
  discount: string;
  earns: string;
  /** The same, inside the one-line sum on the summary. */
  earnsShort: string;
  limited: string;
  notCounted: string;
  conditional: (points: string) => string;
  assumptions: string;
  notListed: string;
  rate: (rate: string, asOf: string) => string;
  disclaimer: string;
  offerOf: (rank: number, total: number) => string;
  noPhoto: string;
};

const number = (value: number) => value.toLocaleString("en-US");

// ¥ alone reads as yuan to a buyer in China and as yen to one in Japan, so
// every amount names its currency in words.
const COPY: Record<CatalogLanguage, Copy> = {
  "zh-CN": {
    catalog: "选购清单",
    comparison: "门店比价",
    sorting: "按积分后参考价排序",
    breakdown: "价格明细",
    pointsTiming: "积分之后返还，不在结账时抵扣。",
    jpy: (amount) => `${number(amount)} 日元`,
    cny: (amount) => `约 ${number(amount)} 元`,
    points: (amount) => `${number(amount)} 积分`,
    checked: "查价时间",
    recommended: "推荐",
    afterPoints: "积分后参考价",
    pay: "实付",
    price: "标价",
    shipping: "运费",
    shippingUnknown: "未注明",
    shippingFree: "免运费",
    discount: "优惠",
    earns: "返积分",
    earnsShort: "返",
    limited: "限时",
    notCounted: "未计入",
    conditional: (points) => `另有 ${points} 需满足条件，未计入`,
    assumptions: "积分按以下条件计算",
    notListed: "查过但没有这款，或未能打开",
    rate: (rate, asOf) => `参考汇率（${asOf}）：1 日元 ≈ ${rate} 元。人民币金额仅供参考。`,
    disclaimer: "积分后参考价按 1 积分 = 1 日元计算，不是结账金额。价格、库存和积分以下单时为准。",
    offerOf: (rank, total) => `${rank} / ${total}`,
    noPhoto: "暂无图片",
  },
  ja: {
    catalog: "お買い物ガイド",
    comparison: "ショップ比較",
    sorting: "ポイント後の価格順",
    breakdown: "価格の内訳",
    pointsTiming: "ポイントは後日付与。決済時の値引きではありません。",
    jpy: (amount) => `${number(amount)}円`,
    cny: (amount) => `約${number(amount)}元`,
    points: (amount) => `${number(amount)}ポイント`,
    checked: "確認日時",
    recommended: "おすすめ",
    afterPoints: "ポイント後",
    pay: "支払額",
    price: "表示価格",
    shipping: "送料",
    shippingUnknown: "記載なし",
    shippingFree: "送料無料",
    discount: "割引",
    earns: "獲得ポイント",
    earnsShort: "獲得",
    limited: "期間限定",
    notCounted: "未加算",
    conditional: (points) => `ほかに ${points} は条件付きのため未加算`,
    assumptions: "ポイントの前提",
    notListed: "確認したが取り扱いなし、または開けなかった店",
    rate: (rate, asOf) => `参考レート（${asOf}）：1円 ≈ ${rate}元。人民元の金額は目安です。`,
    disclaimer: "ポイント後の価格は 1 ポイント = 1 円で計算しています。価格・在庫・ポイントは注文時のものが適用されます。",
    offerOf: (rank, total) => `${rank} / ${total}`,
    noPhoto: "画像なし",
  },
  en: {
    catalog: "Shopping shortlist",
    comparison: "Store comparison",
    sorting: "Sorted by price after points",
    breakdown: "Price breakdown",
    pointsTiming: "Points arrive later; they do not reduce the checkout payment.",
    jpy: (amount) => `JPY ${number(amount)}`,
    cny: (amount) => `≈ CNY ${number(amount)}`,
    points: (amount) => `${number(amount)} pts`,
    checked: "Checked",
    recommended: "Recommended",
    afterPoints: "After points",
    pay: "You pay",
    price: "Listed price",
    shipping: "Shipping",
    shippingUnknown: "not stated",
    shippingFree: "Free shipping",
    discount: "Discount",
    earns: "Points earned",
    earnsShort: "earns",
    limited: "limited-time",
    notCounted: "not counted",
    conditional: (points) => `${points} more only under conditions, not counted`,
    assumptions: "Points assume",
    notListed: "Checked, but not listed or would not open",
    rate: (rate, asOf) => `Reference rate (${asOf}): JPY 1 ≈ CNY ${rate}. CNY amounts are estimates.`,
    disclaimer: "Prices after points count 1 point as 1 yen. Prices, stock and points are those at the time of order.",
    offerOf: (rank, total) => `${rank} of ${total}`,
    noPhoto: "No photo",
  },
};

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char);
}

/** `2026-11-11T14:20:00+09:00` as `2026-11-11 14:20 (UTC+9)`, in the offset the agent gave. */
export function formatCheckedAt(checkedAt: string): string {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.exec(checkedAt);
  if (!match) return checkedAt.slice(0, 10);
  const [, date, time, zone] = match;
  const offset = zone === "Z" ? "UTC" : `UTC${zone?.startsWith("-") ? "−" : "+"}${Number(zone?.slice(1, 3))}${zone?.slice(4) === "00" ? "" : `:${zone?.slice(4)}`}`;
  return `${date} ${time} (${offset})`;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** A name that is safe as a file name on every chat app, with the date the prices were read. */
export function catalogFilename(title: string, checkedAt: string, extension: "png" | "pdf"): string {
  const base = [...title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").trim().replace(/\s+/g, "-")].slice(0, 48).join("").replace(/^[-.]+|[-.]+$/g, "");
  const date = /^\d{4}-\d{2}-\d{2}/.exec(checkedAt)?.[0];
  return `${[base || "catalog", date].filter(Boolean).join("-")}.${extension}`;
}

type Money = { jpy: string; cny: string | null };

function moneyFor(input: CatalogInput): (amount: number) => Money {
  const copy = COPY[input.language];
  const rate = input.visual.cnyExchangeRate?.cnyPerJpy;
  // Convert the final yen amount, never a sum of rounded yuan lines.
  return (amount) => ({ jpy: copy.jpy(amount), cny: rate === undefined ? null : copy.cny(Math.round(amount * rate)) });
}

const inline = (money: Money) => (money.cny ? `${money.jpy} (${money.cny})` : money.jpy);

/**
 * The ranking in the words and numbers the catalog shows, for the agent's
 * reply: it quotes these instead of doing its own arithmetic, and maps the
 * number a buyer answers with back to the offer it passed.
 */
export function catalogRanking(input: CatalogInput): string[] {
  const copy = COPY[input.language];
  const money = moneyFor(input);
  return catalogRows(input.visual).map((row) => {
    const parts = [
      `${copy.afterPoints} ${inline(money(row.totals.effective))}`,
      `${copy.pay} ${inline(money(row.totals.pay))}${row.totals.shippingKnown ? "" : ` + ${copy.shipping} (${copy.shippingUnknown})`}`,
      `${copy.earns} ${copy.points(row.totals.points)}`,
    ];
    if (row.totals.conditionalPoints) parts.push(copy.conditional(copy.points(row.totals.conditionalPoints)));
    return `${row.rank}. offers[${row.index}] ${row.offer.site}${row.offer.shop ? ` · ${row.offer.shop}` : ""}${row.recommended ? ` [${copy.recommended}]` : ""}: ${parts.join("; ")}`;
  });
}

// Print equivalents of landing.css's brand wash and globals.css's primary
// gradient. Kept self-contained: the exported PDF cannot load the web app CSS.
const STYLE = `
*{box-sizing:border-box;margin:0;padding:0}
:root{--ink:#171717;--muted:#66686d;--rule:#dedfe3;--teal:#459fa5;--blue:#4a94da;--accent:#276f85;--wash:radial-gradient(ellipse at 0% 8%,#f0862f20,transparent 58%),radial-gradient(ellipse at 54% 0%,#7b5bd619,transparent 52%),radial-gradient(ellipse at 100% 40%,#3a8fe01c,transparent 62%),radial-gradient(ellipse at 72% 90%,#dd5a8c0e,transparent 54%)}
html{-webkit-text-size-adjust:100%}
body{width:${CATALOG_PAGE.width}px;background:#fff;color:var(--ink);font-family:"Noto Sans CJK SC","PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans SC","Noto Sans",system-ui,sans-serif;font-size:12px;line-height:1.5;font-variant-numeric:tabular-nums;-webkit-font-smoothing:antialiased;-webkit-print-color-adjust:exact;print-color-adjust:exact}
html[lang="ja"] body,[lang="ja"]{font-family:"Noto Sans CJK JP","Hiragino Sans","Yu Gothic","Noto Sans JP","Noto Sans",system-ui,sans-serif}
html[lang="en"] body{font-family:"Noto Sans","Helvetica Neue",Arial,"Noto Sans CJK JP",system-ui,sans-serif}
@page{size:${CATALOG_PAGE.width}px ${CATALOG_PAGE.height}px;margin:0}
.sheet{page:summary;width:${CATALOG_PAGE.width}px;padding:25px 24px 24px;background-color:#fff;background-image:var(--wash);background-size:100% 330px;background-repeat:no-repeat}
.masthead,.running-head{display:flex;justify-content:space-between;align-items:center;gap:12px;padding-bottom:12px;border-bottom:1px solid #171717;font-size:10px}
.masthead{margin-bottom:23px}
.brand{display:flex;align-items:center;gap:6px;font-weight:750;letter-spacing:-.03em;font-size:12px}
.brand:before{content:"";width:11px;height:11px;display:block;flex:none;border-radius:55% 45% 42% 58%;background:linear-gradient(135deg,#f2b63b,#f0862f 25%,var(--teal) 65%,var(--blue))}
.edition{color:#5c6065;font-size:9px;letter-spacing:.08em;text-align:right}
h1{font-size:38px;line-height:1.08;font-weight:750;letter-spacing:-.055em;overflow-wrap:anywhere;max-width:300px;text-wrap:balance}
.sub{margin-top:12px;color:#53565c;font-size:11px;line-height:1.65}
.meta{margin-top:6px;color:var(--muted);font-size:9px}
.ref{margin-top:22px;padding:13px 0;border-top:1px solid #cfd3da;border-bottom:1px solid #cfd3da;display:flex;align-items:center;justify-content:space-between;gap:14px}
.ref b{flex:1;min-width:0;font-size:10px;font-weight:500;color:#575b62}
.reference-amount{text-align:right;flex:none}
.ref strong{display:block;font-size:17px;font-weight:650;letter-spacing:-.03em;white-space:nowrap}
.ref small{display:block;font-size:10px;color:var(--muted);margin-top:2px}
.section-heading{margin:25px 0 0;display:flex;align-items:baseline;justify-content:space-between;gap:10px}
.section-heading h2{font-size:11px;font-weight:700;letter-spacing:.1em}
.section-heading span{font-size:8.5px;color:var(--muted)}
.rows{display:flex;flex-direction:column}
.row{padding:17px 0 16px;border-bottom:1px solid var(--rule);break-inside:avoid}
.head{display:flex;align-items:center;gap:10px;min-width:0}
.no{font-family:Georgia,"Times New Roman",serif;font-style:italic;font-size:27px;line-height:1;min-width:33px;color:#7c848f;font-weight:400;flex:none}
.pick .no{color:var(--accent)}
.site{font-weight:700;font-size:14px;line-height:1.4;overflow-wrap:anywhere;letter-spacing:-.025em}
.head .site{flex:1;min-width:0}
.tag{flex:none;padding:3px 7px;border:1px solid #459fa54a;border-radius:999px;background:linear-gradient(115deg,#459fa51c,#4a94da1c);color:#236a80;font-size:9px;font-weight:650;white-space:nowrap}
.shop{margin-top:3px;margin-left:43px;color:var(--muted);font-size:10px;overflow-wrap:anywhere}
.row-main{display:flex;gap:15px;margin-top:12px;align-items:center}
.thumb{flex:none;width:77px;height:93px;background:#f7f8fa;overflow:hidden;display:flex;align-items:center;justify-content:center;color:#747b84;font-size:10px;text-align:center}
.thumb img{width:100%;height:100%;object-fit:contain;background:#fff;padding:4px}
.pick .thumb{width:96px;height:120px;background:var(--wash),#fff}
.pick .thumb img{background:transparent;mix-blend-mode:multiply}
.body{flex:1;min-width:0}
.variant{color:#6c7078;font-size:10px;line-height:1.45;overflow-wrap:anywhere}
.total{margin-top:6px}
.total i{display:block;font-style:normal;font-size:9px;color:var(--muted)}
.total b{display:block;font-size:23px;font-weight:700;letter-spacing:-.045em;line-height:1.3;white-space:nowrap;color:var(--ink)}
.total small{display:block;font-size:11px;color:#66717c;margin-top:3px}
.pick .total b{color:var(--accent);font-size:25px}
.math{margin-top:10px;display:flex;flex-wrap:wrap;justify-content:space-between;gap:3px 10px;color:#5f6268;font-size:10px}
.warn{margin-top:9px;padding-left:8px;border-left:2px solid #f0862f70;color:#7c5937;font-size:10px;line-height:1.6;overflow-wrap:anywhere}
.notes{margin-top:20px;color:#686b72;font-size:9px;line-height:1.8;display:flex;flex-direction:column;gap:8px;overflow-wrap:anywhere}
.notes b{font-weight:650;color:#44474e}
.cta{margin-top:21px;padding:14px 0 0;border-top:2px solid;border-image:linear-gradient(115deg,var(--teal),var(--blue)) 1;color:#264d62;font-size:12px;font-weight:650;line-height:1.6}
.offer{break-before:page;width:${CATALOG_PAGE.width}px;min-height:${CATALOG_PAGE.height}px;padding:22px 24px;background:#fff;display:flex;flex-direction:column}
.running-head{border-color:#d8dbe1;padding-bottom:9px;margin-bottom:17px}
.running-head .brand{font-size:10px}
.running-head .brand:before{width:9px;height:9px}
.running-head .edition{font-size:8px}
.offer .bar{display:flex;align-items:center;gap:10px;min-height:32px}
.offer .bar .n{flex:none;min-width:35px;font-family:Georgia,"Times New Roman",serif;font-style:italic;color:#858b94;font-size:34px;line-height:1;font-weight:400}
.offer.pick .bar .n{color:var(--accent)}
.offer .bar .site{flex:1;min-width:0;font-size:19px;font-weight:750;letter-spacing:-.035em}
.photo{margin:13px -24px 0;height:216px;flex:none;background:var(--wash),#fff;display:flex;align-items:center;justify-content:center;overflow:hidden;color:#747b84;font-size:12px}
.photo img{width:100%;height:100%;object-fit:contain;padding:12px 24px;mix-blend-mode:multiply}
.name{margin-top:17px;font-size:17px;font-weight:750;line-height:1.35;letter-spacing:-.035em;overflow-wrap:anywhere}
.where{margin-top:6px;color:#686d76;font-size:9px;overflow-wrap:anywhere;line-height:1.5}
.sum{margin-top:17px;padding:12px 0 14px;border-top:1px solid #2d333c;border-bottom:1px solid var(--rule);display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:7px 10px}
.sum .k{font-size:9px;color:#5b626e;font-weight:500}
.sum .v{margin-top:4px;font-size:31px;font-weight:700;color:#1c2b3d;letter-spacing:-.055em;line-height:1.15;white-space:nowrap}
.sum .c{font-size:12px;color:var(--accent);white-space:nowrap}
.breakdown-heading{margin-top:14px;font-size:10px;font-weight:700;letter-spacing:.06em;color:#444c58}
table{margin-top:7px;width:100%;border-collapse:collapse;font-size:11px;line-height:1.45}
td{padding:3px 0;vertical-align:top;overflow-wrap:anywhere}
td:last-child{text-align:right;white-space:nowrap;padding-left:12px}
tr.line td{padding-top:6px;border-top:1px solid #e2e4e8;font-weight:700}
tr.minor td{color:#6b7079;font-size:9.5px;padding:2px 0 2px 9px}
tr.minor td:last-child{padding-left:12px}
tr.off td{color:#71757c}
.timing{margin-top:7px;font-size:9px;line-height:1.5;color:#646b75}
.facts{margin-top:12px;list-style:none;display:flex;flex-wrap:wrap;gap:4px 0;color:#4e5968;font-size:9.5px}
.facts li{max-width:100%;overflow-wrap:anywhere}
.facts li:not(:last-child){padding-right:8px;margin-right:8px;border-right:1px solid #cbd3dc}
.caution{margin-top:12px;padding:3px 0 3px 10px;border-left:2px solid #f0862f70;color:#7b5e40;font-size:9.5px;line-height:1.65;overflow-wrap:anywhere}
.page-footer{margin-top:auto;padding-top:17px;display:flex;justify-content:space-between;gap:10px;font-size:8px;color:#707783}
@media print{.offer{break-inside:avoid}.row{break-inside:avoid}}
`;

const SUMMARY_PAGE_STYLE = /<style id="summary-page">[^<]*<\/style>/;
const OFFER_PAGE_STYLE = /<style id="offer-pages">[^<]*<\/style>/;

function summaryPageStyle(height: number): string {
  return `<style id="summary-page">@page summary{size:${CATALOG_PAGE.width}px ${height}px;margin:0}</style>`;
}

/**
 * Make the PDF's first page exactly as tall as the summary, so the summary is
 * one page whatever the number of offers instead of spilling two lines onto a
 * second. The renderer measures the height, which only a browser knows.
 */
export function withSummaryPageHeight(html: string, height: number): string {
  return html.replace(SUMMARY_PAGE_STYLE, summaryPageStyle(Math.max(1, Math.ceil(height))));
}

/** Keep a long point breakdown or seller caution on its offer's own page. */
export function withCatalogPageHeights(html: string, summaryHeight: number, offerHeights: number[]): string {
  const pages = offerHeights.map((height, index) =>
    `@page offer-${index + 1}{size:${CATALOG_PAGE.width}px ${Math.max(CATALOG_PAGE.height, Math.ceil(height))}px;margin:0}`,
  ).join("");
  return withSummaryPageHeight(html, summaryHeight)
    .replace(OFFER_PAGE_STYLE, `<style id="offer-pages">${pages}</style>`);
}

function photo(offer: ProductOffer, images: ReadonlyMap<string, string>, fallback: string): string {
  const data = offer.imageUrl ? images.get(offer.imageUrl) : undefined;
  // Only data URIs this process built are ever written into `src`.
  return data ? `<img alt="" src="${escapeHtml(data)}">` : escapeHtml(fallback);
}

/**
 * The whole catalog as one self-contained page: `#summary` is the picture and
 * the PDF's first page, and each `.offer` is one PDF page. `images` maps an
 * offer's `imageUrl` to the data URI fetched for it; a missing entry draws a
 * placeholder.
 */
export function buildCatalogHtml(input: CatalogInput, images: ReadonlyMap<string, string> = new Map()): string {
  const { visual, language } = input;
  const copy = COPY[language];
  const money = moneyFor(input);
  const rows = catalogRows(visual);
  const e = escapeHtml;
  // Descriptions arrive in the buyer's language and inherit the document's
  // locale and glyphs, even when the source listing was Japanese.

  const summaryRows = rows
    .map((row) => {
      const { offer, totals } = row;
      const effective = money(totals.effective);
      const variant = [offer.condition, ...offer.details.slice(0, 2)].filter(Boolean).join(" · ");
      const payment = `${copy.pay} ${money(totals.pay).jpy}${totals.shippingKnown ? "" : ` + ${copy.shipping} (${copy.shippingUnknown})`}`;
      return `<div class="row${row.recommended ? " pick" : ""}">
<div class="head"><span class="no">${String(row.rank).padStart(2, "0")}</span><span class="site">${e(offer.site)}</span>${row.recommended ? `<span class="tag">${e(copy.recommended)}</span>` : ""}</div>
${offer.shop ? `<div class="shop">${e(offer.shop)}</div>` : ""}
<div class="row-main">
<div class="thumb">${photo(offer, images, copy.noPhoto)}</div>
<div class="body">
${variant ? `<div class="variant">${e(variant)}</div>` : ""}
<div class="total"><i>${e(copy.afterPoints)}</i><b>${e(effective.jpy)}</b>${effective.cny ? `<small>${e(effective.cny)}</small>` : ""}</div>
</div>
</div>
<div class="math"><span>${e(payment)}</span><span>${e(copy.earnsShort)} ${e(copy.points(totals.points))}</span></div>
${offer.note ? `<div class="warn">${e(offer.note)}</div>` : ""}
</div>`;
    })
    .join("\n");

  const notes: string[] = [];
  if (input.notListed.length > 0) notes.push(`<div><b>${e(copy.notListed)}:</b> ${input.notListed.map(e).join(" · ")}</div>`);
  if (visual.assumptions.length > 0) notes.push(`<div><b>${e(copy.assumptions)}:</b> ${e(visual.assumptions.join(" · "))}</div>`);
  if (visual.cnyExchangeRate) {
    const rate = visual.cnyExchangeRate;
    notes.push(`<div>${e(copy.rate(String(rate.cnyPerJpy), rate.asOf.slice(0, 10)))}</div>`);
  }
  notes.push(`<div>${e(copy.disclaimer)}</div>`);

  const reference = input.reference
    ? (() => {
        const amount = money(input.reference.price);
        return `<div class="ref"><b>${e(input.reference.label)}</b><div class="reference-amount"><strong>${e(amount.jpy)}</strong>${amount.cny ? `<small>${e(amount.cny)}</small>` : ""}</div></div>`;
      })()
    : "";

  const offerPages = rows
    .map((row) => {
      const { offer, totals } = row;
      const effective = money(totals.effective);
      const pay = money(totals.pay);
      const lines: string[] = [`<tr><td>${e(copy.price)}</td><td>${e(copy.jpy(offer.price))}</td></tr>`];
      lines.push(
        `<tr><td>${e(copy.shipping)}</td><td>${e(offer.shipping === undefined ? copy.shippingUnknown : offer.shipping === 0 ? copy.shippingFree : copy.jpy(offer.shipping))}</td></tr>`,
      );
      if (offer.discount) lines.push(`<tr><td>${e(offer.discountLabel ?? copy.discount)}</td><td>−${e(copy.jpy(offer.discount))}</td></tr>`);
      lines.push(`<tr class="line"><td>${e(copy.pay)}</td><td>${e(pay.jpy)}</td></tr>`);
      lines.push(`<tr><td>${e(copy.earns)}</td><td>${e(copy.points(totals.points))}</td></tr>`);
      for (const line of offer.points) {
        const marks = [line.limited ? copy.limited : "", line.conditional ? copy.notCounted : ""].filter(Boolean).join(" · ");
        lines.push(
          `<tr class="minor${line.conditional ? " off" : ""}"><td>${e(line.label)}${marks ? ` (${e(marks)})` : ""}</td><td>${e(copy.points(line.amount))}</td></tr>`,
        );
      }
      const where = [offer.shop, offer.condition, hostOf(offer.url)].filter(Boolean) as string[];
      return `<section class="offer${row.recommended ? " pick" : ""}" style="page:offer-${row.rank}">
<div class="running-head"><span class="brand">Agent OS</span><span class="edition">${e(copy.catalog)}</span></div>
<div class="bar"><span class="n">${String(row.rank).padStart(2, "0")}</span><span class="site">${e(offer.site)}</span>${row.recommended ? `<span class="tag">${e(copy.recommended)}</span>` : ""}</div>
<div class="photo">${photo(offer, images, copy.noPhoto)}</div>
<div class="name">${e(offer.name)}</div>
<div class="where">${where.map(e).join(" · ")}</div>
<div class="sum"><div><div class="k">${e(copy.afterPoints)}</div><div class="v">${e(effective.jpy)}</div></div>${effective.cny ? `<div class="c">${e(effective.cny)}</div>` : ""}</div>
<div class="breakdown-heading">${e(copy.breakdown)}</div>
<table>${lines.join("")}</table>
<div class="timing">${e(copy.pointsTiming)}</div>
${offer.details.length > 0 ? `<ul class="facts">${offer.details.map((detail) => `<li>${e(detail)}</li>`).join("")}</ul>` : ""}
${offer.note ? `<div class="caution">${e(offer.note)}</div>` : ""}
<div class="page-footer"><span>${e(copy.checked)} ${e(formatCheckedAt(visual.checkedAt))}</span><span>${e(copy.offerOf(row.rank, rows.length))}</span></div>
</section>`;
    })
    .join("\n");

  return `<!doctype html>
<html lang="${e(language)}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<meta name="viewport" content="width=${CATALOG_PAGE.width}">
<title>${e(visual.title)}</title>
<style>${STYLE}</style>
${summaryPageStyle(CATALOG_PAGE.height)}
<style id="offer-pages"></style>
</head>
<body>
<div id="summary" class="sheet">
<div class="masthead"><span class="brand">Agent OS</span><span class="edition">${e(copy.catalog)}</span></div>
<h1>${e(visual.title)}</h1>
${visual.description ? `<div class="sub">${e(visual.description)}</div>` : ""}
<div class="meta">${e(copy.checked)} ${e(formatCheckedAt(visual.checkedAt))}</div>
${reference}
<div class="section-heading"><h2>${e(copy.comparison)}</h2><span>${e(copy.sorting)}</span></div>
<div class="rows">
${summaryRows}
</div>
<div class="notes">${notes.join("")}</div>
${input.footer ? `<div class="cta">${e(input.footer)}</div>` : ""}
</div>
${offerPages}
</body>
</html>`;
}
