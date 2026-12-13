/**
 * Auth requirements for first-party runtime tools — the single shared map the
 * tool catalog (`listToolCatalog` / `tool_catalog_list`) and the agent-admin
 * `auth_warnings` check both read, so "what does this tool need to actually
 * run" is encoded exactly once (docs/plans/admin-agent-workspace-management.md,
 * Part B).
 *
 * Creation stays "create first, auth later" on purpose: none of this blocks a
 * save. The map powers two non-blocking surfaces:
 *   - catalog entries advertise the requirement to the creating agent, and
 *   - `agent_create`/`agent_update` return `auth_warnings` naming what is
 *     still missing and the exact next step.
 *
 * Tools absent from the map need no credentials (workspace/built-in tools,
 * admin tools, todos, QR, …).
 */

export type ToolAuthKind = "secret" | "connection";

/**
 * Per-agent connection lanes (docs/plans/connection-lanes.md) — mirrors the
 * control plane's lane registry (`src/lib/connections/lanes.ts`; the runtime
 * is a separate package, so the ids are declared here too and kept in sync).
 */
export type ConnectionLaneId =
  | "gbp"
  | "freee"
  | "gws"
  | "github"
  | "funfo-pos"
  | "lark"
  | "claude-code"
  | "exa"
  | "salesforce"
  | "aws"
  | "supabase"
  | "vercel"
  | "cloudflare"
  | "browser-credential"
  | "google-ads"
  | "google-analytics"
  | "slack"
  | "x"
  | "facebook"
  | "instagram"
  | "meta-ads"
  | "linkedin"
  | "youtube"
  | "tiktok"
  | "mf-expense"
  | "line";

/**
 * Human label per lane, for warning text. Never plain "Google": gbp and gws
 * both sign in to Google, and one agent can carry both (mirrors the brands in
 * the control plane's `src/lib/connections/lanes.ts`).
 */
export const LANE_LABELS: Record<ConnectionLaneId, string> = {
  gbp: "Google Business Profile",
  freee: "freee",
  gws: "Google Workspace",
  github: "GitHub",
  "funfo-pos": "funfo POS",
  lark: "Lark",
  "claude-code": "Claude Code",
  exa: "Exa",
  salesforce: "Salesforce",
  aws: "AWS",
  supabase: "Supabase",
  vercel: "Vercel",
  cloudflare: "Cloudflare",
  "browser-credential": "Website sign-ins",
  "google-ads": "Google Ads",
  "google-analytics": "Google Analytics & Search Console",
  slack: "Slack",
  x: "X",
  facebook: "Facebook",
  instagram: "Instagram",
  "meta-ads": "Meta Ads",
  linkedin: "LinkedIn",
  youtube: "YouTube",
  tiktok: "TikTok",
  "mf-expense": "Money Forward クラウド経費",
  line: "LINE",
};

/**
 * Lanes whose per-agent connection the runtime can LIVE-probe — the exact
 * control-plane token mint their tools perform at run time. Lanes absent here
 * (funfo-pos: paste credential with no cheap liveness probe; lark: volume
 * state, needs the runtime itself) get a standing note instead.
 */
export const LANE_TOKEN_PATHS: Partial<Record<ConnectionLaneId, string>> = {
  gbp: "/api/runtime/gbp/token",
  freee: "/api/runtime/freee/token",
  gws: "/api/runtime/gws/token",
  github: "/api/runtime/github/token",
  "claude-code": "/api/runtime/claude-code/token",
  // The probe path only — the google_ads_* tools themselves go through the
  // control-plane proxy (/api/runtime/google-ads/api), which mints internally.
  "google-ads": "/api/runtime/google-ads/token",
  // The same mint the google_analytics_* / search_console_* tools call.
  "google-analytics": "/api/runtime/google-analytics/token",
  linkedin: "/api/runtime/linkedin/token",
  youtube: "/api/runtime/youtube/token",
  tiktok: "/api/runtime/tiktok/token",
  "mf-expense": "/api/runtime/mf-expense/token",
};

/**
 * Lanes whose credential lives in THIS runtime's own secret store, so the
 * agent-admin auth check reads it directly instead of emitting a standing note
 * (`slack`: the access app's user token, slack-access.ts; `x`: the four
 * developer-app keys, tools/x-api.ts; `facebook`: the Page token and app
 * secret, tools/facebook-api.ts; `instagram`: the account's token,
 * tools/instagram-api.ts; `meta-ads`: the token Meta's ads server
 * takes, tools/meta-ads.ts; `line`: the channel's access token,
 * line-register.ts). A standing note would tell a connected
 * agent it still needs connecting.
 */
export const RUNTIME_LOCAL_LANES: ReadonlySet<ConnectionLaneId> = new Set(["slack", "x", "facebook", "instagram", "meta-ads", "line"]);

/** One runtime-secret requirement: ANY key in `keys` satisfies it. */
export type SecretRequirement = { keys: string[] };

export type ToolAuthRequirement = {
  kind: ToolAuthKind;
  /** kind "connection": which per-agent lane the tool depends on. */
  lane?: ConnectionLaneId;
  /** Runtime secrets the tool reads at run time (each entry: any-of keys). */
  requiredSecrets?: SecretRequirement[];
  /**
   * Companion tool ids that run the in-chat authorization flow. When a tool
   * with `authFlowTools` is attached without them, the agent can't guide its
   * users through connecting — worth a warning.
   */
  authFlowTools?: string[];
  /** One-line, user-facing "what to do" — surfaced in the catalog and warnings. */
  note: string;
};

