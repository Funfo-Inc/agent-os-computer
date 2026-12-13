import { createTool } from "@mastra/core/tools";
import { createHash } from "node:crypto";
import { open } from "node:fs/promises";
import { basename, join } from "node:path";
import { z } from "zod";
import { readRunSurface } from "../agent-request-context.js";
import { loadEnv } from "../config.js";
import { parseMapVisual, parseProductsVisual, PRESENT_VISUAL_TOOL_ID, formatProductCny, productOfferTotals, rankProductOffers, VISUAL_MAX_BYTES, visualFileKind, type ProductsVisual } from "../visual-artifact.js";
import { resolveContainedWorkspacePath } from "./common.js";

export const PRESENT_VISUAL_SYSTEM_PROMPT = `For a useful interactive answer in this web chat, write ONE saved file in the current thread workspace, then call \`present_visual\` with its agent-root-relative path and a short title. HTML visuals use the \`html-design\` skill and inline CSS/JS only (no network or host actions). The chat shows an HTML visual in the reply with no card, title bar or scrollbar, so the file is only the visual itself: a pie chart is just the pie and its legend, with no page title, header, stat tiles, sample-data badge, takeaway, "hover to…" hint, padding, background or closing summary, compact at its natural height. Your reply says what it shows, and notes the source or that the numbers are a sample. For maps, write a \`.map.json\` file with {"version":1,"title":"…","description":"…","connectPlaces":false,"places":[{"name":"…","latitude":35.0,"longitude":135.0,"description":"…","sourceUrl":"https://…"}]}. Use 1–30 places with verified coordinates, short localized descriptions and optional HTTPS source links; omit optional fields when unknown. connectPlaces=true shows an ordered itinerary, with illustrative straight lines, NOT driving directions or verified travel times. The app supplies the map, numbered pins, place selection, zoom and playback in its own design. Do not generate map libraries or tile URLs. Never invent locations, availability or live data. To compare products a person could buy (prices, points, shipping), write a \`.products.json\` file instead of HTML: {"version":1,"title":"…","checkedAt":"2026-11-08T14:20:00+09:00","assumptions":["…"],"offers":[{"name":"…","site":"楽天市場","shop":"…","url":"https://…","imageUrl":"https://…","condition":"新品","price":12320,"shipping":0,"discount":500,"discountLabel":"…","points":[{"label":"…","amount":123,"limited":false,"conditional":false}],"details":["…"],"note":"…"}],"pick":0}. Yen amounts are whole numbers, tax included; omit shipping when the listing doesn't say. \`points\` lists what the buyer earns under the stated assumptions; mark a line \`conditional\` when it needs an entry, card or membership they haven't confirmed, \`limited\` for 期間限定. For JPY/CNY display, add optional \`cnyExchangeRate\` with {"cnyPerJpy":0.05,"asOf":"2026-11-06","source":"…","sourceUrl":"https://…"} only after verifying a current published rate; this number is an example, never a default. It is CNY per one JPY. The app converts totals itself and labels CNY estimates with the rate source/date; omit the field if verification fails. Never treat the reference conversion as a settlement quote. The app shows real product photos and an in-chat purchase request action, computes and ranks the price after points itself, and returns that ranking to you: use its numbers in your reply. Use 1–12 offers with real listing URLs and the listing's own image URL, and \`pick\` only when your recommendation isn't the cheapest. Use a new filename for each visual and keep presented files unchanged. The card references this file; do not paste its code or make a second copy. On other surfaces, use normal file links and a text explanation.`;

