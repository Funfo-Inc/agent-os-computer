/**
 * Google Workspace (`gws` lane) consent presets — the client-safe half of the
 * lane's scope model, dependency-free so tests and the browser can read it.
 * The server half (the authorize URL, token exchange and mint) is
 * src/lib/serverless/gws-oauth.ts; the card copy for a template's narrower
 * preset is the lane's `oauthCard.scopeCopy` in lanes.ts.
 *
 *   `workspace`      The full suite: Google Workspace Sam and every custom
 *                    agent. Asks for the restricted `gmail.modify` and
 *                    `drive`, so it keeps Google's unverified-app warning
 *                    until we pass the security assessment.
 *   `sheets`         Spreadsheets only, for an agent whose whole job is
 *                    reading and appending rows.
 *   `calendar-docs`  Google Calendar & Docs Gina, and the set the Agent OS
 *                    Google app is verified for
 *                    (docs/plans/app-verification.md). Sensitive scopes
 *                    only, plus the non-sensitive `drive.file`, so once
 *                    verification passes it shows no warning and isn't
 *                    counted against the 100-user cap. Adding a scope here
 *                    after that means another review.
 *
 * `openid email` ride along on every preset so the callback can resolve WHICH
 * Google account was linked (the connect card shows it).
 */

const SCOPE = "https://www.googleapis.com/auth/";

// The Workspace services Sam's attached `gws-*` skills cover — kept in
// lockstep with `GWS_SKILL_NAMES` in templates.ts: adding a skill for a new
// service means adding its scope here (and every existing connection needs
// one reconnect to grant it).
const WORKSPACE_SCOPES = [
  "openid",
  "email",
  `${SCOPE}gmail.modify`,
  `${SCOPE}calendar`,
  `${SCOPE}drive`,
  `${SCOPE}documents`,
  `${SCOPE}spreadsheets`,
  `${SCOPE}presentations`,
  `${SCOPE}tasks`,
  `${SCOPE}contacts`,
  `${SCOPE}forms.body`,
];

// Gina's consent. `forms.responses.readonly` reads a form's answers
// (`forms.body` reaches only the form itself). `drive.file` reaches only the
// files this app creates or the person opens with it, so the agent can share
// or export what it made; it cannot list or search the rest of the Drive,
// while Docs, Sheets, Slides and Forms still open any file by its link
// through their own scopes.
const CALENDAR_DOCS_SCOPES = [
  "openid",
  "email",
  `${SCOPE}calendar`,
  `${SCOPE}documents`,
  `${SCOPE}spreadsheets`,
  `${SCOPE}presentations`,
  `${SCOPE}tasks`,
  `${SCOPE}contacts`,
  `${SCOPE}forms.body`,
  `${SCOPE}forms.responses.readonly`,
  `${SCOPE}drive.file`,
];

export const GWS_SCOPE_SET_IDS = ["workspace", "sheets", "calendar-docs"] as const;
export type GwsScopeSet = (typeof GWS_SCOPE_SET_IDS)[number];

/** Each preset's scopes, as the list the authorize URL joins with spaces. */
export const GWS_SCOPE_SETS: Readonly<Record<GwsScopeSet, readonly string[]>> = {
  workspace: WORKSPACE_SCOPES,
  sheets: ["openid", "email", `${SCOPE}spreadsheets`],
  "calendar-docs": CALENDAR_DOCS_SCOPES,
};

/** A template-declared `gws` lane scope the lane can serve. */
export function isGwsScopeSet(value: unknown): value is GwsScopeSet {
  return typeof value === "string" && (GWS_SCOPE_SET_IDS as readonly string[]).includes(value);
}

/**
 * Which Google app (Cloud project + OAuth client) a `gws` connection signs in
 * through. Two on purpose (2026-11-17):
 *
 *   `workspace`      Google Workspace Sam and every custom agent:
 *                    GOOGLE_WORKSPACE_OAUTH_CLIENT_* (project `251058045443`).
 *                    Never submitted for verification; a Google Workspace
 *                    organization adds it as a trusted app in its Admin
 *                    console (docs/integrations/gws-admin-trust.md).
 *   `calendar-docs`  Google Calendar & Docs Gina: GOOGLE_CALENDAR_DOCS_OAUTH_
 *                    CLIENT_*, in the verified Cloud project (shared with the
 *                    Business Profile and YouTube clients;
 *                    docs/plans/app-verification.md). No fallback to Sam's.
 *
 * A refresh token only refreshes with the client that issued it, so the app
 * is recorded on the connection when it starts and read back at the callback
 * and on every refresh (src/lib/serverless/gws-oauth.ts).
 */
export const GWS_OAUTH_APPS = ["workspace", "calendar-docs"] as const;
export type GwsOauthApp = (typeof GWS_OAUTH_APPS)[number];

/** The app a consent preset signs in through. */
export function gwsOauthAppForScope(scopeSet: GwsScopeSet): GwsOauthApp {
  return scopeSet === "calendar-docs" ? "calendar-docs" : "workspace";
}

/**
 * The app a stored connection was issued by. Rows from before there were two
 * apps carry no marker, and all of them came from Sam's.
 */
export function storedGwsOauthApp(value: unknown): GwsOauthApp {
  return value === "calendar-docs" ? "calendar-docs" : "workspace";
}

/**
 * Who issued a connection's tokens: one of our two apps, or `own`, the
 * person's own Google app. The Mac app signs in through that one for every
 * preset and carries no app of ours (`google-own-app.ts`).
 */
export const GWS_OWN_APP = "own";
export type GwsIssuer = GwsOauthApp | typeof GWS_OWN_APP;

/** The issuer a stored connection names. No marker is Sam's app, as before. */
export function storedGwsIssuer(value: unknown): GwsIssuer {
  return value === GWS_OWN_APP ? GWS_OWN_APP : storedGwsOauthApp(value);
}

/** The env fields the two apps' clients come from (a slice of `serverEnv()`). */
export type GwsOauthClientEnv = {
  googleWorkspaceOauthClientId: string | null;
  googleWorkspaceOauthClientSecret: string | null;
  googleCalendarDocsOauthClientId: string | null;
  googleCalendarDocsOauthClientSecret: string | null;
};

/**
 * An app's OAuth client, or null when the deployment doesn't have it. Each
 * app uses its own pair and nothing else. In particular Sam's app no longer
 * falls back to the Business Profile client (GOOGLE_BUSINESS_*): that client
 * lives in the verified project now, beside Gina's, and Sam's Gmail and full
 * Drive request must never reach a client there.
 */
export function gwsOauthClientFromEnv(
  app: GwsOauthApp,
  env: GwsOauthClientEnv,
): { id: string; secret: string } | null {
  const [id, secret] =
    app === "calendar-docs"
      ? [env.googleCalendarDocsOauthClientId, env.googleCalendarDocsOauthClientSecret]
      : [env.googleWorkspaceOauthClientId, env.googleWorkspaceOauthClientSecret];
  return id && secret ? { id, secret } : null;
}
