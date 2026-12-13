/**
 * The one design every product email wears: the Supabase Auth hook
 * (`send-email`) and the control plane's Resend mail (invitations, inbox
 * notifications) all render through these helpers, so a sign-in code and a
 * mention notification look like the same product.
 *
 * Shared across two runtimes — Deno imports it as `../_shared/email-layout.ts`,
 * Next re-exports it from `src/lib/email/layout.ts` — so it stays plain
 * TypeScript with no imports and no runtime globals.
 *
 * Email-client rules this follows: tables for structure, inline styles for
 * everything a mail needs to read right (the `<style>` holds only what a client
 * may drop: a phone's narrower margins), no web fonts, and an image that is
 * optional (the wordmark beside it carries the brand when a client blocks
 * images).
 *
 * Four more, each learned from a mail app that did not show what was sent:
 *
 * - One card. Inside it a message, a name or a quote is plain text: a bordered
 *   box in the card reads as a card in a card, and on a phone its padding takes
 *   the width the words need. The sign-in code keeps its chip.
 * - A line break is a `<br />`, never `white-space:pre-wrap`. One app turns the
 *   breaks inside text into spaces and puts its own between the tags, so a
 *   bulleted answer arrived as one paragraph with blank lines around it.
 * - Nothing is wider than the screen: a mail that is scrolls sideways on a
 *   phone. Both tables are `table-layout:fixed`, so content cannot widen the
 *   card, and a long run with no space in it (a path, a URL) wraps by
 *   `EMAIL_WRAP`.
 * - Nothing opens in place. A long message used to fold under "Show more" (a
 *   `<details>`). Gmail and Outlook.com drop those tags and showed all of it
 *   anyway, and in a phone's mail app that kept them, opening the fold broke
 *   the mail's scrolling. A mail is a page that stays as it arrived.
 */

export const EMAIL_BRAND = "Agent OS";

const INK = "#1c1917";
const TEXT = "#44403c";
const BODY = "#57534e";
const MUTED = "#a8a29e";
const LINE = "#e7e5e4";
const WELL = "#fafaf9";
const PAGE = "#f5f5f4";
const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const MONO = "'SF Mono', ui-monospace, Menlo, Consolas, monospace";

/**
 * Lets a run with no space in it break where the line ends. Three spellings,
 * because no client keeps them all: Gmail drops `overflow-wrap`, Yahoo drops
 * `word-break`. `anywhere` comes after `word-wrap` (the same property under its
 * old name) so it wins where both are known: unlike `break-word`, it also stops
 * the run from counting toward the narrowest a table cell may get.
 */
export const EMAIL_WRAP = "word-wrap:break-word; overflow-wrap:anywhere; word-break:break-word;";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Text that keeps its line breaks, each one a `<br />`. The line break after
 * the tag is for the transport (no line of the mail grows with the message)
 * and shows nowhere: nothing here is `pre-wrap`.
 */
function escapeLines(value: string): string {
  return value.split("\n").map(escapeHtml).join("<br />\n");
}

/**
 * The hosted brand mark under `appUrl`, or null when there is no usable origin.
 * The transparent variant, so a dark-mode client shows no white square around it.
 */
export function emailBrandMarkUrl(appUrl: string | null | undefined): string | null {
  if (!appUrl) return null;
  try {
    return new URL("/images/agent-os-mark-transparent.png", appUrl).toString();
  } catch {
    return null;
  }
}

export type EmailLayoutInput = {
  /** `<html lang>`. */
  lang: string;
  title: string;
  /** Hidden preview line inbox lists show after the subject. */
  preheader?: string | null;
  /** Plain-text lead paragraph under the title. */
  intro?: string | null;
  /** Trusted HTML assembled from the helpers below. */
  body?: string;
  /** Plain-text "why you got this" line in the footer band. */
  footer?: string | null;
  /** App origin the brand mark is served from; without one the header is the wordmark alone. */
  appUrl?: string | null;
};

/**
 * On a phone the card gives most of its margins to the text: 317 px of a
 * 375 px screen instead of 277. Where a client drops `<style>` or media queries
 * (Gmail's apps on a non-Google account), the inline padding stands and the
 * mail is only narrower, never wider.
 */
export const EMAIL_PHONE_STYLE =
  "@media (max-width:480px) { .email-page { padding:16px 8px !important; } .email-pad { padding-left:20px !important; padding-right:20px !important; } }";