const GBP_AUTH_FLOW = ["gbp_auth_setup", "gbp_auth_confirm", "show_qr"];
const GBP_CONNECTION_NOTE =
  "The Google Business Profile connection belongs to THE AGENT: connect it in chat with `request_connection` (lane 'gbp'), which shows the connect card, or from the agent's Connections tab (the gbp_auth_setup sign-in link only where the card can't be shown). Only an agent computer owner/admin or the agent's owner can connect it.";

const X_LANE_NOTE =
  "The X connection belongs to THE AGENT: the four keys of an X developer app owned by the account it posts as (console.x.com → the app → Keys and tokens → OAuth 1.0 keys: Consumer Key, Consumer Secret, Access Token, Access Token Secret; the app needs \"Read and write\" permission — \"Read, write and Direct Messages\" for x_dms / x_dm_send — BEFORE the access token is generated, and prepaid credits, because X bills that account per request). Show the connect card in chat with `request_connection` (lane 'x'), or use the agent's Connections tab — never ask for the keys in a chat message.";

const META_ADS_LANE_NOTE =
  "The Meta Ads connection belongs to THE AGENT: one access token from a Meta developer app the customer owns (developers.facebook.com → Create app → the \"Create and manage ads with ads MCP server\" use case), which Meta's own ads server takes. The token needs `ads_mcp_management` together with `ads_read` (reports only) or `ads_management` (reports and changes). Best is a system user's token from Business settings, which doesn't expire: the system user must have the Employee role (Meta refuses an Admin one) and be assigned the ad accounts. A personal token from the Graph API Explorer works too and lasts at most 60 days. Meta is still rolling its ads server out account by account, so an ad account can answer that it isn't enabled yet. Follow the `meta-ads-setup` skill: the first time, walk them through it one step per message; when a token that worked stops working, only its token step. The connect card (`request_connection`, lane 'meta-ads') appears at that step; the agent's Connections tab works too. Never ask for the token in a chat message.";

const FACEBOOK_LANE_NOTE =
  "The Facebook connection belongs to THE AGENT: a Facebook Page it posts on, through a Meta developer app the customer owns (developers.facebook.com → Create app → the \"Manage everything on your Page\" use case). The person pastes the app's App ID and App Secret and a user token from the Graph API Explorer with `pages_show_list`, `pages_read_engagement` and `pages_manage_posts` (plus `pages_read_user_content` and `pages_manage_engagement` for comments, and `pages_manage_metadata` for facebook_page_update), and picks the Page; Agent OS swaps the token for a Page token that doesn't expire. The app must be switched to Live, or nobody else sees the posts. Facebook has no way for an app to post to a personal profile or a group. Follow the `facebook-setup` skill: the first time, walk them through making the app one step per message; when a connection that worked stops working, or they already have a Meta app, only its last step, a fresh token. The connect card (`request_connection`, lane 'facebook') appears at that last step, or straight away when the person already has the three values; the agent's Connections tab works too. Never ask for the keys in a chat message.";

const INSTAGRAM_LANE_NOTE =
  "The Instagram connection belongs to THE AGENT: an Instagram professional account (Business or Creator) it posts as, through a Meta developer app the customer owns (developers.facebook.com → Create app → the Instagram use case, \"API setup with Instagram business login\"). The person generates a token for their account in the App Dashboard and pastes it on the Instagram card; Agent OS checks it and the agent computer renews it while the agent is used (it lasts 60 days without use). No Facebook Page is needed. Replies to comments and messages go out only after a person approves them in chat. Follow the `instagram-setup` skill: the first time, walk them through it one step per message; when a connection that worked stops working, only its token step. The connect card (`request_connection`, lane 'instagram') appears at the token step, or straight away when the person already has a token; the agent's Connections tab works too. Never ask for the token in a chat message.";

// Unlike Google Ads and Google Analytics, the cloud signs Google Workspace in
// through Agent OS's own Google apps until an owner or admin saves a project,
// so a project of the agent computer's own is a must only in the Mac app.
const GOOGLE_WORKSPACE_LANE_NOTE =
  "The Google Workspace connection belongs to THE AGENT — show the connect card in chat with `request_connection` (lane 'gws'), or use the agent's Connections tab. `gws` CLI commands fail with authentication errors until it is connected. In the Mac app the sign-in goes only through the agent computer's own Google Cloud project (its OAuth client, under Google Cloud projects in Settings → Keychain; call it that, never a \"Google app\"); in the cloud it goes through Agent OS's project with one click, and an agent computer owner or admin may set up the agent computer's own instead. `gws_pull_token` says which case this is: when there is no project yet and one is needed, or when someone asks to set up or add a Google Cloud project for Google Workspace, walk the person through it with the `google-app-setup` skill, one step per message, and show the card at the step it says. The person does every step in Google Cloud themselves. Never ask for the Client secret in a chat message.";

const GOOGLE_ADS_LANE_NOTE =
  "The Google Ads connection belongs to THE AGENT: a Google account signed in through the agent computer's own Google Cloud project (its OAuth client, under Google Cloud projects in Settings → Keychain; call it that, never a \"Google app\"). When the agent computer has no project yet, walk the person through setting one up with the `google-ads-setup` skill, one step per message, and show the connect card (`request_connection`, lane 'google-ads') at the step it says; with a project saved, connecting is one Google sign-in: show the card straight away, together with the link that turns the Google Ads API on in that project (the tool's needs_auth message gives it), since a project set up for another Google agent often has it off. When several projects are saved, ask the person to choose one on the card and follow its API link. The agent's Connections tab works too. Only an agent computer owner/admin adds the project in the cloud, and only an agent computer owner/admin or the agent's owner connects it; the tools report needs_auth until then. Never ask for the Client secret in a chat message.";

