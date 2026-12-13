/**
 * Typed env access for the control plane.
 *
 * Server-only secrets are read via `serverEnv()`; importing it from a client
 * component throws at module-eval time. Public values are read via
 * `publicEnv()` which is safe everywhere.
 *
 * Both helpers validate shape on first call and cache the result, so a
 * misconfigured deploy fails fast instead of producing nulls deep in the
 * request path.
 */

type ServerEnv = {
  supabaseUrl: string;
  supabaseServiceRoleKey: string;
  appUrl: string | null;
  /**
   * Origin every third-party OAuth callback lands on (`OAUTH_CALLBACK_ORIGIN`).
   * Callback URLs must match what each provider has registered, so production
   * pins them to one host (https://www.agent-os.sh) whichever host a request
   * came in on. Unset: callbacks follow `APP_URL` (MCP: the request's own
   * origin). See `src/lib/oauth/callback-url.ts`.
   */
  oauthCallbackOrigin: string | null;
  /**
   * Secret Vercel Cron passes as `Authorization: Bearer ${CRON_SECRET}` when
   * invoking `/api/internal/cron/tasks-run-due`. Set this on the Vercel
   * project to lock the endpoint down to the platform scheduler.
   */
  cronSecret: string | null;
  /**
   * Platform-wide secret for internal callers (`/api/internal/*`). A hosting
   * provider's own settings are read by its driver's folder, not here: this
   * file names no provider.
   */
  runtimeGatewaySecret: string;
  // NOTE: there is deliberately NO Slack App-Configuration credential here.
  // The pair that mints an agent's Slack app is per AGENT, pasted by the
  // operator and kept in that tenant's encrypted runtime secret store
  // (apps/mastra-runtime/src/slack-config.ts). A platform-wide or
  // workspace-wide chain would mint every agent's app from one credential that
  // can also delete them — and, being single-use and rotating, would have the
  // agents burn each other's token.
  googleBusinessOauthClientId: string | null;
  googleBusinessOauthClientSecret: string | null;
  googleWorkspaceOauthClientId: string | null;
  googleWorkspaceOauthClientSecret: string | null;
  githubOauthClientId: string | null;
  githubOauthClientSecret: string | null;
  githubAppClientId: string | null;
  githubAppClientSecret: string | null;
  githubAppSlug: string | null;
  githubWriteAppClientId: string | null;
  githubWriteAppClientSecret: string | null;
  githubWriteAppSlug: string | null;
  googleAdsOauthClientId: string | null;
  googleAdsOauthClientSecret: string | null;
  googleAdsDeveloperToken: string | null;
  linkedinOauthClientId: string | null;
  linkedinOauthClientSecret: string | null;
  googleYoutubeOauthClientId: string | null;
  googleYoutubeOauthClientSecret: string | null;
  googleCalendarDocsOauthClientId: string | null;
  googleCalendarDocsOauthClientSecret: string | null;
  tiktokClientKey: string | null;
  tiktokClientSecret: string | null;
  r2AccountId: string;
  r2AccessKeyId: string;
  r2SecretAccessKey: string;
  r2Bucket: string;
  /**
   * Kill switch for the workspace-file R2 relay (src/lib/api/workspace-file-relay.ts).
   * "off" serves previews/downloads and Drive copies over runtime exec again.
   */
  workspaceFileRelay: string | null;
  /**
   * HMAC secret used to sign attachment proxy URLs that we hand to
   * upstream LLM providers (OpenAI's `/v1/responses` server-side
   * downloader). When set, `/api/chat/route.ts` substitutes raw R2
   * presigned URLs with `${appUrl}/api/attachments/<id>?...` URLs that
   * re-presign at request time, sidestepping the "expired stamped URL"
   * thread-wedging problem. Required in production; optional in dev
   * (where the public app URL may not be reachable by the agent
   * computer, so we fall back to long-lived direct R2 URLs).
   */
  attachmentProxySecret: string | null;
  openaiApiKey: string;
  anthropicApiKey: string | null;
  llmProxyUrl: string | null;
  llmProxyToken: string | null;
  /**
   * `LLM_PROXY_TENANT_TOKENS=1` makes provisioning inject a per-tenant
   * DERIVED proxy token (HMAC of LLM_PROXY_TOKEN over tenantId+generation,
   * attributable and revocable per tenant) instead of the shared platform
   * token. Flip only after the proxy verifies derived tokens — see
   * docs/architecture/platform-secret-hardening.md for the rollout order.
   */
  llmProxyTenantTokens: boolean;
  resendApiKey: string | null;
  resendFromEmail: string | null;
  /**
   * Sentry DSN injected into every tenant runtime env at provisioning
   * (surfaces there as SENTRY_DSN). One fleet-wide Sentry project; each
   * runtime tags events with its TENANT_ID. The control plane's own DSN is
   * SENTRY_DSN, read directly by src/instrumentation.ts at boot (not through
   * serverEnv(), so error reporting comes up even on a misconfigured deploy).
   * See docs/observability.md.
   */
  runtimeSentryDsn: string | null;
  /**
   * Comma-separated recipients for platform-wide alert email (the failed-run
   * monitor's `fatal` tier — failures spanning ≥3 tenants). This is the
   * paging lane for fleet-wide failures, using only the Resend credentials
   * already used for transactional mail. Unset → the monitor still returns
   * its summary, it just doesn't email. See docs/observability.md.
   */
  alertEmailTo: string | null;
};

