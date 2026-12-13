// Wire contract mirrored in src/lib/chat/visual-artifact.ts. A parity test
// keeps both independently built applications on the same format.
export const VISUAL_MAX_BYTES = 256 * 1024;
export const PRESENT_VISUAL_TOOL_ID = "present_visual";

export type MapPlace = {
  name: string;
  latitude: number;
  longitude: number;
  description?: string;
  sourceUrl?: string;
};

export type MapVisual = {
  version: 1;
  title: string;
  description?: string;
  connectPlaces: boolean;
  places: MapPlace[];
};

/** One line of the points an offer earns. Points are valued at ¥1 each. */
export type ProductPoints = {
  label: string;
  amount: number;
  /** 期間限定: expires soon and usually can't pay for everything. */
  limited?: boolean;
  /** Only with an entry, card, membership or day the buyer hasn't confirmed. */
  conditional?: boolean;
};

export type ProductOffer = {
  name: string;
  /** The marketplace, as the buyer knows it: 楽天市場, Yahoo!ショッピング, メルカリ… */
  site: string;
  shop?: string;
  url: string;
  imageUrl?: string;
  /** 新品, 未使用, 中古・目立った傷なし… */
  condition?: string;
  /** Listed price in yen, tax included. */
  price: number;
  /** Shipping in yen; omitted when the listing doesn't say. */
  shipping?: number;
  /** Coupon or discount in yen, taken off at checkout. */
  discount?: number;
  discountLabel?: string;
  points: ProductPoints[];
  /** Short facts: sizes in stock, an auction's end time, the colour. */
  details: string[];
  note?: string;
};

/** A dated reference quote, never a promised card or payment-provider settlement rate. */
export type ProductCnyExchangeRate = {
  /** CNY for one JPY, not JPY for one CNY. */
  cnyPerJpy: number;
  /** The source's publication date/time, not the time the card was generated. */
  asOf: string;
  source: string;
  sourceUrl: string;
};

export type ProductsVisual = {
  version: 1;
  title: string;
  description?: string;
  /** When the prices were read, ISO 8601. Prices change; the card says when. */
  checkedAt: string;
  /** Omitted when no verified reference rate is available; old cards remain readable. */
  cnyExchangeRate?: ProductCnyExchangeRate;
  /** What the points assume about the buyer: memberships, card, campaign entries. */
  assumptions: string[];
  offers: ProductOffer[];
  /** Index of the offer the agent recommends, when it isn't simply the cheapest. */
  pick?: number;
  /** Legacy shopping instructions. Accepted for saved-file compatibility, no longer displayed. */
  buyingSteps?: { title: string; detail: string; url?: string }[];
};

export type ProductOfferTotals = {
  /** Price + shipping − discount: what leaves the buyer's account. */
  pay: number;
  /** Points the buyer gets under the stated assumptions. */
  points: number;
  /** Extra points that need something the buyer hasn't confirmed. */
  conditionalPoints: number;
  /** pay − points: the price after points, the number offers are ranked by. */
  effective: number;
  shippingKnown: boolean;
};

export type VisualReference = {
  shown: true;
  kind: "html" | "map" | "products";
  path: string;
  agentSlug: string;
  title: string;
  sha256: string;
};

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected an object.");
  return value as Record<string, unknown>;
}

function text(value: unknown, max: number): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new Error(`Expected text of 1–${max} characters.`);
  return value.trim();
}

export function safeMapSourceUrl(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  const url = new URL(text(value, 2048));
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("Map sources must be HTTPS links without credentials.");
  return url.href;
}

/** No arbitrary HTML, scripts, tile servers, or host callbacks in map data. */
export function parseMapVisual(value: unknown): MapVisual {
  const map = record(value);
  if (map.version !== 1) throw new Error("Map version must be 1.");
  if (!Array.isArray(map.places) || map.places.length < 1 || map.places.length > 30) throw new Error("A map needs 1–30 places.");
  if (map.connectPlaces !== undefined && typeof map.connectPlaces !== "boolean") throw new Error("connectPlaces must be a boolean.");
  return {
    version: 1,
    title: text(map.title, 160),
    description: map.description === undefined ? undefined : text(map.description, 1000),
    connectPlaces: map.connectPlaces === true,
    places: map.places.map((value) => {
      const place = record(value);
      if (typeof place.latitude !== "number" || !Number.isFinite(place.latitude) || Math.abs(place.latitude) > 85.05112878) throw new Error("Latitude must be between -85.05112878 and 85.05112878.");
      if (typeof place.longitude !== "number" || !Number.isFinite(place.longitude) || Math.abs(place.longitude) > 180) throw new Error("Longitude must be between -180 and 180.");
      return {
        name: text(place.name, 120),
        latitude: place.latitude,
        longitude: place.longitude,
        description: place.description === undefined ? undefined : text(place.description, 1000),
        sourceUrl: safeMapSourceUrl(place.sourceUrl),
      };
    }),
  };
}