const GOOGLE_ANALYTICS_LANE_NOTE =
  "The Google Analytics & Search Console connection belongs to THE AGENT: a Google account signed in through the agent computer's own Google Cloud project (its OAuth client, under Google Cloud projects in Settings → Keychain; call it that, never a \"Google app\"), read-only (GA4 reports and Search Console search data; nothing is changed). When the agent computer has no project yet, walk the person through setting one up with the `google-app-setup` skill, one step per message, and show the connect card (`request_connection`, lane 'google-analytics') at the step it says; with a project saved, connecting is one Google sign-in, with both permissions on Google's consent screen left ticked: show the card straight away, together with the link that turns the Google Analytics Admin, Google Analytics Data and Search Console APIs on in that project (the tool's needs_auth message gives it), since a project set up for another Google agent often has them off. When several projects are saved, ask the person to choose one on the card and follow its API link. The agent's Connections tab works too. The account that signs in needs access to the GA4 properties (Viewer) and Search Console sites the agent reads. Only an agent computer owner/admin adds the project in the cloud, and only an agent computer owner/admin or the agent's owner connects it; the tools report needs_auth until then. Never ask for the Client secret in a chat message.";

const LINKEDIN_LANE_NOTE =
  "The LinkedIn connection belongs to THE AGENT: the person who signs in is the profile it posts on (LinkedIn's \"Sign in with LinkedIn\" consent, no keys to paste). Show the connect card in chat with `request_connection` (lane 'linkedin'), or use the agent's Connections tab. LinkedIn signs apps out after 60 days, so the person reconnects (one click) when the sign-in expires.";

const YOUTUBE_LANE_NOTE =
  "The YouTube connection belongs to THE AGENT: the Google account (and, for a brand account, the channel) chosen when signing in is the channel it runs (Google's consent screen, no keys to paste). Show the connect card in chat with `request_connection` (lane 'youtube'), or use the agent's Connections tab. A Google account without a YouTube channel can't connect until the person creates one at youtube.com.";

const TIKTOK_LANE_NOTE =
  "The TikTok connection belongs to THE AGENT: the TikTok account that signs in is the account it posts to (TikTok's own sign-in screen, no keys to paste). Show the connect card in chat with `request_connection` (lane 'tiktok'), or use the agent's Connections tab. If TikTok asks which permissions to allow, all of them must stay on.";

const MF_EXPENSE_LANE_NOTE =
  "The Money Forward クラウド経費 connection belongs to THE AGENT: the customer registers their own API app in Cloud Expense (個人設定 → 基本設定 → API連携), pastes its Client ID and Client Secret on the card, then signs in with the Money Forward account whose expenses the agent handles — the agent acts as that person, with their role. Show the card in chat with `request_connection` (lane 'mf-expense'), or use the agent's Connections tab — never ask for the keys in a chat message. Not the same as the Money Forward クラウド会計 MCP connection.";

const SLACK_LANE_NOTE =
  "The Slack connection belongs to THE AGENT: it works in Slack as the person who connects it (search, read, and post under their name). Show the connect card in chat with `request_connection` (lane 'slack'), or use the agent's Connections tab; the first connect on an agent computer asks for a Slack App Configuration token, which the card explains how to get. Not the same as putting the agent in Slack as a bot people message — that is `request_channel`.";

const LINE_LANE_NOTE =
  "The LINE connection belongs to THE AGENT: the LINE Official Account it runs, through that account's Messaging API channel. Connecting it also connects the agent's LINE channel, so people who message the account reach the agent. Show the connect card in chat with `request_connection` (lane 'line'), or use the agent's Connections tab: a member pastes the channel's Channel secret and a channel access token from the LINE Developers Console (the account is created in the LINE Official Account Manager, Settings → Messaging API) and picks who may chat. Never ask for the values in a chat message.";