type PublicEnv = {
  supabaseUrl: string;
  supabaseAnonKey: string;
};

let cachedServerEnv: ServerEnv | null = null;
let cachedPublicEnv: PublicEnv | null = null;

function required(name: string, value: string | undefined): string {
  if (!value || value.length === 0) {
    throw new Error(
      `Missing required env var ${name}. Copy .env.example to .env.local and fill it in.`,
    );
  }
  return value;
}

function optional(value: string | undefined): string | null {
  return value && value.length > 0 ? value : null;
}

function optionalInt(name: string, value: string | undefined, fallback: number): number {
  if (!value || value.length === 0) return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`${name} must be a non-negative number.`);
  }
  return Math.trunc(parsed);
}

export function serverEnv(): ServerEnv {
  if (typeof window !== "undefined") {
    throw new Error(
      "serverEnv() called in the browser. Use publicEnv() instead, or move " +
        "the caller behind a server boundary.",
    );
  }
  if (cachedServerEnv) return cachedServerEnv;

  const runtimeGatewaySecret = required("RUNTIME_GATEWAY_SECRET", process.env.RUNTIME_GATEWAY_SECRET);

  cachedServerEnv = {
    supabaseUrl: required("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL),
    supabaseServiceRoleKey: required(
      "SUPABASE_SERVICE_ROLE_KEY",
      process.env.SUPABASE_SERVICE_ROLE_KEY,
    ),
    appUrl: optional(process.env.APP_URL),
    oauthCallbackOrigin: optional(process.env.OAUTH_CALLBACK_ORIGIN),
    cronSecret: optional(process.env.CRON_SECRET),
    runtimeGatewaySecret,
    // Agent OS-global Google OAuth client for the Google Business Profile
    // reviews tools (src/lib/serverless/gbp-oauth.ts). Lives in the VERIFIED
    // Agent OS Google project, beside Gina's and YouTube's clients
    // (docs/plans/app-verification.md, "Google: two apps"), so nothing else
    // falls back to it. Also forwarded into each runtime, where the gbp_*
    // tools still read it for legacy on-volume tokens; optional, so
    // workspaces without it simply can't connect Google reviews.
    googleBusinessOauthClientId: optional(process.env.GOOGLE_BUSINESS_OAUTH_CLIENT_ID),
    googleBusinessOauthClientSecret: optional(process.env.GOOGLE_BUSINESS_OAUTH_CLIENT_SECRET),
    // Google Workspace Sam's OAuth client (web-application type), in Sam's own
    // Google project, never submitted for verification: Workspace orgs trust it
    // from their Admin console (docs/integrations/gws-admin-trust.md). No
    // fallback — the GBP client above is in the verified project, where Sam's
    // Gmail and full Drive request must never appear.
    googleWorkspaceOauthClientId: optional(process.env.GOOGLE_WORKSPACE_OAUTH_CLIENT_ID),
    googleWorkspaceOauthClientSecret: optional(process.env.GOOGLE_WORKSPACE_OAUTH_CLIENT_SECRET),
    // The per-agent `github` connection lane is served by up to three GitHub
    // apps, one per consent preset (src/lib/serverless/github-oauth.ts):
    //   - the classic OAuth App below backs the full-access `repo` preset
    //     (non-expiring token, the account's whole repository access);
    //   - a read-only GitHub App backs the `read` preset — its permissions
    //     are fixed in the app registration (all read), its user tokens are
    //     capped at them and reach only the repositories the app is installed
    //     on, picked on GitHub's install screen. `GITHUB_APP_SLUG` is the
    //     app's public URL slug (github.com/apps/<slug>), the install screen;
    //   - a read & write GitHub App backs the `write` preset: the same shape,
    //     with permissions that include writing code, issues and pull
    //     requests, so it can push to the picked repositories and nothing else.
    // All optional: the card offers only the presets whose app is set. All
    // callbacks: {OAUTH_CALLBACK_ORIGIN|APP_URL}/api/github/oauth/callback.
    githubOauthClientId: optional(process.env.GITHUB_OAUTH_CLIENT_ID),
    githubOauthClientSecret: optional(process.env.GITHUB_OAUTH_CLIENT_SECRET),
    githubAppClientId: optional(process.env.GITHUB_APP_CLIENT_ID),
    githubAppClientSecret: optional(process.env.GITHUB_APP_CLIENT_SECRET),
    githubAppSlug: optional(process.env.GITHUB_APP_SLUG),
    githubWriteAppClientId: optional(process.env.GITHUB_WRITE_APP_CLIENT_ID),
    githubWriteAppClientSecret: optional(process.env.GITHUB_WRITE_APP_CLIENT_SECRET),
    githubWriteAppSlug: optional(process.env.GITHUB_WRITE_APP_SLUG),
    // The per-agent `google-ads` connection lane (src/lib/serverless/
    // google-ads-oauth.ts). PLATFORM FALLBACK: each workspace registers its
    // own Google Cloud project's OAuth client under Settings → Keychain
    // (src/lib/serverless/google-ads-client.ts), and that wins; this client
    // serves workspaces without one. Optional, falling back to Sam's Workspace
    // client (never the GBP one, which sits in the verified project) — that
    // project can serve it as long as the `adwords` scope is on its consent
    // screen and the Google Ads API is enabled. The owning project's Google Ads API ACCESS
    // LEVEL is what the calls run under (Google sunset developer tokens on
    // 2026-09-09), so the developer token is optional — sent when present,
    // ignored by Google. Calls are proxied through
    // `/api/runtime/google-ads/api`; the runtime never calls Google directly.
    googleAdsOauthClientId: optional(process.env.GOOGLE_ADS_OAUTH_CLIENT_ID),
    googleAdsOauthClientSecret: optional(process.env.GOOGLE_ADS_OAUTH_CLIENT_SECRET),
    googleAdsDeveloperToken: optional(process.env.GOOGLE_ADS_DEVELOPER_TOKEN),
    // The per-agent `linkedin` connection lane (src/lib/serverless/
    // linkedin-oauth.ts): Agent OS's own LinkedIn developer app with the two
    // self-serve products, "Share on LinkedIn" and "Sign In with LinkedIn using
    // OpenID Connect" (scopes `openid profile email w_member_social`). Optional:
    // without it the LinkedIn connect card refuses. Callback (register it on
    // the app's Auth tab): {OAUTH_CALLBACK_ORIGIN|APP_URL}/api/linkedin/oauth/callback.
    linkedinOauthClientId: optional(process.env.LINKEDIN_OAUTH_CLIENT_ID),
    linkedinOauthClientSecret: optional(process.env.LINKEDIN_OAUTH_CLIENT_SECRET),
    // The per-agent `youtube` connection lane (src/lib/serverless/
    // youtube-oauth.ts). Its OWN client, no fallback, in the verified Agent OS
    // Google project beside Gina's and Business Profile's
    // (docs/plans/app-verification.md, "Google: two apps"), with the YouTube
    // Data API v3 and YouTube Analytics API enabled there. Unset = the YouTube
    // card says it isn't set up.
    // Callback (add it to the client's redirect URIs):
    // {OAUTH_CALLBACK_ORIGIN|APP_URL}/api/youtube/oauth/callback.
    googleYoutubeOauthClientId: optional(process.env.GOOGLE_YOUTUBE_OAUTH_CLIENT_ID),
    googleYoutubeOauthClientSecret: optional(process.env.GOOGLE_YOUTUBE_OAUTH_CLIENT_SECRET),
    // Google Calendar & Docs Gina's OWN Google app: the `gws` lane's
    // `calendar-docs` preset (src/lib/serverless/gws-oauth.ts). A separate
    // Cloud project from Sam's GOOGLE_WORKSPACE_* one, and the one we get
    // verified (docs/plans/app-verification.md). No fallback: Sam's app is
    // never submitted for verification. Unset = Gina's connect card says she
    // isn't set up. Callback (add it to this client's redirect URIs):
    // {OAUTH_CALLBACK_ORIGIN|APP_URL}/api/gws/oauth/callback.
    googleCalendarDocsOauthClientId: optional(process.env.GOOGLE_CALENDAR_DOCS_OAUTH_CLIENT_ID),
    googleCalendarDocsOauthClientSecret: optional(
      process.env.GOOGLE_CALENDAR_DOCS_OAUTH_CLIENT_SECRET,
    ),
    tiktokClientKey: optional(process.env.TIKTOK_CLIENT_KEY),
    tiktokClientSecret: optional(process.env.TIKTOK_CLIENT_SECRET),
    r2AccountId: required("R2_ACCOUNT_ID", process.env.R2_ACCOUNT_ID),
    r2AccessKeyId: required("R2_ACCESS_KEY_ID", process.env.R2_ACCESS_KEY_ID),
    r2SecretAccessKey: required("R2_SECRET_ACCESS_KEY", process.env.R2_SECRET_ACCESS_KEY),
    r2Bucket: required("R2_BUCKET", process.env.R2_BUCKET),
    workspaceFileRelay: optional(process.env.WORKSPACE_FILE_RELAY),
    attachmentProxySecret: optional(process.env.ATTACHMENT_PROXY_SECRET),
    // Forwarded into each agent computer at provisioning time. The default Mastra
    // runtime model is OpenAI's gpt-6.1-terra, so OPENAI_API_KEY is
    // required. Anthropic stays optional so agents that opt into that
    // provider keep working but tenant provisioning doesn't depend on it.
    openaiApiKey: required("OPENAI_API_KEY", process.env.OPENAI_API_KEY),
    anthropicApiKey: optional(process.env.ANTHROPIC_API_KEY),
    llmProxyUrl: optional(process.env.LLM_PROXY_URL),
    llmProxyToken: optional(process.env.LLM_PROXY_TOKEN),
    llmProxyTenantTokens: process.env.LLM_PROXY_TENANT_TOKENS === "1",
    resendApiKey: optional(process.env.RESEND_API_KEY),
    resendFromEmail: optional(process.env.RESEND_FROM_EMAIL),
    runtimeSentryDsn: optional(process.env.RUNTIME_SENTRY_DSN),
    alertEmailTo: optional(process.env.ALERT_EMAIL_TO),
  };
  return cachedServerEnv;
}

export function publicEnv(): PublicEnv {
  if (cachedPublicEnv) return cachedPublicEnv;
  cachedPublicEnv = {
    supabaseUrl: required("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL),
    supabaseAnonKey: required(
      "NEXT_PUBLIC_SUPABASE_ANON_KEY",
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    ),
  };
  return cachedPublicEnv;
}