const YEN_MAX = 100_000_000;

function yen(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > YEN_MAX) throw new Error(`${label} must be a whole number of yen from 0 to ${YEN_MAX}.`);
  return value;
}

function optionalText(value: unknown, max: number): string | undefined {
  return value === undefined || value === null || value === "" ? undefined : text(value, max);
}

function flag(value: unknown, label: string): true | undefined {
  if (value === undefined || value === false) return undefined;
  if (value !== true) throw new Error(`${label} must be a boolean.`);
  return true;
}

function textList(value: unknown, maxItems: number, max: number, label: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > maxItems) throw new Error(`${label} must be a list of at most ${maxItems} items.`);
  return value.map((item) => text(item, max));
}

export function safeProductUrl(value: unknown, label: string): string {
  const url = new URL(text(value, 2048));
  if (url.protocol !== "https:" || url.username || url.password) throw new Error(`${label} must be an HTTPS link without credentials.`);
  return url.href;
}

export function parseProductCnyExchangeRate(value: unknown): ProductCnyExchangeRate {
  const quote = record(value);
  // Bound the quote so converting even the largest allowed totals stays finite.
  if (typeof quote.cnyPerJpy !== "number" || !Number.isFinite(quote.cnyPerJpy) || quote.cnyPerJpy <= 0 || quote.cnyPerJpy > 100) throw new Error("cnyPerJpy must be a positive reference rate no greater than 100.");
  const asOf = text(quote.asOf, 40);
  if (!/^\d{4}-\d{2}-\d{2}(?:T.+(?:Z|[+-]\d{2}:\d{2}))?$/.test(asOf) || !Number.isFinite(Date.parse(asOf))) throw new Error("Exchange rate asOf must be an ISO date or timestamp with a timezone.");
  return {
    cnyPerJpy: quote.cnyPerJpy,
    asOf,
    source: text(quote.source, 120),
    sourceUrl: safeProductUrl(quote.sourceUrl, "Exchange rate source"),
  };
}

