// Turns the catalog page (product-catalog.ts) into the requested chat file:
// a PNG of the summary by default, or a PDF of the whole catalog on request.
//
// The agent's own browser can't do this. It runs with a window (many sign-in
// pages block a headless one), and Chromium only prints to PDF when headless.
// So each catalog gets its own short-lived headless Chromium, the build the
// image already carries for the browser tools: started, one page, closed.
//
// The page is our own template with the photos already inside it, so the
// browser runs with scripts off and the network off. One catalog at a time:
// agent computers are sized for one browser, and a second Chromium next to the
// agent's must stay small and brief.

import { CATALOG_PAGE, withCatalogPageHeights } from "./product-catalog.js";

export type CatalogFormat = "image" | "pdf";
export type RenderedCatalog = { picture: Buffer; pdf?: never } | { pdf: Buffer; picture?: never };

export type CatalogRenderer = (html: string, options?: { deviceScaleFactor?: number; format?: CatalogFormat }) => Promise<RenderedCatalog>;

const LAUNCH_TIMEOUT_MS = 20_000;
const STEP_TIMEOUT_MS = 15_000;
const RENDER_DEADLINE_MS = 45_000;

async function renderOnce(html: string, deviceScaleFactor: number, format: CatalogFormat): Promise<RenderedCatalog> {
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({
    headless: true,
    timeout: LAUNCH_TIMEOUT_MS,
    // /dev/shm is tiny in a container; a tall screenshot needs more.
    args: ["--disable-gpu", "--disable-dev-shm-usage"],
  });
  let timer: NodeJS.Timeout | undefined;
  try {
    const work = (async () => {
      const context = await browser.newContext({
        viewport: { width: CATALOG_PAGE.width, height: CATALOG_PAGE.height },
        deviceScaleFactor,
        javaScriptEnabled: false,
        offline: true,
      });
      const page = await context.newPage();
      await page.setContent(html, { waitUntil: "load", timeout: STEP_TIMEOUT_MS });
      const summary = page.locator("#summary");
      if (format === "image") {
        return { picture: await summary.screenshot({ type: "png", timeout: STEP_TIMEOUT_MS }) };
      }
      // The summary is the PDF's first page, as tall as it turned out.
      const box = await summary.boundingBox({ timeout: STEP_TIMEOUT_MS });
      if (box) {
        const offerHeights = await Promise.all((await page.locator("body > .offer").all()).map(async (offer) => {
          const offerBox = await offer.boundingBox({ timeout: STEP_TIMEOUT_MS });
          return (offerBox?.height ?? CATALOG_PAGE.height) + 1;
        }));
        await page.setContent(withCatalogPageHeights(html, box.height + 1, offerHeights), { waitUntil: "load", timeout: STEP_TIMEOUT_MS });
      }
      const pdf = await page.pdf({
        width: `${CATALOG_PAGE.width}px`,
        height: `${CATALOG_PAGE.height}px`,
        printBackground: true,
        preferCSSPageSize: true,
        margin: { top: "0", right: "0", bottom: "0", left: "0" },
      });
      return { pdf };
    })();
    const expired = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`the catalog did not render within ${RENDER_DEADLINE_MS / 1000}s`)), RENDER_DEADLINE_MS);
    });
    return await Promise.race([work, expired]);
  } finally {
    if (timer) clearTimeout(timer);
    // Also what stops a render that ran out of time.
    await browser.close().catch(() => undefined);
  }
}

let queue: Promise<unknown> = Promise.resolve();

/** Render one catalog. Calls wait their turn; a failed render doesn't block the next. */
export const renderCatalog: CatalogRenderer = (html, options) => {
  const run = queue.then(() => renderOnce(html, options?.deviceScaleFactor ?? 3, options?.format ?? "image"));
  queue = run.catch(() => undefined);
  return run;
};