export const TOOL_AUTH_REQUIREMENTS: Record<string, ToolAuthRequirement> = {
  gemini_url_context: {
    kind: "secret",
    requiredSecrets: [{ keys: ["GEMINI_API_KEY", "GOOGLE_GENERATIVE_AI_API_KEY"] }],
    note: "Needs the GEMINI_API_KEY runtime secret (Settings → Runtime secrets).",
  },
  gpt_ocr: {
    kind: "secret",
    requiredSecrets: [{ keys: ["OPENAI_API_KEY"] }],
    note: "Needs the OPENAI_API_KEY runtime secret (Settings → Runtime secrets), unless the agent runs on a codex/* model with a connected ChatGPT subscription — that pays for OCR first, with the key as fallback.",
  },
  zengin_ocr: {
    kind: "secret",
    requiredSecrets: [{ keys: ["OPENAI_API_KEY"] }],
    note: "Needs the OPENAI_API_KEY runtime secret (Settings → Runtime secrets), unless the agent runs on a codex/* model with a connected ChatGPT subscription — that pays for OCR first, with the key as fallback.",
  },
  brave_web_search: {
    kind: "secret",
    requiredSecrets: [{ keys: ["BRAVE_SEARCH_API_KEY"] }],
    note: "Needs the BRAVE_SEARCH_API_KEY runtime secret (Settings → Runtime secrets).",
  },
  text_to_speech: {
    kind: "secret",
    requiredSecrets: [{ keys: ["OPENAI_API_KEY"] }],
    note: "Needs the OPENAI_API_KEY runtime secret (Settings → Runtime secrets); billed per audio minute.",
  },
  transcribe_meeting: {
    kind: "secret",
    requiredSecrets: [{ keys: ["ELEVENLABS_API_KEY"] }],
    note: "Needs the ELEVENLABS_API_KEY runtime secret (Settings → Keychain); billed per audio hour by ElevenLabs.",
  },
  voice_generate: {
    kind: "secret",
    requiredSecrets: [{ keys: ["ELEVENLABS_API_KEY"] }],
    note: "Needs the ELEVENLABS_API_KEY runtime secret (Settings → Keychain), allowed to use Text to Speech; billed per character by ElevenLabs.",
  },
  voice_list: {
    kind: "secret",
    requiredSecrets: [{ keys: ["ELEVENLABS_API_KEY"] }],
    note: "Needs the ELEVENLABS_API_KEY runtime secret (Settings → Keychain), allowed to read Voices.",
  },
  music_generate: {
    kind: "secret",
    requiredSecrets: [{ keys: ["ELEVENLABS_API_KEY"] }],
    note: "Needs the ELEVENLABS_API_KEY runtime secret (Settings → Keychain) of a paid ElevenLabs plan, allowed to use Music; billed per minute of music by ElevenLabs.",
  },
  video_generate: {
    kind: "secret",
    requiredSecrets: [{ keys: ["BYTEPLUS_API_KEY"] }],
    note: "Needs the BYTEPLUS_API_KEY key (Settings → Keychain) of a BytePlus account with Seedance 2.5 activated; billed by BytePlus by video length and resolution.",
  },
  // The three Exa tools take either the key connected to THIS agent
  // (`EXA_API_KEY__<SLUG>`, the "Exa" card on the agent's page) or the
  // workspace-wide `EXA_API_KEY` — hence the any-of key group. The callers'
  // `hasSecret` closures check the per-agent name first (see
  // `agentScopedSecretKey`), so an agent with its own key raises no warning
  // even when the workspace has none.
  exa_web_search: {
    kind: "secret",
    requiredSecrets: [{ keys: ["EXA_API_KEY"] }],
    note: "Needs an Exa API key: either one connected to this agent alone (the \"Exa\" card on the agent's page) or the agent computer-wide EXA_API_KEY (Settings → Keychain), if this agent may use it.",
  },
  // The RESEARCH pair (deliberately not `exa_web_search`, mirroring the
  // control-plane registry's `exa` lane) also carries the lane marker: it
  // stays `kind: "secret"` — the standing-note / live-check loops filter on
  // kind first, so this only feeds `connectionLaneIdsForTools` (the in-chat
  // connect card's auto-attach).
  exa_get_contents: {
    kind: "secret",
    lane: "exa",
    requiredSecrets: [{ keys: ["EXA_API_KEY"] }],
    note: "Needs an Exa API key: either one connected to this agent alone (the \"Exa\" card on the agent's page, or the in-chat connect card via `request_connection`, lane 'exa') or the agent computer-wide EXA_API_KEY (Settings → Keychain), if this agent may use it.",
  },
  exa_agent_run: {
    kind: "secret",
    lane: "exa",
    requiredSecrets: [{ keys: ["EXA_API_KEY"] }],
    note: "Needs an Exa API key: either one connected to this agent alone (the \"Exa\" card on the agent's page, or the in-chat connect card via `request_connection`, lane 'exa') or the agent computer-wide EXA_API_KEY (Settings → Keychain), if this agent may use it.",
  },
  funfo_pos_daily_sales: {
    kind: "connection",
    lane: "funfo-pos",
    note: "The funfo POS connection belongs to THE AGENT — show the connect card in chat with `request_connection` (lane 'funfo-pos') or use the agent's Connections tab; the organization's POS clientId/clientSecret go into that card's secure form, never into a chat message. Until it is connected, the agent should ask the user for the day's POS totals instead.",
  },
  gbp_list_locations: {
    kind: "connection",
    lane: "gbp",
    authFlowTools: GBP_AUTH_FLOW,
    note: GBP_CONNECTION_NOTE,
  },
  gbp_list_reviews: {
    kind: "connection",
    lane: "gbp",
    authFlowTools: GBP_AUTH_FLOW,
    note: GBP_CONNECTION_NOTE,
  },
  gbp_reply_review: {
    kind: "connection",
    lane: "gbp",
    authFlowTools: GBP_AUTH_FLOW,
    note: GBP_CONNECTION_NOTE,
  },
  gbp_performance: {
    kind: "connection",
    lane: "gbp",
    authFlowTools: GBP_AUTH_FLOW,
    note: GBP_CONNECTION_NOTE,
  },
  gbp_posts: {
    kind: "connection",
    lane: "gbp",
    authFlowTools: GBP_AUTH_FLOW,
    note: GBP_CONNECTION_NOTE,
  },
  gbp_post: {
    kind: "connection",
    lane: "gbp",
    authFlowTools: GBP_AUTH_FLOW,
    note: GBP_CONNECTION_NOTE,
  },
  gbp_listing: {
    kind: "connection",
    lane: "gbp",
    authFlowTools: GBP_AUTH_FLOW,
    note: GBP_CONNECTION_NOTE,
  },
  gbp_update_listing: {
    kind: "connection",
    lane: "gbp",
    authFlowTools: GBP_AUTH_FLOW,
    note: GBP_CONNECTION_NOTE,
  },
  gbp_photos: {
    kind: "connection",
    lane: "gbp",
    authFlowTools: GBP_AUTH_FLOW,
    note: GBP_CONNECTION_NOTE,
  },
  gbp_add_photo: {
    kind: "connection",
    lane: "gbp",
    authFlowTools: GBP_AUTH_FLOW,
    note: GBP_CONNECTION_NOTE,
  },
  gbp_delete: {
    kind: "connection",
    lane: "gbp",
    authFlowTools: GBP_AUTH_FLOW,
    note: GBP_CONNECTION_NOTE,
  },
  freee_receipt_upload: {
    kind: "connection",
    lane: "freee",
    note: "The freee (receipts) connection belongs to THE AGENT — show the connect card in chat with `request_connection` (lane 'freee'), or use the agent's Connections tab. Uploads fail until it is connected.",
  },
  // Secret-kind with a lane marker, the exa-research pattern: the credential
  // is either the org connected to THIS agent (`SFDX_AUTH_URL__<SLUG>`, the
  // "Salesforce" card on its page) or the workspace-wide `SFDX_AUTH_URL`
  // fallback — hence the any-of key group, with the caller's `hasSecret`
  // closure checking the per-agent name first (`isSecretSetForAgent`). The
  // lane marker feeds `connectionLaneIdsForTools` so the in-chat connect card
  // auto-attaches.
  sf_pull_auth: {
    kind: "secret",
    lane: "salesforce",
    requiredSecrets: [{ keys: ["SFDX_AUTH_URL"] }],
    note: "Needs a Salesforce auth URL: either one connected to this agent alone (the \"Salesforce\" card on the agent's page, or the in-chat connect card via `request_connection`, lane 'salesforce') or the agent computer-wide SFDX_AUTH_URL (Settings → Keychain), which an owner or admin must approve this agent for. The user produces it by running `sf org login web --alias agent-os` then `sf org auth show-sfdx-auth-url --target-org agent-os` on their own computer. `sf` CLI commands fail with authentication errors until one is set and `sf_pull_auth` has been called.",
  },
  // Same posture as sf_pull_auth: the IAM access key connected to THIS agent
  // (`AWS_ACCESS_KEY_ID__<SLUG>` + `AWS_SECRET_ACCESS_KEY__<SLUG>`, the "AWS"
  // card) or the workspace-wide pair. Both halves are required; the region is
  // optional and so not listed.
  aws_pull_auth: {
    kind: "secret",
    lane: "aws",
    requiredSecrets: [{ keys: ["AWS_ACCESS_KEY_ID"] }, { keys: ["AWS_SECRET_ACCESS_KEY"] }],
    note: "Needs an AWS access key: either one connected to this agent alone (the \"AWS\" card on the agent's page, or the in-chat connect card via `request_connection`, lane 'aws') or the agent computer-wide AWS_ACCESS_KEY_ID + AWS_SECRET_ACCESS_KEY (Settings → Keychain), which an owner or admin must approve this agent for. Use a dedicated IAM user with only the permissions the agent needs. `aws` CLI commands fail with authentication errors until one is set and `aws_pull_auth` has been called.",
  },
  // Same posture as aws_pull_auth, one token each: the token connected to
  // THIS agent (`<KEY>__<SLUG>`, the "Supabase" / "Vercel" card) or the
  // agent computer-wide one (tools/cli-token-auth.ts).
  supabase_pull_auth: {
    kind: "secret",
    lane: "supabase",
    requiredSecrets: [{ keys: ["SUPABASE_ACCESS_TOKEN"] }],
    note: "Needs a Supabase personal access token: either one connected to this agent alone (the \"Supabase\" card on the agent's page, or the in-chat connect card via `request_connection`, lane 'supabase') or the agent computer-wide SUPABASE_ACCESS_TOKEN (Settings → Keychain), which an owner or admin must approve this agent for. `supabase` CLI commands that reach a Supabase account fail until one is set and `supabase_pull_auth` has been called.",
  },
  vercel_pull_auth: {
    kind: "secret",
    lane: "vercel",
    requiredSecrets: [{ keys: ["VERCEL_TOKEN"] }],
    note: "Needs a Vercel token: either one connected to this agent alone (the \"Vercel\" card on the agent's page, or the in-chat connect card via `request_connection`, lane 'vercel') or the agent computer-wide VERCEL_TOKEN (Settings → Keychain), which an owner or admin must approve this agent for. `vercel` CLI commands fail with authentication errors until one is set and `vercel_pull_auth` has been called.",
  },
  cloudflare_pull_auth: {
    kind: "secret",
    lane: "cloudflare",
    requiredSecrets: [{ keys: ["CLOUDFLARE_API_TOKEN"] }],
    note: "Needs a Cloudflare API token: either one connected to this agent alone (the \"Cloudflare\" card on the agent's page, or the in-chat connect card via `request_connection`, lane 'cloudflare') or the agent computer-wide CLOUDFLARE_API_TOKEN (Settings → Keychain), which an owner or admin must approve this agent for. `wrangler` commands that reach a Cloudflare account fail with authentication errors until one is set and `cloudflare_pull_auth` has been called.",
  },
  gws_pull_token: {
    kind: "connection",
    lane: "gws",
    note: GOOGLE_WORKSPACE_LANE_NOTE,
  },
  google_ads_list_accounts: {
    kind: "connection",
    lane: "google-ads",
    note: GOOGLE_ADS_LANE_NOTE,
  },
  google_ads_query: {
    kind: "connection",
    lane: "google-ads",
    note: GOOGLE_ADS_LANE_NOTE,
  },
  google_ads_preview_changes: {
    kind: "connection",
    lane: "google-ads",
    note: GOOGLE_ADS_LANE_NOTE,
  },
  google_ads_apply_changes: {
    kind: "connection",
    lane: "google-ads",
    note: GOOGLE_ADS_LANE_NOTE,
  },
  github_pull_token: {
    kind: "connection",
    lane: "github",
    note: "The GitHub connection belongs to THE AGENT — show the connect card in chat with `request_connection` (lane 'github'), or use the agent's Connections tab. `gh` and `git` commands fail with authentication errors until it is connected.",
  },
  claude_code_pull_token: {
    kind: "connection",
    lane: "claude-code",
    note: "The Claude Code connection belongs to THE AGENT — the user connects on the connect card, which walks them through it (show it in chat with `request_connection`, lane 'claude-code', or use the agent's Connections tab). Never ask for a token or a sign-in code in a chat message. `claude` commands fail with authentication errors until it is connected.",
  },
  lark_auth_setup: {
    kind: "connection",
    lane: "lark",
    note: "Needs the Lark integration installed on this agent computer (Settings → Integrations). The Lark connection belongs to THE AGENT: the user authorizes via QR in the target agent's own chat — `request_connection` (lane 'lark') shows the connect card there, or the agent walks its own lark_auth_setup flow; codes/QR shown anywhere else (e.g. an assessment thread) are not usable.",
  },
  lark_auth_confirm: {
    kind: "connection",
    lane: "lark",
    note: "Needs the Lark integration installed on this agent computer (Settings → Integrations). The Lark connection belongs to THE AGENT: the user authorizes via QR in the target agent's own chat — `request_connection` (lane 'lark') shows the connect card there, or the agent walks its own lark_auth_setup flow; codes/QR shown anywhere else (e.g. an assessment thread) are not usable.",
  },
  // The `slack` lane: the agent signed in to a person's own Slack
  // (slack-access.ts). Every slack_* tool rides the one connection.
  ...Object.fromEntries(
    [
      "slack_search_messages",
      "slack_list_conversations",
      "slack_read_messages",
      "slack_find_user",
      "slack_post_message",
    ].map((toolId) => [
      toolId,
      {
        kind: "connection",
        lane: "slack",
        note: SLACK_LANE_NOTE,
      } satisfies ToolAuthRequirement,
    ]),
  ),
  // The `mf-expense` lane: the person who signed in on the agent's Cloud
  // Expense card, through the customer's own app (tools/mf-expense.ts).
  ...Object.fromEntries(
    [
      "mf_expense_offices",
      "mf_expense_masters",
      "mf_expense_expenses",
      "mf_expense_reports",
      "mf_expense_journals",
      "mf_expense_receipt_file",
      "mf_expense_add_expense",
      "mf_expense_update_expense",
      "mf_expense_delete_expense",
      "mf_expense_upload_receipts",
      "mf_expense_review_report",
    ].map((toolId) => [
      toolId,
      {
        kind: "connection",
        lane: "mf-expense",
        note: MF_EXPENSE_LANE_NOTE,
      } satisfies ToolAuthRequirement,
    ]),
  ),
  // The `linkedin` lane: the person who signed in to the agent's LinkedIn
  // card (tools/linkedin.ts). Every linkedin_* tool posts as them.
  ...Object.fromEntries(
    ["linkedin_account", "linkedin_post", "linkedin_edit_post", "linkedin_delete_post", "linkedin_my_posts"].map(
      (toolId) => [
        toolId,
        {
          kind: "connection",
          lane: "linkedin",
          note: LINKEDIN_LANE_NOTE,
        } satisfies ToolAuthRequirement,
      ],
    ),
  ),
  // The `youtube` lane: the channel chosen on the agent's YouTube card
  // (tools/youtube.ts). Every youtube_* tool acts on it.
  ...Object.fromEntries(
    [
      "youtube_channel",
      "youtube_videos",
      "youtube_upload",
      "youtube_update_video",
      "youtube_delete_video",
      "youtube_comments",
      "youtube_comment_reply",
      "youtube_comment_moderate",
      "youtube_analytics",
    ].map((toolId) => [
      toolId,
      {
        kind: "connection",
        lane: "youtube",
        note: YOUTUBE_LANE_NOTE,
      } satisfies ToolAuthRequirement,
    ]),
  ),
  // The `google-analytics` lane: the Google account signed in on the agent's
  // Google Analytics & Search Console card, through the agent computer's own
  // Google app (tools/google-analytics.ts). Read-only.
  ...Object.fromEntries(
    [
      "google_analytics_properties",
      "google_analytics_property",
      "google_analytics_fields",
      "google_analytics_report",
      "google_analytics_realtime",
      "search_console_sites",
      "search_console_performance",
      "search_console_inspect_url",
      "search_console_sitemaps",
    ].map((toolId) => [
      toolId,
      {
        kind: "connection",
        lane: "google-analytics",
        note: GOOGLE_ANALYTICS_LANE_NOTE,
      } satisfies ToolAuthRequirement,
    ]),
  ),
  // The `tiktok` lane: the account that signed in on the agent's TikTok card
  // (tools/tiktok.ts). Every tiktok_* tool acts on it.
  ...Object.fromEntries(
    ["tiktok_account", "tiktok_videos", "tiktok_post", "tiktok_draft", "tiktok_post_status"].map((toolId) => [
      toolId,
      {
        kind: "connection",
        lane: "tiktok",
        note: TIKTOK_LANE_NOTE,
      } satisfies ToolAuthRequirement,
    ]),
  ),
  // The `line` lane: the agent's own LINE channel (line-register.ts). Every
  // line_* tool acts on the Official Account that channel belongs to.
  ...Object.fromEntries(
    ["line_followers", "line_push", "line_notify", "line_rich_menu", "line_stats", "line_reply_buttons"].map(
      (toolId) => [
        toolId,
        {
          kind: "connection",
          lane: "line",
          note: LINE_LANE_NOTE,
        } satisfies ToolAuthRequirement,
      ],
    ),
  ),
  // The `x` lane: the agent's own X developer app (tools/x-api.ts). Every x_*
  // tool rides the same four keys, and there is no agent-computer-wide key.
  ...Object.fromEntries(
    ["x_account", "x_post", "x_delete_post", "x_mentions", "x_my_posts", "x_dms", "x_dm_send"].map((toolId) => [
      toolId,
      {
        kind: "connection",
        lane: "x",
        note: X_LANE_NOTE,
      } satisfies ToolAuthRequirement,
    ]),
  ),
  // The `facebook` lane: the agent's own Page through the customer's Meta app
  // (tools/facebook-api.ts). Every facebook_* tool acts as that one Page.
  ...Object.fromEntries(
    [
      "facebook_page",
      "facebook_post",
      "facebook_delete_post",
      "facebook_posts",
      "facebook_comments",
      "facebook_comment_reply",
      "facebook_page_update",
    ].map((toolId) => [
      toolId,
      {
        kind: "connection",
        lane: "facebook",
        note: FACEBOOK_LANE_NOTE,
      } satisfies ToolAuthRequirement,
    ]),
  ),
  // The `instagram` lane: the agent's own Instagram professional account
  // through the customer's Meta app (tools/instagram-api.ts).
  ...Object.fromEntries(
    [
      "instagram_account",
      "instagram_post",
      "instagram_posts",
      "instagram_comments",
      "instagram_comment_reply",
      "instagram_comment_hide",
      "instagram_messages",
      "instagram_message_send",
    ].map((toolId) => [
      toolId,
      {
        kind: "connection",
        lane: "instagram",
        note: INSTAGRAM_LANE_NOTE,
      } satisfies ToolAuthRequirement,
    ]),
  ),
  // The `meta-ads` lane: the agent's own token for Meta's ads server
  // (tools/meta-ads.ts). This one tool marks the lane; Meta's own tools
  // arrive per turn as meta_ads_* and are never listed in tool_names.
  meta_ads_connection: {
    kind: "connection",
    lane: "meta-ads",
    note: META_ADS_LANE_NOTE,
  } satisfies ToolAuthRequirement,
};

