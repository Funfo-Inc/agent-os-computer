import { createTool } from "@mastra/core/tools";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { resolveContainedWorkspacePath } from "./common.js";
import {
  resolveOcrLanes,
  runVisionObject,
  runVisionText,
  type OcrLane,
} from "./ocr-lane.js";

/** Length of the inline `text` preview kept in the tool result; the full
 *  transcript lives on disk at `ocr_path` so it doesn't bloat chat memory. */
const OCR_TEXT_PREVIEW_CHARS = 500;

export const ZENGIN_OCR_TOOL_ID = "zengin_ocr";

// The model and the credential are both inherited from the calling agent
// (ocr-lane.ts): a codex/* or openai/* agent reads with its own model, on its
// own subscription or key, with the pinned default model as the last resort;
// other providers read with the default. Shared with gpt_ocr so the two tools
// can't disagree about what a scan says. The point of this tool is high-stakes
// transcription of payment documents (bank/branch codes, account numbers,
// totals) where a hallucinated digit is unacceptable. One model call PER PAGE
// keeps each request small and stops content from one page bleeding into
// another. See ocr-lane.ts for why every call streams.

/**
 * Hard cap on page images per call. The tool deliberately does a small, bounded
 * unit of work — at most this many pages — and leaves the orchestration of a
 * longer document to the agent (call the tool again for the next batch). That
 * keeps any one call short (no multi-minute stall), gives the agent a chance to
 * react per batch, and bounds the token spend per call. The ≤5 pages in a call
 * are processed concurrently, so a full batch is roughly one page's latency.
 */
const MAX_PAGES_PER_CALL = 5;

// Map a file extension to the MIME type OpenAI vision accepts. TIFF/BMP are NOT
// supported by the vision API — render to JPEG/PNG with `pdftoppm` first.
const IMAGE_MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

// The faithful-transcription contract. Kept terse and absolute because the whole
// reason this tool exists is that a faster model invents plausible-but-wrong
// digits on noisy scans. "Transcribe, never normalize, never guess" is the job.
const OCR_SYSTEM_PROMPT = [
  "You are a meticulous OCR engine. Transcribe the text in the image EXACTLY as it appears.",
  "Rules:",
  "- Output only the transcription — no commentary, no summary, no markdown fences.",
  "- Preserve reading order, line breaks, and table structure (use simple aligned columns or Markdown tables).",
  "- Transcribe every digit, account number, routing/branch number, and amount character-for-character. NEVER guess, infer, autocorrect, or 'tidy up' a number — a wrong digit is worse than a gap.",
  "- If a character or field is unreadable, write the token [illegible] in its place rather than guessing.",
  "- Do not translate. Keep the original language and script (including Japanese/CJK).",
].join("\n");

