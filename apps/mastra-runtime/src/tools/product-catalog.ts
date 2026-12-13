import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { readRunSurface } from "../agent-request-context.js";
import {
  buildCatalogHtml,
  CATALOG_LANGUAGES,
  catalogFilename,
  catalogRanking,
  type CatalogInput,
} from "../product-catalog.js";
import { loadCatalogImages, type CatalogImageLoader } from "../product-catalog-images.js";
import { renderCatalog, type CatalogRenderer } from "../product-catalog-render.js";
import { channelTurnKey } from "../reply-buttons.js";
import { parseProductsVisual } from "../visual-artifact.js";

// A product comparison sent INTO a chat channel: an inline summary picture
// by default, or a PDF catalog with one page per offer when requested.
//
// Why a tool of its own: a channel reply is text plus `file` parts, and nothing
// an agent draws (a screenshot, a web chat card) reaches it. The agent passes
// the same data the web chat's comparison card takes (visual-artifact.ts) and
// this renders it from a fixed template (product-catalog.ts), so the model
// never writes HTML that leaves the agent computer.
//
// It is not a way to send a file. It posts only what it rendered from the data
// of this one call, into the chat the turn is answering, in every chat app.
// Sending a workspace file is `chat_send_file`, and only where the owner chose
// it (WeChat, chat-files.ts); elsewhere files keep the members-only links
// (docs/channels/file-links.md). And it takes data, not a saved file, so it
// also works on a visitor's turn, where an agent has no files at all.

export const PRODUCT_CATALOG_TOOL_ID = "product_catalog";

export const PRODUCT_CATALOG_SYSTEM_PROMPT = [
  "Product comparisons in a chat channel:",
  "1. When you compare products a person could buy and you are answering in a chat channel (WeChat, LINE, Lark, Slack and the like), call `product_catalog` once, when your research is finished, with every offer you verified. By default it sends a summary picture with product photos, prices and points, and returns the ranking. Choose `format: pdf` only when the person explicitly asks for a PDF; don't ask them to choose a format on every comparison. A later request for a PDF can reuse the verified comparison and its original check time.",
  "2. Then write a short reply: your recommendation and why, in a few sentences. Quote the numbers the tool returned and refer to offers by the catalog's numbers. Don't repeat the list the picture already shows.",
  "3. If it returns `sent: false`, give the full comparison as text instead. In web chat, use `present_visual` with a `.products.json` file.",
  "4. Pass only what you read on the shops' own pages: real listing addresses, the listing's own photo address, whole yen. Never invent an offer, a photo or an exchange rate.",
  "5. Write every display description in the buyer's language before calling the tool, including product variants, condition, point labels, coupon labels, details, assumptions and cautions. The tool localizes its headings; it does not translate the data you pass. Preserve brand and seller identities, model numbers, URLs, amounts, rates and eligibility conditions. For Chinese, use labels such as 'PayPay 基础积分 1%', '店铺积分 5%' and 'LYP Premium 会员加赠 +2%'; do not copy Japanese descriptions into a Chinese catalog.",
].join("\n");

/** Core's request-context key for the turn's render context (chatThread, …). */
const RENDER_CONTEXT_KEY = "__mastra_chat_channel_render";

/** A model that retries must not flood the chat with catalogs. */
export const MAX_CATALOGS_PER_TURN = 2;
const TURN_TTL_MS = 6 * 60 * 60 * 1000;
const sentPerTurn = new Map<string, { count: number; at: number }>();

function takeTurnSlot(key: string | null): boolean {
  if (!key) return true;
  const now = Date.now();
  if (sentPerTurn.size > 256) {
    for (const [turn, entry] of sentPerTurn) if (now - entry.at > TURN_TTL_MS) sentPerTurn.delete(turn);
  }
  const entry = sentPerTurn.get(key) ?? { count: 0, at: now };
  if (entry.count >= MAX_CATALOGS_PER_TURN) return false;
  sentPerTurn.set(key, { count: entry.count + 1, at: now });
  return true;
}

/** Test hook. */
export function __resetProductCatalogTurns(): void {
  sentPerTurn.clear();
}

// Loose on purpose: types only. `parseProductsVisual` is the one validator
// (the web card's), so both surfaces refuse the same data with the same words.
// Optional fields accept null: several models send null for a field they omit.
const pointsSchema = z.object({
  label: z.string().describe("What earns the points, translated into `language`; preserve the program identity, rate and conditions. For Chinese, e.g. PayPay 基础积分 1% or 店铺积分 5%."),
  amount: z.number().describe("Points, valued at 1 yen each."),
  limited: z.boolean().nullish().describe("True for 期間限定 points."),
  conditional: z.boolean().nullish().describe("True when it needs an entry, card or membership the buyer hasn't confirmed. Not counted in the price after points."),
});