/** Catalog-facing projection of a tool's auth requirement (absent = none). */
export type ToolAuthMetadata = {
  requiresAuth: ToolAuthKind;
  /** kind "connection": the per-agent lane the tool depends on. */
  lane?: ConnectionLaneId;
  requiredSecrets?: string[][];
  authNote: string;
};

export function toolAuthMetadata(toolId: string): ToolAuthMetadata | null {
  const req = TOOL_AUTH_REQUIREMENTS[toolId];
  if (!req) return null;
  return {
    requiresAuth: req.kind,
    ...(req.lane ? { lane: req.lane } : {}),
    ...(req.requiredSecrets
      ? { requiredSecrets: req.requiredSecrets.map((s) => [...s.keys]) }
      : {}),
    authNote: req.note,
  };
}

/**
 * Pure auth-warning derivation for a tool list (the secret/oauth/cli lanes;
 * MCP clients are checked separately — they need IO). `hasSecret` reports
 * whether a runtime secret key is currently set (callers pass a process.env
 * lookup — the exact view the tools themselves read at run time).
 *
 * Non-blocking by design: warnings tell the creating agent what is still
 * missing and the exact next step; the save has already succeeded.
 */
export function authWarningsForToolNames(
  toolNames: readonly string[],
  hasSecret: (key: string) => boolean,
): string[] {
  const attached = new Set(toolNames);
  const warnings: string[] = [];

  // Missing runtime secrets, deduped per key-group across tools.
  const missingByGroup = new Map<string, string[]>(); // group label → tool ids
  for (const toolId of attached) {
    const req = TOOL_AUTH_REQUIREMENTS[toolId];
    if (!req?.requiredSecrets) continue;
    for (const secret of req.requiredSecrets) {
      if (secret.keys.some((key) => hasSecret(key))) continue;
      const label = secret.keys.join(" or ");
      const tools = missingByGroup.get(label) ?? [];
      tools.push(toolId);
      missingByGroup.set(label, tools);
    }
  }
  for (const [label, tools] of missingByGroup) {
    warnings.push(
      `${tools.join(", ")} need${tools.length === 1 ? "s" : ""} the ${label} runtime secret, which is not set — add it in Settings → Runtime secrets or the tool${tools.length === 1 ? "" : "s"} will fail at run time.`,
    );
  }

  // OAuth-flow completeness: a per-member OAuth tool without its in-chat auth
  // companions leaves users with no way to connect from the conversation.
  const flowChecked = new Set<string>();
  for (const toolId of attached) {
    const req = TOOL_AUTH_REQUIREMENTS[toolId];
    if (!req?.authFlowTools) continue;
    const missing = req.authFlowTools.filter((id) => !attached.has(id));
    if (missing.length === 0) continue;
    const key = missing.join(",");
    if (flowChecked.has(key)) continue;
    flowChecked.add(key);
    warnings.push(
      `${toolId} is attached without its authorization flow tools (${missing.join(", ")}) — add them so users can connect from chat. ${req.note}`,
    );
  }

  // Standing per-lane notes (once per lane) for connections that can't be
  // verified runtime-locally — lanes WITHOUT a token-mint path (funfo-pos: a
  // paste-credential lane with no cheap liveness probe; lark: volume state).
  // Lanes WITH a token path are LIVE-checked per agent instead — see
  // `connectionChecks` + the agent-admin auth check.
  const notedLanes = new Set<ConnectionLaneId>();
  for (const toolId of attached) {
    const req = TOOL_AUTH_REQUIREMENTS[toolId];
    if (req?.kind !== "connection" || !req.lane) continue;
    if (LANE_TOKEN_PATHS[req.lane]) continue;
    if (RUNTIME_LOCAL_LANES.has(req.lane)) continue;
    if (notedLanes.has(req.lane)) continue;
    notedLanes.add(req.lane);
    warnings.push(`${toolId}: ${req.note}`);
  }

  return warnings;
}