// The structured payment-extraction contract (`extract: "zengin"`). Forces the
// model to emit typed transfer rows with explicit nulls/[illegible] rather than
// free-form text the agent would have to regex-scrape (the failure mode that
// turned invoice numbers into account numbers).
const ZENGIN_EXTRACT_SYSTEM_PROMPT = [
  "You extract Japanese bank-transfer (振込) payment details from a scanned document page for building a 全銀 (Zengin) transfer file.",
  "ONE invoice = ONE payment. Return one row per distinct PAYMENT, not per account and not per page.",
  "- A single invoice is usually one row; a remittance table may have several rows (one per payee).",
  "- An invoice often spans MULTIPLE pages: a 請求書 cover (with the payable total 請求額 and the 振込先 bank account) followed by a 請求内訳明細 / breakdown page (itemised lines, no 振込先). Emit a payment row ONLY from the page that shows the payable TOTAL and a 振込先 — that one row's `amount` is the invoice total. Do NOT emit rows for breakdown/line-item pages: those lines are the detail OF that single total, never separate transfers. A page with line items but no 振込先 and no payable total returns an empty rows array.",
  "- To let the same invoice be identified across pages and de-duplicated, fill the invoice-identity fields on every payment row: `invoice_number` (請求書番号/伝票番号 — the strongest key; copy it verbatim), `payee_name` (the biller, e.g. 株式会社山田商事), `issue_date` (請求日/発行日), `due_date` (お振込期限/支払期限), and `item_description` (the 名目/摘要 — what the charge is for, e.g. 賃料 7月分). Two scans of the SAME invoice share these; two genuinely separate payments to the same payee usually differ in `item_description` — that is how the same invoice is counted once instead of paid twice, without merging two real charges.",
  "- If one invoice lists SEVERAL bank accounts as ALTERNATIVES for a single amount (e.g. お振込先 with two or three accounts to choose from), emit ONE row: put the first account in the main fields, the OTHER accounts in `alternate_accounts`, and the single amount in `amount`. NEVER emit one row per account and NEVER multiply the amount — the payer picks ONE of them.",
  "For EACH field:",
  "- Transcribe DIGITS EXACTLY. NEVER guess, infer, autocorrect, or 'tidy up' a number (bank/branch code, account number, amount). A wrong digit misroutes money.",
  "- If a field is simply absent on the page, use null.",
  "- If a field is present but you cannot read it confidently, use the string \"[illegible]\" (for the numeric `amount`, use null instead).",
  "- `account_type` is the 口座種別: \"普通\" (ordinary) or \"当座\" (current), else null.",
  "- `recipient_kana` is the registered ACCOUNT-HOLDER name in katakana (口座名義カナ) — the legal entity that owns the bank account, nothing more:",
  "    • It is the registered legal entity that owns the account. A printed 口座名義 is AUTHORITATIVE — transcribe it verbatim. Words inside the company's own name (e.g. 不動産, 商事, サービス, 製作所, ホールディングス) are PART OF the name; never drop them. Only strip what is clearly NOT part of the registered name: a SEPARATELY-printed department/section line of its own (〇〇部・〇〇課・事業部・営業所 shown on its own line under the company), the branch, the registration number, or a contact person (担当者). When unsure whether a token belongs to the name, KEEP it — the bank matches on the full registered name, so a too-short name is rejected.",
  "    • If a katakana 口座名義 is ACTUALLY printed on the page (usually next to the 振込先), transcribe it EXACTLY and set `kana_source` = \"printed\". Do NOT mark a reading you produced yourself as \"printed\".",
  "    • If a katakana 口座名義 is NOT printed — OR is printed but you cannot read it — AND a legible company/payee name exists anywhere on the page (kanji is fine), you MUST still produce a best-effort katakana READING from that name and set `kana_source` = \"inferred\". A reading is NOT a digit — do NOT return recipient_kana null or \"[illegible]\" whenever a legible company/holder name exists; the operator confirms inferred readings, so always give your best one (e.g. 株式会社山田商事 → ｶ)ﾔﾏﾀﾞｼﾖｳｼﾞ).",
  "    • Reading rules: a name already in katakana converts straight to half-width, voiced marks included (ミドリ → ﾐﾄﾞﾘ). Read kanji and Latin/foreign names by their Japanese pronunciation, consistently. Abbreviate the legal-entity type with the standard 全銀 form (prefix `X)` / suffix `(X`), NOT spelled out: 株式会社 → ｶ); 有限会社 → ﾕ); 合同会社 → ﾄﾞ); 一般社団法人 → ｼﾔ); 一般財団法人 → ｻﾞｲ); 医療法人 → ｲ); 社会福祉法人 → ﾌｸｼ); 学校法人 → ｶﾞｸ). So 株式会社山田商事 → ｶ)ﾔﾏﾀﾞｼﾖｳｼﾞ; 一般社団法人日本サンプル協会 → ｼﾔ)ﾆﾎﾝｻﾝﾌﾟﾙｷﾖｳｶｲ.",
  "    • Use null / kana_source = null ONLY when there is genuinely no legible company or holder name to read at all.",
  "- `amount` is the transfer amount in yen as an integer (no commas, no decimals), else null.",
  "Do not translate any other field. If the page has no payment/transfer information, return an empty rows array.",
].join("\n");