const offerSchema = z.object({
  name: z.string().describe("The listing's product name, with descriptive terms (colour, variant, SIM lock status) translated into `language`. Preserve brand, model number and specifications."),
  site: z.string().describe("The marketplace or store as the buyer knows it, e.g. 楽天市場."),
  shop: z.string().nullish().describe("The shop inside the marketplace."),
  url: z.string().describe("The listing's own https address."),
  imageUrl: z.string().nullish().describe("The listing's own product photo, an https address. Omit when you have none."),
  condition: z.string().nullish().describe("Condition in `language`, e.g. 全新 or 二手 for Chinese."),
  price: z.number().describe("Listed price in whole yen, tax included."),
  shipping: z.number().nullish().describe("Shipping in whole yen; omit when the listing doesn't say."),
  discount: z.number().nullish().describe("Coupon or discount in whole yen, taken off at checkout."),
  discountLabel: z.string().nullish().describe("Coupon or discount description in `language`; preserve its conditions."),
  points: z.array(pointsSchema).nullish(),
  details: z.array(z.string()).nullish().describe("Up to 6 short facts in `language`: colour, storage, warranty. Translate prose, preserve specifications."),
  note: z.string().nullish().describe("A caution in `language`, e.g. not an authorised seller. Preserve the source's meaning and uncertainty."),
});

const inputSchema = z.object({
  format: z.enum(["image", "pdf"]).default("image").describe("Image by default in every chat channel. Choose pdf only when the buyer explicitly asks for PDF."),
  title: z.string().describe("The catalog's title, in the buyer's language."),
  description: z.string().nullish().describe("One line under the title: the exact model and variant compared."),
  language: z.enum(CATALOG_LANGUAGES).describe("The buyer's language. Sets the catalog's headings; you must also supply all display descriptions in this language."),
  checkedAt: z.string().describe("When the prices were read, ISO 8601 with a timezone, e.g. 2026-11-08T14:20:00+09:00."),
  offers: z.array(offerSchema).min(1).max(12).describe("Every offer you verified, in any order: the catalog ranks them by price after points."),
  pick: z.number().nullish().describe("Index in `offers` of your recommendation, only when it isn't the cheapest after points."),
  reference: z
    .object({ label: z.string(), price: z.number() })
    .nullish()
    .describe("The price the offers are measured against, e.g. the maker's official price, in whole yen."),
  assumptions: z.array(z.string()).nullish().describe("What the points assume about the buyer: memberships, card, campaign entries."),
  cnyExchangeRate: z
    .object({ cnyPerJpy: z.number(), asOf: z.string(), source: z.string(), sourceUrl: z.string() })
    .nullish()
    .describe("A published reference rate you verified, CNY for one JPY. With it the catalog also shows yuan. Omit if you couldn't verify one."),
  notListed: z.array(z.string()).max(8).nullish().describe("Shops you checked that don't sell it or wouldn't open."),
  footer: z.string().max(120).nullish().describe("One closing line, e.g. how to order."),
});

type ToolInput = z.infer<typeof inputSchema>;

const outputSchema = z.object({
  sent: z.boolean(),
  delivered: z.array(z.enum(["picture", "pdf"])),
  note: z.string(),
});

type RenderContext = { platform?: string; chatThread?: { post?: (message: unknown) => Promise<unknown> } };

const dropNull = <T,>(value: T | null | undefined): T | undefined => (value === null ? undefined : value);

function shortText(value: string | null | undefined, max: number, label: string): string | undefined {
  const text = value?.trim();
  if (!text) return undefined;
  if (text.length > max) throw new Error(`${label} must be at most ${max} characters.`);
  return text;
}

/** The call's data as the catalog draws it, validated by the web card's own parser. */
export function catalogInputFrom(input: ToolInput): CatalogInput {
  const visual = parseProductsVisual({
    version: 1,
    title: input.title,
    description: dropNull(input.description),
    checkedAt: input.checkedAt,
    cnyExchangeRate: dropNull(input.cnyExchangeRate),
    assumptions: dropNull(input.assumptions),
    pick: dropNull(input.pick),
    offers: input.offers.map((offer) => ({
      ...offer,
      shop: dropNull(offer.shop),
      condition: dropNull(offer.condition),
      discountLabel: dropNull(offer.discountLabel),
      note: dropNull(offer.note),
      details: dropNull(offer.details),
      points: dropNull(offer.points)?.map((line) => ({ ...line, limited: dropNull(line.limited), conditional: dropNull(line.conditional) })),
    })),
  });
  const reference = dropNull(input.reference);
  if (reference && (!Number.isInteger(reference.price) || reference.price < 0 || reference.price > 100_000_000)) {
    throw new Error("reference.price must be a whole number of yen.");
  }
  return {
    visual,
    language: input.language,
    reference: reference ? { label: shortText(reference.label, 60, "reference.label") ?? "", price: reference.price } : undefined,
    notListed: (dropNull(input.notListed) ?? []).flatMap((shop) => shortText(shop, 60, "A notListed shop") ?? []),
    footer: shortText(input.footer, 120, "footer"),
  };
}