/**
 * Every connection lane a tool list implies — ANY requirement carrying a
 * `lane` marker counts, whatever its `kind` (the exa research tools are
 * `secret`-kind but still have a per-agent connect card). Deduped, and never
 * `browser-credential`: website sign-ins have their own in-chat card
 * (`browser_request_signin`), not the lane card. Drives the auto-attach of
 * `request_connection` (agents.ts) — an agent with at least one lane gets the
 * in-chat connect card tool without a `tool_names` entry.
 */
export function connectionLaneIdsForTools(
  toolNames: readonly string[] | null | undefined,
): ConnectionLaneId[] {
  const lanes: ConnectionLaneId[] = [];
  for (const toolId of toolNames ?? []) {
    const lane = TOOL_AUTH_REQUIREMENTS[toolId]?.lane;
    if (!lane || lane === "browser-credential" || lanes.includes(lane)) continue;
    lanes.push(lane);
  }
  return lanes;
}

/** One live per-agent connection check to run (docs/plans/connection-lanes.md). */
export type ConnectionCheck = {
  lane: ConnectionLaneId;
  /** Human label for warning text ("Google Workspace", "freee", …). */
  label: string;
  /** Control-plane token mint path — the exact call the tools make at run time. */
  tokenPath: string;
  /** The attached tool ids that depend on this connection (for warning text). */
  toolIds: string[];
  /** The requirement's standing "what to do" note. */
  note: string;
};

