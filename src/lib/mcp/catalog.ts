/**
 * Curated catalog of remote MCP servers a tenant can add to their workspace in
 * one click, instead of hand-typing transport / URL / auth in the manual
 * "Connect MCP server" dialog.
 *
 * This file holds ONLY public, non-secret metadata and ships with the app. The
 * per-provider OAuth client SECRETS for `platformClient` entries live in env
 * (see `./platform-clients`), never here.
 *
 * How "one-click" works per entry (see `oneClick` in the catalog API):
 *  - `dcr: true`  — the server supports Dynamic Client Registration (RFC 7591),
 *    so OAuth needs no pre-registered client. Genuinely one-click out of the box.
 *  - `platformClient` set — the server has no DCR, so we use an Agent OS-registered
 *    OAuth app whose client_id/secret are resolved server-side from env. One-click
 *    for the tenant (they only do the sign-in), provided the env creds are set.
 *  - neither — the tenant must bring their own pre-registered client_id/secret;
 *    the gallery pre-fills everything else but isn't zero-config.
 */

export type McpCatalogEntry = {
  /** Stable id; also the default connection id / server key when added. */
  id: string;
  /** Display name. */
  name: string;
  /** One-line description shown on the card. */
  description: string;
  /** Remote MCP endpoint. The catalog is remote-only (stdio isn't one-click). */
  url: string;
  /** Transport — remote streamable-HTTP. */
  transport: "http";
  /** Auth model the server uses. */
  auth: "oauth" | "none";
  /**
   * Server supports Dynamic Client Registration — OAuth works with no
   * pre-registered client. When false and no `platformClient`, the tenant must
   * supply their own client_id/secret.
   */
  dcr: boolean;
  /**
   * Key into the platform-client env resolver (see `./platform-clients`) for
   * servers WITHOUT DCR that Agent OS has registered a shared OAuth app for. The
   * secret is resolved server-side and never exposed to the browser.
   */
  platformClient?: string;
  /**
   * `token_endpoint_auth_method` to request at dynamic client registration.
   * "none" registers a PUBLIC client (PKCE-only, no client_secret). Set it for
   * servers that dedupe DCR requests by metadata and replay the ORIGINAL
   * registration — original secret, original (possibly past) expiry — instead
   * of minting a fresh client: with a confidential client the replayed expired
   * secret fails every token exchange (`invalid_client`), while a public
   * client has no secret to expire. Omit for the RFC 7591 default
   * (confidential, `client_secret_basic`).
   */
  dcrClientAuthMethod?: "none";
  /** OAuth `scope` param, if the provider uses one. Omit when scopes are governed by the provider-side app config (e.g. freee's 権限設定). */
  defaultScopes?: string;
  /**
   * Per-request timeout (ms) for this server's MCP calls, sent to the runtime
   * as the stored server's `timeout`. Omit for the MCP SDK default (60 s) —
   * set it only for a server whose tools legitimately run longer, or every
   * such call fails client-side while the server is still working.
   */
  timeoutMs?: number;
  /** Docs / setup link surfaced on the card. */
  docsUrl?: string;
  /** lucide-react icon name; the UI falls back to a generic plug. */
  icon?: string;
  /**
   * One-time caveat the operator must act on BEFORE the sign-in can succeed —
   * plan gating, or provider-side account setup we can't do for them. Rendered
   * above the Sign in button on the agent's Connections tab, so this is
   * user-facing copy: write it as the English canonical string and add the
   * ja / zh-CN variants to `src/lib/i18n/dictionary.ts` in the same change
   * (the dictionary parity test enforces both). Keep provider product,
   * permission, and plan names verbatim in every locale — the operator has to
   * match them against the provider's own (often Japanese) admin console.
   */
  note?: string;
};