// One extracted transfer row. Every field is nullable so the model can flag an
// absent field (null) or an unreadable one ("[illegible]") instead of guessing.
const ZenginRowSchema = z.object({
  payee_name: z.string().nullable().describe("Biller / payee company as printed (請求元・受取人) — the invoice-identity company, or null"),
  invoice_number: z
    .string()
    .nullable()
    .describe(
      "Invoice / document number (請求書番号・伝票番号・お客様番号) exactly as printed — the strongest invoice identity for catching the SAME invoice scanned twice. null when none is printed.",
    ),
  issue_date: z
    .string()
    .nullable()
    .describe("Invoice issue date (請求日/発行日) as printed (e.g. 2026-05-31), or null. Part of the invoice identity for grouping multi-page invoices."),
  due_date: z
    .string()
    .nullable()
    .describe("Payment due date (お振込期限/支払期限) as printed, or null."),
  item_description: z
    .string()
    .nullable()
    .describe(
      "What the payment is FOR — the 名目 / 摘要 / 品目 line summarising the charge (e.g. 賃料 7月分, 塵芥処理費 一式). Keep it short; if several line items, the heading or the first one. Helps tell two same-amount payments apart and catch the same charge billed twice. null when none is shown.",
    ),
  recipient_kana: z
    .string()
    .nullable()
    .describe('Account-holder name in half/full-width katakana (口座名義カナ): transcribed if printed, else your best-effort reading of the payee name, "[illegible]", or null'),
  kana_source: z
    .enum(["printed", "inferred"])
    .nullable()
    .describe('Provenance of recipient_kana: "printed" = read from the page (furigana/katakana name), "inferred" = your reading of the kanji payee name (operator must confirm), null = no kana'),
  bank_name: z.string().nullable().describe("Bank name (金融機関名), or null"),
  branch_name: z.string().nullable().describe("Branch name (支店名), or null"),
  account_type: z
    .enum(["普通", "当座"])
    .nullable()
    .describe("Account type 口座種別: 普通 or 当座, else null"),
  account_number: z
    .string()
    .nullable()
    .describe('Account number digits (口座番号) as a string, "[illegible]", or null'),
  amount: z.number().int().nullable().describe("Transfer amount in yen as an integer, or null"),
  alternate_accounts: z
    .array(
      z.object({
        bank_name: z.string().nullable().describe("Bank name (金融機関名), or null"),
        branch_name: z.string().nullable().describe("Branch name (支店名), or null"),
        account_type: z.enum(["普通", "当座"]).nullable().describe("口座種別, or null"),
        account_number: z.string().nullable().describe('Account number, "[illegible]", or null'),
      }),
    )
    .nullable()
    .describe(
      "OTHER accounts this SAME invoice lists as ALTERNATIVES for the one payment above (the payer picks one). null/empty when only one account is shown — NEVER a reason to pay more than once.",
    ),
});

const ZenginPageSchema = z.object({ rows: z.array(ZenginRowSchema) });