export const presentVisualTool = createTool({
  id: PRESENT_VISUAL_TOOL_ID,
  description: "Show a saved HTML visual, .map.json map or .products.json product comparison inline in the current web chat. Write the file first, using the html-design skill; an HTML visual appears with no card or title, so draw only the chart, table or control itself. The original remains available in Files. Pass its agent-root-relative path, not its contents. HTML and map controls stay local. A product selection sends a new user request to prepare checkout, not authorization to pay.",
  inputSchema: z.object({
    path: z.string().min(1).max(1024).describe("Agent-root-relative saved file path, e.g. users/<person>/workspace/<thread>/outputs/kyoto.map.json."),
    title: z.string().trim().min(1).max(160).optional(),
  }),
  outputSchema: z.discriminatedUnion("shown", [
    z.object({
      shown: z.literal(true), kind: z.enum(["html", "map", "products"]),
      path: z.string(), agentSlug: z.string(), title: z.string(),
      sha256: z.string().regex(/^[a-f0-9]{64}$/), note: z.string(),
    }),
    z.object({ shown: z.literal(false), note: z.string() }),
  ]),
  execute: async ({ path, title }, context) => {
    if (readRunSurface(context?.requestContext) !== "web") return { shown: false as const, note: "Inline visuals are available in web chat only. In a chat channel, link the page with `html_link`; elsewhere, explain the result in text and link the saved file." };
    const agentSlug = context?.agent?.agentId;
    if (!agentSlug) throw new Error("Could not resolve the agent file area.");
    const kind = visualFileKind(path);
    if (!kind) throw new Error("Use a .html, .map.json or .products.json file.");
    if (path.startsWith("/") || path.includes("\\") || path.split("/").some((part) => !part || part === ".." || part === ".")) throw new Error("Use a normalized agent-root-relative file path.");
    const abs = resolveContainedWorkspacePath(join(loadEnv().root, "agents", agentSlug), path);
    const file = await open(abs, "r");
    try {
      const info = await file.stat();
      if (!info.isFile() || info.size > VISUAL_MAX_BYTES) throw new Error("A visual must be a file of at most 256 KB.");
      // Bounded even if another process grows the file after stat.
      const buffer = Buffer.alloc(VISUAL_MAX_BYTES + 1);
      let length = 0;
      while (length < buffer.length) {
        const { bytesRead } = await file.read(buffer, length, buffer.length - length, null);
        if (!bytesRead) break;
        length += bytesRead;
      }
      if (length > VISUAL_MAX_BYTES) throw new Error("A visual must be at most 256 KB.");
      const bytes = buffer.subarray(0, length);
      const content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      const map = kind === "map" ? parseMapVisual(JSON.parse(content)) : null;
      const products = kind === "products" ? parseProductsVisual(JSON.parse(content)) : null;
      if (kind === "html" && !/<[a-z][^>]*>/i.test(content)) throw new Error("The file must contain HTML markup.");
      return {
        shown: true as const, kind, path, agentSlug,
        title: title ?? map?.title ?? products?.title ?? basename(path).slice(0, 160),
        sha256: createHash("sha256").update(bytes).digest("hex"),
        note: products ? productsNote(products) : "The saved visual appears in the conversation. Briefly explain its takeaway; do not duplicate its code or file.",
      };
    } finally { await file.close(); }
  },
});

const yen = (value: number) => `¥${value.toLocaleString("en-US")}`;

/**
 * The ranking exactly as the card draws it, so the reply quotes the same
 * numbers the person sees instead of the model's own arithmetic.
 */
export function productsNote(visual: ProductsVisual): string {
  const lines = rankProductOffers(visual).flatMap((index, place) => {
    const offer = visual.offers[index];
    if (!offer) return [];
    const totals = productOfferTotals(offer);
    const money = (amount: number) => `${yen(amount)}${visual.cnyExchangeRate ? ` (approx. ${formatProductCny(amount, visual.cnyExchangeRate)})` : ""}`;
    const parts = [`pay ${money(totals.pay)}${totals.shippingKnown ? "" : " + shipping (unknown)"}`, `points ${totals.points}`];
    if (totals.conditionalPoints) parts.push(`+${totals.conditionalPoints} more only if the conditions are met`);
    return `${place + 1}. offers[${index}] ${offer.site} · ${offer.name}: ${money(totals.effective)} after points (${parts.join(", ")})`;
  });
  const rateNote = visual.cnyExchangeRate ? `CNY figures are estimates using 1 JPY = ${visual.cnyExchangeRate.cnyPerJpy} CNY, source ${visual.cnyExchangeRate.source} (${visual.cnyExchangeRate.sourceUrl}), as of ${visual.cnyExchangeRate.asOf}. Actual settlement rates and fees may differ. Unknown shipping is extra in both currencies.` : "No verified CNY reference rate is available; do not invent a conversion.";
  return `${rateNote}\nThe editorial shortlist appears with the recommendation featured first and alternatives ordered by price after points. Its Buy this for me action requests checkout preparation in chat; do not ask the buyer to open a merchant link. The computed price ranking is:\n${lines.join("\n")}\nIn your reply, lead with the recommendation and why, quote these totals rather than recomputing them, and explain any condition on the quoted offer. Payment or bidding still needs confirmation of the exact final order. Don't repeat the whole table.`;
}
