/**
 * What a `needs_auth` from a lane that signs in only through the agent
 * computer's own Google Cloud project (Google Ads, Google Analytics & Search
 * Console) adds once that project is saved (docs/integrations/google-own-app.md;
 * the saved OAuth client was called a "Google app" before 2026-12-04).
 *
 * Saved means there is nothing to set up: connecting is one Google sign-in. But
 * the project is often one set up for another Google agent, and then never
 * turned this lane's APIs on. Google says so only after
 * someone signs in, so the agent gives the link that turns them on together
 * with the card (2026-12-04: Ana went straight to the sign-in on an app
 * whose project had neither the Analytics nor the Search Console API on).
 *
 * The control plane sends the link with the project's number in it
 * (`enableApisUrl`, since 2026-12-04); an older one sends none, and the link
 * without a project asks the person to pick it on Google's page.
 */

export const MULTIPLE_GOOGLE_APPS =
  " Several Google Cloud projects are saved. Ask the person to choose one on the connection card and follow its API link for that project before signing in.";

const CONSOLE_PREFIX = "https://console.cloud.google.com/";

export function enableApisUrlFrom(body: unknown, fallback: string): string {
  const url =
    body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>).enableApisUrl
      : undefined;
  return typeof url === "string" && url.startsWith(CONSOLE_PREFIX) && !/\s/.test(url) ? url : fallback;
}

/**
 * The sentence for an agent computer whose Google Cloud project is saved. `apis` names
 * the lane's APIs as the person will see them on Google's page.
 */
export function ownAppSavedMessage(apis: string, enableUrl: string): string {
  return (
    " This agent computer already has its Google Cloud project, so there is nothing to set up: connecting is one Google sign-in." +
    ` That project may have been set up for another Google agent, though, and then it still has ${apis} turned off, which Google reports only after the sign-in.` +
    ` So with the card, give the person this link first, which turns them on in that project: ${enableUrl} (they check the project named at the top and press Enable; if they're already on, Google says so). Then they press the card's button.`
  );
}