/** Convert the final JPY amount, not a sum of individually rounded CNY lines. */
export function formatProductCny(amountJpy: number, quote: ProductCnyExchangeRate): string {
  return `CNY ¥${(amountJpy * quote.cnyPerJpy).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/**
 * Offers the app draws itself: no HTML, scripts or styles in product data. The
 * app computes every total from these numbers, so a card can never show an
 * "after points" price that its own lines don't add up to.
 */
export function parseProductsVisual(value: unknown): ProductsVisual {
  const visual = record(value);
  if (visual.version !== 1) throw new Error("Products version must be 1.");
  if (!Array.isArray(visual.offers) || visual.offers.length < 1 || visual.offers.length > 12) throw new Error("A product comparison needs 1–12 offers.");
  const checkedAt = text(visual.checkedAt, 40);
  if (!Number.isFinite(Date.parse(checkedAt))) throw new Error("checkedAt must be an ISO 8601 date and time.");
  const offers = visual.offers.map((value, index): ProductOffer => {
    const offer = record(value);
    const where = `Offer ${index + 1}`;
    const price = yen(offer.price, `${where} price`);
    const shipping = offer.shipping === undefined || offer.shipping === null ? undefined : yen(offer.shipping, `${where} shipping`);
    const discount = offer.discount === undefined || offer.discount === null || offer.discount === 0 ? undefined : yen(offer.discount, `${where} discount`);
    if (discount !== undefined && discount > price + (shipping ?? 0)) throw new Error(`${where} discount is larger than what it discounts.`);
    if (offer.points !== undefined && (!Array.isArray(offer.points) || offer.points.length > 12)) throw new Error(`${where} points must be a list of at most 12 lines.`);
    return {
      name: text(offer.name, 160),
      site: text(offer.site, 40),
      shop: optionalText(offer.shop, 80),
      url: safeProductUrl(offer.url, `${where} url`),
      imageUrl: offer.imageUrl === undefined || offer.imageUrl === null || offer.imageUrl === "" ? undefined : safeProductUrl(offer.imageUrl, `${where} imageUrl`),
      condition: optionalText(offer.condition, 40),
      price,
      shipping,
      discount,
      discountLabel: discount === undefined ? undefined : optionalText(offer.discountLabel, 80),
      points: ((offer.points as unknown[] | undefined) ?? []).map((value) => {
        const line = record(value);
        return {
          label: text(line.label, 80),
          amount: yen(line.amount, `${where} points`),
          limited: flag(line.limited, "limited"),
          conditional: flag(line.conditional, "conditional"),
        };
      }),
      details: textList(offer.details, 6, 120, `${where} details`),
      note: optionalText(offer.note, 400),
    };
  });
  if (visual.pick !== undefined && (typeof visual.pick !== "number" || !Number.isInteger(visual.pick) || visual.pick < 0 || visual.pick >= offers.length)) throw new Error("pick must be the index of one of the offers.");
  if (visual.buyingSteps !== undefined && (!Array.isArray(visual.buyingSteps) || visual.buyingSteps.length > 4)) throw new Error("buyingSteps must be a list of at most 4 steps.");
  const buyingSteps = (visual.buyingSteps as unknown[] | undefined)?.map((value) => {
    const step = record(value);
    return {
      title: text(step.title, 100),
      detail: text(step.detail, 300),
      url: step.url === undefined ? undefined : safeProductUrl(step.url, "Buying step url"),
    };
  });
  return {
    version: 1,
    title: text(visual.title, 160),
    description: optionalText(visual.description, 1000),
    checkedAt,
    cnyExchangeRate: visual.cnyExchangeRate === undefined ? undefined : parseProductCnyExchangeRate(visual.cnyExchangeRate),
    assumptions: textList(visual.assumptions, 8, 120, "assumptions"),
    offers,
    pick: visual.pick as number | undefined,
    buyingSteps,
  };
}

export function productOfferTotals(offer: ProductOffer): ProductOfferTotals {
  const pay = Math.max(0, offer.price + (offer.shipping ?? 0) - (offer.discount ?? 0));
  let points = 0;
  let conditionalPoints = 0;
  for (const line of offer.points) {
    if (line.conditional) conditionalPoints += line.amount;
    else points += line.amount;
  }
  return { pay, points, conditionalPoints, effective: pay - points, shippingKnown: offer.shipping !== undefined };
}

/** Offer indexes from the lowest price after points; ties keep the agent's order. */
export function rankProductOffers(visual: ProductsVisual): number[] {
  const effective = visual.offers.map((offer) => productOfferTotals(offer).effective);
  return visual.offers.map((_, index) => index).sort((a, b) => (effective[a] ?? 0) - (effective[b] ?? 0) || a - b);
}

export function visualFileKind(path: string): "map" | "products" | "html" | null {
  if (/\.map\.json$/i.test(path)) return "map";
  if (/\.products\.json$/i.test(path)) return "products";
  return /\.html?$/i.test(path) ? "html" : null;
}

/** Render only an acknowledged tool result, never a partially generated call. */
export function parseVisualReference(result: unknown): VisualReference | null {
  try {
    const value = record(typeof result === "string" ? JSON.parse(result) : result);
    if (value.shown !== true || (value.kind !== "html" && value.kind !== "map" && value.kind !== "products")) return null;
    const path = text(value.path, 1024);
    if (path.startsWith("/") || path.includes("\\") || path.split("/").some((part) => part === ".." || part === "." || !part) || visualFileKind(path) !== value.kind) return null;
    const agentSlug = text(value.agentSlug, 128);
    if (!/^[a-zA-Z0-9_-]+$/.test(agentSlug) || typeof value.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(value.sha256)) return null;
    return { shown: true, kind: value.kind, path, agentSlug, title: text(value.title, 160), sha256: value.sha256 };
  } catch { return null; }
}