/**
 * Which live-probeable per-agent connections a tool list depends on — every
 * `connection` lane with a token-mint path (gbp / freee / gws today). The
 * caller probes each `tokenPath` with the agent's slug: 404 ⇒ the agent has
 * no connection (warn with `note`), 409 ⇒ needs reconnect, 200 ⇒ fine
 * (possibly via the legacy member fallback — which is exactly what the tools
 * will use).
 */
export function connectionChecks(toolNames: readonly string[]): ConnectionCheck[] {
  const byLane = new Map<ConnectionLaneId, ConnectionCheck>();
  for (const toolId of toolNames) {
    const req = TOOL_AUTH_REQUIREMENTS[toolId];
    if (req?.kind !== "connection" || !req.lane) continue;
    const tokenPath = LANE_TOKEN_PATHS[req.lane];
    if (!tokenPath) continue;
    const existing = byLane.get(req.lane);
    if (existing) {
      existing.toolIds.push(toolId);
      continue;
    }
    byLane.set(req.lane, {
      lane: req.lane,
      label: LANE_LABELS[req.lane],
      tokenPath,
      toolIds: [toolId],
      note: req.note,
    });
  }
  return [...byLane.values()];
}

/** The MCP-client subset an auth check needs (mirrors /admin/editor/tools). */
export type McpClientAuthView = {
  id: string;
  name?: string;
  servers?: Record<string, { auth?: { kind?: string; ref?: string } } | undefined>;
};

/**
 * Warnings for attached MCP clients whose OAuth connection is not currently
 * usable. `mintToken(ref)` attempts the same control-plane token pull the live
 * MCP path performs (`POST /api/runtime/mcp-oauth/token`) — a client that is
 * `pending` consent or disconnected fails that mint, which is exactly the
 * run-time failure the warning predicts. Best-effort: mint errors become
 * warnings, never save failures.
 */
export async function authWarningsForMcpClients(
  attachedIds: readonly string[],
  clients: readonly McpClientAuthView[],
  mintToken: (ref: string) => Promise<void>,
): Promise<string[]> {
  const warnings: string[] = [];
  const byId = new Map(clients.map((client) => [client.id, client]));
  for (const id of attachedIds) {
    const client = byId.get(id);
    if (!client?.servers) continue;
    for (const [serverName, server] of Object.entries(client.servers)) {
      const auth = server?.auth;
      if (auth?.kind !== "oauth" || !auth.ref) continue;
      try {
        await mintToken(auth.ref);
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        warnings.push(
          `MCP client '${client.name ?? id}' (server '${serverName}') is not connected (${reason}) — finish or redo its authorization in Settings → the agent's Connections tab. Its tools will fail until then.`,
        );
      }
    }
  }
  return warnings;
}
