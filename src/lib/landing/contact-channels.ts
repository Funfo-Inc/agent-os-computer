/**
 * Which of the landing page's "talk to our team" actions are live, read from
 * the deployment's environment (server-side, so turning one on needs no
 * client rebuild beyond the redeploy every env change takes):
 *
 *   LANDING_LINE_URL         The LINE Official Account's add-friend link
 *                            (`https://lin.ee/…` or `https://line.me/R/ti/p/@…`).
 *   LANDING_EMAIL            The address visitors write to (an agent's email
 *                            channel). The button is a plain mailto: link.
 *
 * Unset (or malformed) means the action stays "opening soon". Neither value
 * is secret, but read them on the server (src/app/page.tsx) so the page
 * renders the right buttons on first paint.
 */

export type LandingContactChannels = {
  lineUrl: string | null;
  email: string | null;
};

export function landingLineUrl(): string | null {
  const raw = process.env.LANDING_LINE_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:") return null;
    if (!/(^|\.)line\.me$|(^|\.)lin\.ee$/i.test(url.hostname)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function landingEmailAddress(): string | null {
  const raw = process.env.LANDING_EMAIL?.trim();
  return raw && /^[^\s@/?#]+@[^\s@/?#]+\.[^\s@/?#]+$/.test(raw) ? raw : null;
}

export function landingContactChannels(): LandingContactChannels {
  return { lineUrl: landingLineUrl(), email: landingEmailAddress() };
}