export function emailLayout({ lang, title, preheader, intro, body, footer, appUrl }: EmailLayoutInput): string {
  const mark = emailBrandMarkUrl(appUrl);
  const markCell = mark
    ? `<td style="padding:0 10px 0 0; vertical-align:middle;"><img src="${escapeHtml(mark)}" width="36" height="36" alt="" style="display:block; width:36px; height:36px; border:0;" /></td>`
    : "";
  return `<!DOCTYPE html>
<html lang="${escapeHtml(lang)}">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="color-scheme" content="light only" />
    <title>${escapeHtml(title)}</title>
    <style>${EMAIL_PHONE_STYLE}</style>
  </head>
  <body style="margin:0; padding:0; background-color:${PAGE}; font-family:${FONT}; color:${INK};">
    ${preheader ? `<div style="display:none; overflow:hidden; line-height:1px; opacity:0; max-height:0; max-width:0;">${escapeHtml(preheader)}</div>` : ""}
    <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="width:100%; table-layout:fixed; background-color:${PAGE};">
      <tr>
        <td align="center" class="email-page" style="padding:32px 16px;">
          <table role="presentation" cellpadding="0" cellspacing="0" width="520" style="width:100%; max-width:520px; table-layout:fixed; background-color:#ffffff; border:1px solid ${LINE}; border-radius:16px; overflow:hidden; text-align:left;">
            <tr>
              <td class="email-pad" style="padding:28px 32px 0 32px;">
                <table role="presentation" cellpadding="0" cellspacing="0"><tr>
                  ${markCell}<td style="vertical-align:middle; font-size:15px; font-weight:600; letter-spacing:-0.01em; color:${INK};">${EMAIL_BRAND}</td>
                </tr></table>
              </td>
            </tr>
            <tr>
              <td class="email-pad" style="padding:24px 32px ${body ? "4px" : "32px"} 32px; ${EMAIL_WRAP}">
                <h1 style="margin:0; font-size:20px; line-height:1.35; font-weight:600; letter-spacing:-0.01em; color:${INK};">${escapeHtml(title)}</h1>
                ${intro ? `<p style="margin:8px 0 0 0; font-size:15px; line-height:1.6; color:${BODY};">${escapeHtml(intro)}</p>` : ""}
              </td>
            </tr>
            ${body ? `<tr><td class="email-pad" style="padding:16px 32px 32px 32px; ${EMAIL_WRAP}">${body}</td></tr>` : ""}
            ${footer ? `<tr><td class="email-pad" style="padding:16px 32px; background-color:${WELL}; border-top:1px solid ${LINE}; font-size:12px; line-height:1.6; color:${MUTED}; ${EMAIL_WRAP}">${escapeHtml(footer)}</td></tr>` : ""}
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

/** A one-time code, large and monospaced so it reads at a glance. */
export function emailCode(code: string): string {
  return `<div style="display:inline-block; margin:0 8px 8px 0; padding:14px 20px; background-color:${WELL}; border:1px solid ${LINE}; border-radius:12px; font-family:${MONO}; font-size:28px; font-weight:600; letter-spacing:0.3em; color:${INK};">${escapeHtml(code)}</div>`;
}

/** A labelled value: the agent computer an invite is for, and who you'll be there. */
export function emailPanel({ label, value, note }: { label: string; value: string; note?: string | null }): string {
  return `<div>
  <p style="margin:0 0 4px 0; font-size:11px; line-height:1.5; letter-spacing:0.08em; text-transform:uppercase; color:${MUTED};">${escapeHtml(label)}</p>
  <p style="margin:0; font-size:16px; line-height:1.4; font-weight:600; color:${INK};">${escapeHtml(value)}</p>
  ${note ? `<p style="margin:4px 0 0 0; font-size:13px; line-height:1.5; color:${BODY};">${escapeHtml(note)}</p>` : ""}
</div>`;
}

/**
 * Someone else's words or a thing's name: a message, a filename, a chat title.
 * Plain text in the card, its line breaks kept, and all of it: nothing folds.
 */
export function emailQuote(text: string): string {
  return `<div style="font-size:15px; line-height:1.65; color:${TEXT};">${escapeLines(text)}</div>`;
}

/**
 * What a message answers, set back so the message itself still leads: a small
 * label ("You wrote:") over a ruled excerpt, the way a mail client quotes.
 */
export function emailContext({ label, text }: { label: string; text: string }): string {
  return `<div style="margin:0 0 16px 0;">
  <p style="margin:0 0 4px 0; font-size:12px; line-height:1.5; color:${MUTED};">${escapeHtml(label)}</p>
  <div style="padding:2px 0 2px 12px; border-left:3px solid ${LINE}; font-size:13px; line-height:1.6; color:${BODY};">${escapeLines(text)}</div>
</div>`;
}

/** Small print under a block (a code's expiry). */
export function emailNote(text: string): string {
  return `<p style="margin:4px 0 0 0; font-size:12px; line-height:1.5; color:${MUTED};">${escapeHtml(text)}</p>`;
}

/**
 * The one call to action. No raw link under it: the button is a plain styled
 * `<a>`, which every HTML mail client follows, and each email's plain-text part
 * carries the URL for clients that show no HTML.
 */
export function emailButton({ label, href }: { label: string; href: string }): string {
  return `<div style="margin:24px 0 0 0;"><a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer" style="display:inline-block; padding:11px 18px; background-color:${INK}; color:#ffffff; border-radius:10px; font-size:14px; font-weight:600; text-decoration:none;">${escapeHtml(label)}</a></div>`;
}