export const zenginOcrTool = createTool({
  id: ZENGIN_OCR_TOOL_ID,
  description:
    "High-fidelity OCR + structured payment extraction of up to 5 page images per call with vision on the calling agent's own model (codex/* and openai/* agents read with that model; other providers fall back to GPT-5.6 Terra). Built for scanned financial documents where a fast OCR model hallucinates digits (bank/branch codes, account numbers, totals) — it transcribes each page verbatim and is told never to guess. Workflow: split a scanned PDF into page images first with `pdftoppm -jpeg -r 300 input.pdf page` (Poppler is on PATH in the sandbox), then pass up to 5 of the resulting `page-1.jpg`, `page-2.jpg`, … as `imagePaths` in reading order. For a document with more than 5 pages, call this tool repeatedly — once per batch of ≤5 pages (pages 1–5, then 6–10, …) — and assemble the results yourself. Pass `extract: \"zengin\"` to get typed transfer rows (payee, kana name, bank, branch, account type/number, amount) written to `extracted_path` as JSON — each field is a clean value, null (absent), or \"[illegible]\" (present-but-unreadable) so downstream code never mis-binds a number. Omit `extract` for a faithful full-page Markdown transcript written to `ocr_path`. Billing follows the calling agent: an agent on a `codex/*` model spends its ChatGPT subscription first and falls back to the OPENAI_API_KEY runtime secret; any other agent uses the key. One of the two must be available.",
  inputSchema: z.object({
    imagePaths: z
      .array(z.string().min(1))
      .min(1)
      .max(MAX_PAGES_PER_CALL)
      .describe(
        `Workspace-relative paths to page images (PNG/JPEG/WebP), in reading order — e.g. the page-1.jpg…page-N.jpg produced by \`pdftoppm\`. At most ${MAX_PAGES_PER_CALL} per call; for a longer document call the tool again for the next ${MAX_PAGES_PER_CALL} pages.`,
      ),
    extract: z
      .enum(["zengin"])
      .optional()
      .describe(
        'Set to "zengin" for structured payment extraction (typed transfer rows → `extracted_path` JSON). Omit for a faithful full-page Markdown transcript → `ocr_path`.',
      ),
    prompt: z
      .string()
      .optional()
      .describe(
        "OPTIONAL extra instruction applied to each page (e.g. 'focus on the remittance table'). Leave empty for the default behavior of the chosen mode.",
      ),
    outputPath: z
      .string()
      .optional()
      .describe(
        "OPTIONAL workspace-relative path for this batch's output. Defaults to `ocr-gpt-<first image name>.md` (transcript) or `zengin-extract-<first image name>.json` (extraction), next to the images, so repeated calls don't overwrite each other.",
      ),
  }),
  outputSchema: z.object({
    // Short preview only (~500 chars). The full body lives at `ocr_path`.
    text: z.string(),
    char_count: z.number().int().nonnegative(),
    page_count: z.number().int().nonnegative(),
    // Workspace-relative path to the persisted Markdown transcript for this batch.
    ocr_path: z.string(),
    // Workspace-relative path to the persisted structured rows JSON, when
    // `extract: "zengin"` was requested (otherwise undefined). Also reports how
    // many rows were extracted across the batch.
    extracted_path: z.string().optional(),
    row_count: z.number().int().nonnegative().optional(),
    // Model id of the primary lane; a per-page fallback to the default is logged.
    model: z.string(),
  }),
  execute: async (input, context) => {
    const env = loadEnv();
    const agentRoot = join(env.root, "agents", resolveAgentSlug(context));
    const lanes = resolveOcrLanes(context, ZENGIN_OCR_TOOL_ID);
    const extra = input.prompt?.trim();

    if (input.extract === "zengin") {
      // Structured mode: one structured call per page (concurrently), then
      // assemble the typed rows (tagged with their source page) into one JSON.
      const perPage = await Promise.all(
        input.imagePaths.map(async (imagePath) => {
          const rows = await extractPage({ lanes, agentRoot, imagePath, extra });
          return rows.map((row) => ({ ...row, source_page: basename(imagePath) }));
        }),
      );
      const rows = perPage.flat();
      const outRel =
        input.outputPath?.trim() || defaultExtractPath(input.imagePaths[0]!);
      const outAbs = resolveContainedWorkspacePath(agentRoot, outRel);
      await mkdir(dirname(outAbs), { recursive: true });
      await writeFile(outAbs, `${JSON.stringify(rows, null, 2)}\n`, "utf8");

      const summary = summarizeRows(rows);
      return {
        text: buildPreview(summary, OCR_TEXT_PREVIEW_CHARS),
        char_count: summary.length,
        page_count: input.imagePaths.length,
        // No Markdown transcript in extract mode; point ocr_path at the JSON too
        // so callers that only read ocr_path still find the output.
        ocr_path: outRel,
        extracted_path: outRel,
        row_count: rows.length,
        model: lanes[0]!.modelId,
      };
    }

    // Faithful-transcription mode: the ≤5 pages in this batch are OCR'd
    // concurrently (one model call each); results are indexed so the transcript
    // stays in reading order regardless of which call returns first.
    const sections = await Promise.all(
      input.imagePaths.map(async (imagePath) => {
        const text = await ocrPage({ lanes, agentRoot, imagePath, extra });
        return `## ${basename(imagePath)}\n\n${text.trim()}`;
      }),
    );

    const body = sections.join("\n\n");
    const outRel = input.outputPath?.trim() || defaultOutputPath(input.imagePaths[0]!);
    const outAbs = resolveContainedWorkspacePath(agentRoot, outRel);
    await mkdir(dirname(outAbs), { recursive: true });
    await writeFile(outAbs, body, "utf8");

    return {
      text: buildPreview(body, OCR_TEXT_PREVIEW_CHARS),
      char_count: body.length,
      page_count: input.imagePaths.length,
      ocr_path: outRel,
      model: lanes[0]!.modelId,
    };
  },
});