function rankingNote(input: CatalogInput): string {
  return `The catalog numbers the offers by price after points (1 = lowest); a buyer who answers with a number means that one. As shown in the catalog:\n${catalogRanking(input).join("\n")}`;
}

export function createProductCatalogTool(deps: { render?: CatalogRenderer; loadImages?: CatalogImageLoader } = {}) {
  const render = deps.render ?? renderCatalog;
  const loadImages = deps.loadImages ?? loadCatalogImages;
  return createTool({
    id: PRODUCT_CATALOG_TOOL_ID,
    description:
      "Send a product comparison into the chat channel you are answering in as a summary picture with product photos, prices and points. Image is the default in every channel; set format to pdf only when the buyer asks for PDF. Pass the offers as data; the agent computer draws the catalog and returns its ranking. Call it once, after your research, then reply briefly with your recommendation. Returns sent: false outside a chat channel.",
    inputSchema,
    outputSchema,
    execute: async (input, context) => {
      const requestContext = (context as { requestContext?: { get?: (key: string) => unknown } } | undefined)?.requestContext;
      const surface = readRunSurface(requestContext);
      if (surface === "web") {
        return {
          sent: false,
          delivered: [],
          note: "A catalog is for chat channels. In web chat, save the comparison as a `.products.json` file and show it with `present_visual`.",
        };
      }
      const chat = requestContext?.get?.(RENDER_CONTEXT_KEY) as RenderContext | undefined;
      const post = chat?.chatThread?.post?.bind(chat.chatThread);
      if (surface !== "channel" || typeof post !== "function") {
        return {
          sent: false,
          delivered: [],
          note: "This run isn't answering anyone in a chat channel, so there is no chat to send a catalog into. Give the comparison as text.",
        };
      }

      // Throws with the parser's own message: the model fixes the data and calls again.
      const catalog = catalogInputFrom(input);
      const ranking = rankingNote(catalog);

      if (!takeTurnSlot(channelTurnKey(requestContext))) {
        return {
          sent: false,
          delivered: [],
          note: `This reply already has ${MAX_CATALOGS_PER_TURN} catalogs; no more are sent for one message. Answer in text.\n${ranking}`,
        };
      }

      const format = input.format ?? "image";
      let rendered: Awaited<ReturnType<CatalogRenderer>>;
      try {
        const images = await loadImages(catalog.visual.offers.flatMap((offer) => (offer.imageUrl ? [offer.imageUrl] : [])));
        // Sharp on a phone for a short list; lighter when the picture gets long.
        rendered = await render(buildCatalogHtml(catalog, images), { deviceScaleFactor: catalog.visual.offers.length > 6 ? 2 : 3, format });
        if (format === "pdf" ? !rendered.pdf : !rendered.picture) throw new Error("the renderer did not return the requested format");
      } catch (err) {
        console.warn(`[product-catalog] render_failed reason=${err instanceof Error ? err.message : String(err)}`);
        return {
          sent: false,
          delivered: [],
          note: `The catalog could not be drawn, so nothing was sent. Give the full comparison as text.\n${ranking}`,
        };
      }

      const { title, checkedAt } = catalog.visual;
      const file = format === "pdf"
        ? { kind: "pdf" as const, data: rendered.pdf!, filename: catalogFilename(title, checkedAt, "pdf"), mimeType: "application/pdf" }
        : { kind: "picture" as const, data: rendered.picture!, filename: catalogFilename(title, checkedAt, "png"), mimeType: "image/png" };
      const delivered: ("picture" | "pdf")[] = [];
      try {
        await post({ markdown: " ", files: [{ data: file.data, filename: file.filename, mimeType: file.mimeType }] });
        delivered.push(file.kind);
      } catch (err) {
        console.warn(
          `[product-catalog] post_failed platform=${chat?.platform ?? "?"} file=${file.kind} reason=${err instanceof Error ? err.message : String(err)}`,
        );
      }

      if (delivered.length === 0) {
        return { sent: false, delivered, note: `This chat did not accept the file. Give the full comparison as text.\n${ranking}` };
      }
      const what = format === "pdf" ? "the requested PDF catalog" : "the summary picture";
      return {
        sent: true,
        delivered,
        note: `The person now has ${what}. Reply briefly: your recommendation and why, quoting these numbers. Don't repeat the whole list, and don't describe or link the files.\n${ranking}`,
      };
    },
  });
}

export const productCatalogTool = createProductCatalogTool();