export const MCP_CATALOG: McpCatalogEntry[] = [
  {
    id: "freee",
    name: "freee",
    description:
      "freee 会計・人事労務. Read/write attendance (勤怠) and expense settlement (経費精算) for the connected freee account.",
    url: "https://mcp.freee.co.jp/mcp",
    transport: "http",
    auth: "oauth",
    // freee's REMOTE MCP runs its own OAuth at mcp.freee.co.jp with open DCR
    // (registration_endpoint advertised, mcp:read/mcp:write scopes) — genuinely
    // one-click, NO freee-developer-console app. (The console app +
    // accounts.secure.freee.co.jp OAuth is a separate system, only for the REST
    // API / local `npx freee-mcp` stdio server.)
    dcr: true,
    // freee's DCR dedupes on exact registration metadata and replays the
    // ORIGINAL client — including its 30-day client_secret long after expiry
    // (no RFC 7592 rotation), which bricks every token exchange with
    // `invalid_client`. A public client (PKCE-only) has no secret to expire,
    // and freee's token endpoint accepts method "none".
    dcrClientAuthMethod: "none",
    docsUrl: "https://developer.freee.co.jp/docs",
    icon: "Receipt",
    note: "Attendance tools need freee人事労務 Basic or above; expense tools need freee会計 法人プロフェッショナル/エンタープライズ.",
  },
  {
    id: "moneyforward",
    name: "Money Forward クラウド会計",
    description:
      "マネーフォワード クラウド会計. Read/write journal entries (仕訳), vouchers (証憑), trial-balance reports (試算表), masters, and bank-feed statements for the connected 事業者.",
    // The `beta` MCP lane supports refresh tokens (extended auth); the `alpha`
    // lane at the same host forces a re-auth every hour — don't use it.
    url: "https://beta.mcp.developers.biz.moneyforward.com/mcp/ca/v3",
    transport: "http",
    auth: "oauth",
    // Money Forward's remote MCP (GA on all plans since 2026-03-26) runs OAuth
    // on api.biz.moneyforward.com with open DCR (registration_endpoint
    // advertised, PKCE S256, refresh + authorization_code grants) — genuinely
    // one-click, NO App Portal app registration for the client. The TENANT
    // still has a one-time prerequisite: its 全権管理者 must enable the App
    // Portal and grant the connecting user アプリ連携権限 (see `note`).
    dcr: true,
    docsUrl: "https://developers.biz.moneyforward.com/",
    icon: "BookOpenCheck",
    note: "クラウド会計 only — there is no MCP for 請求書, 経費, or 給与. One-time setup on the Money Forward side: the tenant's 全権管理者 enables the App Portal (アプリポータル), then grants the connecting user アプリ連携 permission for クラウド会計・確定申告. Consent fails on Money Forward's own screens until both are done.",
  },
  {
    id: "zapier",
    name: "Zapier",
    description:
      "User-curated Zapier tools — run actions across the thousands of apps Zapier connects (Slack, HubSpot, Notion, Google Sheets, …).",
    url: "https://mcp.zapier.com/api/v1/connect",
    transport: "http",
    auth: "oauth",
    // Zapier MCP runs its own OAuth at mcp.zapier.com with open DCR (probed
    // 2026-08-31: registration_endpoint advertised, PKCE S256,
    // authorization_code + refresh_token grants, token auth method "none"
    // supported) — genuinely one-click. First authorization auto-creates the
    // user's MCP server on Zapier's side; WHICH tools it exposes is curated
    // by the user at mcp.zapier.com afterwards, so an empty tool list on a
    // healthy connection means "no tools added yet", not a broken sign-in
    // (the Zapier specialist's instructions cover walking the user through
    // adding them).
    dcr: true,
    docsUrl: "https://docs.zapier.com/mcp",
    icon: "Zap",
  },
  // DCR-capable remote MCP servers — genuinely one-click (no app registration).
  // If a server turns out not to support DCR, the OAuth start surfaces an error
  // gracefully rather than connecting; flip `dcr` and add a `platformClient`.
  {
    id: "linear",
    name: "Linear",
    description: "Issues, projects, and cycles in Linear. OAuth sign-in, no setup.",
    url: "https://mcp.linear.app/mcp",
    transport: "http",
    auth: "oauth",
    dcr: true,
    icon: "SquareKanban",
  },
  {
    id: "dataforseo",
    name: "DataForSEO",
    description: "Collect AI search answers and their cited sources using your DataForSEO account.",
    url: "https://mcp.dataforseo.com/v3/mcp",
    transport: "http",
    auth: "oauth",
    dcr: true,
    dcrClientAuthMethod: "none",
    defaultScopes: "api",
    timeoutMs: 360_000,
    docsUrl: "https://github.com/dataforseo/mcp-server-typescript",
    icon: "Telescope",
  },
  {
    id: "sentry",
    name: "Sentry",
    description: "Errors, issues, and releases in Sentry. OAuth sign-in, no setup.",
    // Keep the URL query-free: clients derive the RFC 8707 `resource` from it,
    // and a query string breaks the token exchange with `invalid_target`
    // (getsentry/sentry-mcp#1247). SSE (`/sse`) is gone — it answers 410.
    url: "https://mcp.sentry.dev/mcp",
    transport: "http",
    auth: "oauth",
    // mcp.sentry.dev runs its own OAuth server in front of sentry.io's, with
    // open DCR (registration_endpoint advertised, PKCE S256, public clients
    // accepted). Which tools a connection gets is chosen on Sentry's consent
    // screen ("skills"), not by OAuth scope — so no `defaultScopes`. The
    // upstream Sentry token is never refreshed server-side: a hard re-auth
    // roughly every 30 days is expected, not a bug in our refresh.
    dcr: true,
    // A confidential registration gets a client_secret that EXPIRES ~90 days
    // out (live probe 2026-09-28: `client_secret_expires_at` set), and a
    // reconnect reuses the stored registration — so after 90 days every
    // reconnect would fail `invalid_client`, the freee failure again. A public
    // client (PKCE-only) has no secret to expire; Sentry accepts method "none".
    dcrClientAuthMethod: "none",
    docsUrl: "https://mcp.sentry.dev",
    icon: "Bug",
    // `analyze_issue_with_seer` polls a fresh Seer run for up to 5 minutes
    // before answering; at the SDK's 60 s default it would always time out.
    timeoutMs: 360_000,
    note: "sentry.io organizations only — self-hosted Sentry isn't supported. Sentry's consent screen pre-selects every permission; for a read-only agent, keep Inspect Issues & Events (and Seer) and uncheck Triage Issues and Manage Projects & Teams. Sentry asks you to sign in again about every 30 days.",
  },
];

export function getMcpCatalogEntry(id: string): McpCatalogEntry | undefined {
  return MCP_CATALOG.find((entry) => entry.id === id);
}