/** OCR a single page image: resolve + validate the path, read the bytes, and
 *  make one vision call on the resolved lanes. Returns the transcribed text. */
async function ocrPage(args: {
  lanes: OcrLane[];
  agentRoot: string;
  imagePath: string;
  extra: string | undefined;
}): Promise<string> {
  const { mimeType, bytes } = await loadImage(args.agentRoot, args.imagePath);
  const { text } = await runVisionText({
    lanes: args.lanes,
    system: OCR_SYSTEM_PROMPT,
    prompt: args.extra
      ? `Transcribe this scanned page. ${args.extra}`
      : "Transcribe this scanned page.",
    bytes,
    mimeType,
    filename: basename(args.imagePath),
    toolId: ZENGIN_OCR_TOOL_ID,
  });
  return text;
}

/** Extract structured transfer rows from a single page image with one
 *  streamed structured vision call, on the first lane that answers. */
async function extractPage(args: {
  lanes: OcrLane[];
  agentRoot: string;
  imagePath: string;
  extra: string | undefined;
}): Promise<z.infer<typeof ZenginRowSchema>[]> {
  const { mimeType, bytes } = await loadImage(args.agentRoot, args.imagePath);
  const { object } = await runVisionObject({
    lanes: args.lanes,
    schema: ZenginPageSchema,
    system: ZENGIN_EXTRACT_SYSTEM_PROMPT,
    prompt: args.extra
      ? `Extract the transfer rows from this page. ${args.extra}`
      : "Extract the transfer rows from this page.",
    bytes,
    mimeType,
    filename: basename(args.imagePath),
    toolId: ZENGIN_OCR_TOOL_ID,
  });
  return object.rows;
}

/** Resolve + validate an image path and read its bytes + MIME type. */
async function loadImage(
  agentRoot: string,
  imagePath: string,
): Promise<{ mimeType: string; bytes: Buffer }> {
  const abs = resolveContainedWorkspacePath(agentRoot, imagePath);
  const mimeType = IMAGE_MIME_BY_EXT[extname(abs).toLowerCase()];
  if (!mimeType) {
    throw new Error(
      `Unsupported image type for "${imagePath}". zengin_ocr accepts PNG, JPEG, WebP, or GIF — render the PDF to JPEG with \`pdftoppm -jpeg\` first.`,
    );
  }
  const bytes = await readImage(abs, imagePath);
  return { mimeType, bytes };
}

