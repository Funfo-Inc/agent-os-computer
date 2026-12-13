/**
 * Response headers for bytes someone else wrote (a member's upload, an agent's
 * file, inbound channel media), served back from OUR origin.
 *
 * The danger is a file the browser renders as an active document — HTML, SVG,
 * XML — on the app origin: its scripts would run with the viewer's session
 * (same-origin `fetch` to every `/api/*` route, the parent DOM, storage). The
 * in-app viewers already frame such files with `sandbox` and no
 * `allow-same-origin` (`workspace-preview/renderers/html.tsx`), but a link
 * opened straight in a tab has no iframe around it. A CSP `sandbox` directive
 * on the response covers that case: the document lands in an opaque origin,
 * scripts still run (charts, sortable tables), and nothing can reach the app.
 * Where an iframe adds its own `sandbox` attribute the two intersect, so these
 * tokens match the viewers' and change nothing in-app.
 *
 * PDF is the one exception: Chrome refuses to start its PDF viewer in a
 * sandboxed document, and a PDF can't run script on our origin anyway.
 * Subresource loads (`<img>`, `<video>`, `fetch()`) ignore a response's CSP,
 * so the header only ever acts on top-level and framed documents.
 *
 * `nosniff` keeps a browser from second-guessing the declared type (an
 * "image" that is really HTML). Same model as `PROJECT_ASSET_CSP` and the
 * public-file headers, minus their resource restrictions: agent reports load
 * chart libraries from CDNs, and the sandbox alone is what keeps the session
 * out of reach.
 */
export const UNTRUSTED_FILE_SANDBOX_CSP =
  "sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox allow-forms allow-modals allow-downloads";

function essence(contentType: string | null | undefined): string {
  return (contentType ?? "").split(";")[0]!.trim().toLowerCase();
}

/** Set `nosniff`, and the sandbox CSP for everything but PDF. */
export function applyUntrustedFileHeaders(
  headers: Headers,
  contentType: string | null | undefined,
): Headers {
  headers.set("X-Content-Type-Options", "nosniff");
  if (essence(contentType) !== "application/pdf") {
    headers.set("Content-Security-Policy", UNTRUSTED_FILE_SANDBOX_CSP);
  }
  return headers;
}

/** The same two headers as a plain record, for `new Response(body, { headers: {...} })`. */
export function untrustedFileHeaders(contentType: string | null | undefined): Record<string, string> {
  const headers: Record<string, string> = {};
  applyUntrustedFileHeaders(new Headers(), contentType).forEach((value, name) => {
    headers[name] = value;
  });
  return headers;
}

/**
 * Media a person expects to open inline from a link: images, audio, video,
 * PDF. Anything else served from a capability link (HTML, SVG, office files,
 * archives) downloads instead of rendering on our origin.
 */
export function isInlineMedia(contentType: string | null | undefined): boolean {
  const type = essence(contentType);
  if (type === "image/svg+xml") return false;
  return /^(image|audio|video)\/[\w.+-]+$/.test(type) || type === "application/pdf";
}