/** The calling agent's slug — used to root paths at its workspace
 *  (`<root>/agents/<slug>`), the same base the filesystem / execute_command
 *  tools use, so the image paths the agent passes match what it wrote. */
function resolveAgentSlug(
  context: { agent?: { agentId?: string } } | undefined,
): string {
  const agentSlug =
    typeof context?.agent?.agentId === "string" && context.agent.agentId.length > 0
      ? context.agent.agentId
      : null;
  if (!agentSlug) {
    throw new Error("zengin_ocr could not resolve the calling agent's workspace.");
  }
  return agentSlug;
}


async function readImage(abs: string, relForError: string): Promise<Buffer> {
  try {
    return await readFile(abs);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      throw new Error(
        `Image not found: "${relForError}". Split the PDF into page images first (e.g. \`pdftoppm -jpeg -r 300 input.pdf page\`).`,
      );
    }
    throw error;
  }
}

/** Default per-batch transcript path: `ocr-gpt-<first image stem>.md`. */
function defaultOutputPath(firstImagePath: string): string {
  const dir = dirname(firstImagePath);
  const stem = basename(firstImagePath, extname(firstImagePath));
  const name = `ocr-gpt-${stem}.md`;
  return dir === "." ? name : `${dir}/${name}`;
}

/** Default per-batch extraction path: `zengin-extract-<first image stem>.json`. */
function defaultExtractPath(firstImagePath: string): string {
  const dir = dirname(firstImagePath);
  const stem = basename(firstImagePath, extname(firstImagePath));
  const name = `zengin-extract-${stem}.json`;
  return dir === "." ? name : `${dir}/${name}`;
}

/** A short human-readable summary of the extracted rows for the inline preview. */
function summarizeRows(rows: z.infer<typeof ZenginRowSchema>[]): string {
  if (rows.length === 0) return "No transfer rows found on these pages.";
  const lines = rows.map((r, i) => {
    const amount = r.amount === null ? "?" : r.amount.toLocaleString("en-US");
    // Flag an inferred kana reading so the agent knows to confirm it.
    const kana =
      r.kana_source === "inferred"
        ? `${r.recipient_kana ?? "?"} (inferred — confirm)`
        : (r.recipient_kana ?? "?");
    const altCount = r.alternate_accounts?.length ?? 0;
    const alt =
      altCount > 0 ? ` | +${altCount} alternate account(s) — pay ONE` : "";
    // Invoice identity (invoice no. + issue date) for grouping/de-duping invoices.
    const idParts = [
      r.invoice_number ? `No.${r.invoice_number}` : "",
      r.issue_date ? `請求日 ${r.issue_date}` : "",
    ].filter(Boolean);
    const id = idParts.length > 0 ? ` | ${idParts.join(" ")}` : "";
    const purpose = r.item_description ? ` | ${r.item_description}` : "";
    return `${i + 1}. ${r.payee_name ?? "?"}${id} [${kana}] | ${r.bank_name ?? "?"} ${
      r.branch_name ?? "?"
    } | ${r.account_type ?? "?"} ${r.account_number ?? "?"} | ¥${amount}${purpose}${alt}`;
  });
  const inferred = rows.filter((r) => r.kana_source === "inferred").length;
  const withAlts = rows.filter((r) => (r.alternate_accounts?.length ?? 0) > 0).length;
  const notes = [
    inferred > 0 ? `${inferred} row(s) have an INFERRED recipient kana — confirm before building.` : "",
    withAlts > 0
      ? `${withAlts} row(s) list alternate accounts — pick ONE each (prefer the originator's bank to cut fees), do not pay multiple times.`
      : "",
  ].filter(Boolean);
  const note = notes.length > 0 ? `\n(${notes.join(" ")})` : "";
  return `${rows.length} transfer row(s):\n${lines.join("\n")}${note}`;
}

function buildPreview(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n… [truncated — read the output path for the full data]`;
}
