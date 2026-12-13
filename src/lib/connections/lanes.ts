import {
  getSpecialistTemplate,
  specialistTemplateForAgentSlug,
} from "@/lib/specialists/templates";

/**
 * The connection-lane registry — the single source of truth for every
 * per-agent authorization requirement (docs/plans/connection-lanes.md).
 *
 * A LANE is one "this agent needs an external account" requirement: derived
 * from the agent's attached tools, managed through
 * `/api/admin/tenants/{id}/connections/{lane}` (handlers in
 * `src/lib/connections/handlers.ts`), rendered as one ConnectionsChecklist
 * row. The requirement is DERIVED FROM TOOLS, never declared on the agent row
 * — an agent that carries `gbp_*` tools needs a Google connection no matter
 * how it was created (template-seeded, hand-built, or spawned by the admin
 * agent via `agent_create`), and the need self-heals when the tools are
 * removed.
 *
 * Client-safe: imported by chat surfaces and the Connections tab as well as
 * the server route. Keep it pure data + functions — no React, no server-only
 * imports.
 *
 * To add a provider, follow "Adding a provider" in the plan doc — the registry
 * entry here plus a handler is most of it; the checklist, routes, hooks and
 * badge all iterate this list.
 */

/** Lanes whose connect flow is the shared web-OAuth popup card. */
export const OAUTH_POPUP_LANE_IDS = [
  "gbp",
  "freee",
  "gws",
  "github",
  "google-ads",
  "google-analytics",
  "linkedin",
  "youtube",
  "tiktok",
] as const;
export type OauthPopupLaneId = (typeof OAUTH_POPUP_LANE_IDS)[number];

export type ConnectionLaneId =
  | OauthPopupLaneId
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
  | "slack"
  | "x"
  | "facebook"
  | "instagram"
  | "meta-ads"
  | "mf-expense"
  | "line";

/**
 * `app-install` (slack): the agent's own app is minted in the user's workspace
 * from an App Configuration token pasted once per agent computer (or agent),
 * then the person approves its install in a new tab.
 */
export type ConnectionLaneFlow = "oauth-popup" | "credential-paste" | "device-qr" | "app-install";

/**
 * Copy + popup contract for an oauth-popup lane's connect card
 * (`MemberOAuthConnectionCard`). All strings are i18n keys run through `t()`.
 */
export type OauthCardCopy = {
  /** postMessage type the OAuth callback popup fires on completion. */
  popupMessageType: string;
  title: string;
  description: string;
  reconnectDescription: string;
  connectLabel: string;
  reconnectLabel: string;
  connectedLabel: string;
  connectedDescription: string;
  /**
   * Consent presets the card lets the person choose between, keyed by the
   * lane's scope-set names (`scope` in the connect POST). The card renders
   * only the ones the status reports as `availablePresets`, so a lane whose
   * second app isn't registered shows no chooser at all.
   */
  presets?: readonly OauthCardPreset[];
  /**
   * The preset a card starts on when neither the connection nor the agent's
   * template names one. Unset ⇒ the first preset offered. Lets the chooser
   * list its presets in their own order (github: narrowest first) without
   * moving every agent that declares nothing onto the narrowest one.
   */
  defaultPreset?: string;
  /**
   * Card copy for an agent whose TEMPLATE declares a narrower consent preset
   * (the status's `defaultScope`) that the card doesn't offer as a choice —
   * gws's `calendar-docs`: Google Calendar & Docs Gina's card must not promise
   * Gmail and Drive. Keyed by the lane's scope-set names; a field left out
   * falls back to the lane's own copy. i18n keys.
   */
  scopeCopy?: Readonly<Record<string, OauthCardScopeCopy>>;
};

export type OauthCardScopeCopy = Partial<
  Pick<OauthCardCopy, "description" | "reconnectDescription" | "connectedDescription">
>;

/**
 * The lane copy an agent's card shows: the template preset's `scopeCopy` over
 * the lane's own. Only while the card offers no chooser — a chooser's
 * presets carry their own descriptions, and the person's pick may differ from
 * the template's.
 */
export function oauthCardCopyForScope<C extends OauthCardCopy>(
  copy: C,
  defaultScope: string | null | undefined,
  hasChooser: boolean,
): C {
  if (hasChooser || !defaultScope) return copy;
  const override = copy.scopeCopy?.[defaultScope];
  return override ? { ...copy, ...override } : copy;
}

export type OauthCardPreset = {
  id: string;
  /** i18n keys. */
  label: string;
  description: string;
  /** Short badge shown next to the connected account (i18n key). */
  badge: string;
  /** What happens after the connect button, shown under it while this preset is picked (i18n key). */
  nextStep?: string;
};

/**
 * The preset a connect card starts on: the connection's current preset (a
 * reconnect keeps what it had), else the agent's template-declared default,
 * else the lane's own default, else the first preset offered. `offered` is
 * the lane's presets already filtered to what the platform can serve, so a
 * workspace that registered only one app never starts on another.
 */
export function pickOauthPreset(
  offered: readonly OauthCardPreset[],
  status: { preset?: string | null; defaultScope?: string | null },
  laneDefault?: string | null,
): OauthCardPreset | null {
  for (const id of [status.preset, status.defaultScope, laneDefault]) {
    const hit = id ? offered.find((preset) => preset.id === id) : undefined;
    if (hit) return hit;
  }
  return offered[0] ?? null;
}

type ConnectionLaneBase = {
  /** Which attached tool names imply this lane (prefix/exact by convention). */
  matchesTool: (toolName: string) => boolean;
  /**
   * Brand shown as the checklist row title, the composer chip and the connect
   * card. English product name; surfaces render it through `t()`, so a brand
   * with a local name (Google Business Profile) gets a dictionary entry.
   */
  brand: string;
  /** Brand mark under /public; the row falls back to `brand` text without it. */
  logo?: string;
  /** i18n key — names what the connection UNLOCKS, not the auth mechanism. */
  subtitle?: string;
  /** Renders as a ConnectionsChecklist row. */
  checklistRow: boolean;
  /** True when part of the lane's setup is granted in chat: the checklist
   * splits the lane into two steps — the lane's own connect row, then the
   * uniform "Copy prompt" step (every chat-granting lane shares one name,
   * icon and copy set, owned by the checklist builder). The behavior half
   * (domain derivation, per-step done predicates, row bodies) is the lane's
   * entry in `CHAT_GRANT_ADAPTERS` (connections-checklist.tsx) — a
   * chat-granting provider sets this flag and adds that entry. */
  chatGrantStep?: boolean;
  /**
   * Disconnecting also deletes what the connection brought in: the payloads
   * of its tools in the agent's chats (docs/data-deletion.md). The composer
   * chip's Disconnect confirmation says so.
   */
  disconnectDeletesData?: boolean;
};

export type ConnectionLane = ConnectionLaneBase &
  (
    | { flow: "oauth-popup"; id: OauthPopupLaneId; oauthCard: OauthCardCopy }
    | {
        flow: "credential-paste" | "device-qr" | "app-install";
        id: ConnectionLaneId;
        oauthCard?: undefined;
      }
  );

/**
 * Registry order is render order in the checklist and the first-match order
 * of the legacy single-provider helpers — append new lanes rather than
 * reordering.
 */
export const CONNECTION_LANES: readonly ConnectionLane[] = [
  {
    id: "gbp",
    flow: "oauth-popup",
    matchesTool: (name) => name.startsWith("gbp_"),
    // Never plain "Google": gws signs in to Google too, and one agent can
    // carry both, so each brand names the product (two "Connect Google"
    // chips side by side were indistinguishable).
    brand: "Google Business Profile",
    logo: "/logo/google.jpg",
    subtitle: "Allow Google Business Profile access",
    checklistRow: true,
    oauthCard: {
      popupMessageType: "funfo:gbp-oauth",
      title: "Connect the Google account that manages this business",
      description:
        "To run this business's Google profile (reviews, posts, photos, details and performance), connect a Google account that is an owner or manager of its Business Profile.",
      reconnectDescription:
        "This agent's Google Business Profile connection needs attention. Reconnect so it can keep running the business profile.",
      connectLabel: "Connect Google Business Profile",
      reconnectLabel: "Reconnect Google Business Profile",
      connectedLabel: "Google Business Profile connected",
      connectedDescription:
        "This agent can run the connected Google account's Business Profile: reviews, posts, photos, details and performance.",
    },
  },
  {
    id: "freee",
    flow: "oauth-popup",
    matchesTool: (name) => name.startsWith("freee_"),
    brand: "freee",
    logo: "/logo/freee.png",
    subtitle: "Allow receipt uploads",
    checklistRow: true,
    oauthCard: {
      popupMessageType: "funfo:freee-oauth",
      title: "Connect a freee account for this agent",
      description:
        "Receipt uploads (領収書) use the freee account connected to this agent. Other freee data tools use the agent computer's freee connection.",
      reconnectDescription:
        "This agent's freee connection needs attention. Reconnect so it can upload receipts.",
      connectLabel: "Connect freee",
      reconnectLabel: "Reconnect freee",
      connectedLabel: "freee connected",
      connectedDescription:
        "This agent can upload receipts (領収書) to freee with the connected account.",
    },
  },
  {
    id: "gws",
    flow: "oauth-popup",
    matchesTool: (name) => name.startsWith("gws_"),
    brand: "Google Workspace",
    logo: "/logo/google.jpg",
    subtitle: "Allow Google Workspace access",
    checklistRow: true,
    oauthCard: {
      popupMessageType: "funfo:gws-oauth",
      title: "Connect the Google account this agent works as",
      description:
        "To work with Gmail, Calendar, Drive, Docs and Sheets, connect the Google Workspace account the agent should act on behalf of.",
      reconnectDescription:
        "This agent's Google Workspace connection needs attention. Reconnect so it can keep working with Gmail, Calendar and Drive.",
      connectLabel: "Connect Google Workspace",
      reconnectLabel: "Reconnect Google Workspace",
      connectedLabel: "Google Workspace connected",
      connectedDescription:
        "This agent works with the connected Google account's Gmail, Calendar, Drive and other Google Workspace apps.",
      // Google Calendar & Docs Gina's verified consent (gws-oauth.ts →
      // `calendar-docs`): no Gmail, and in Drive only its own files.
      scopeCopy: {
        "calendar-docs": {
          description:
            "To work with Calendar, Tasks, Docs, Sheets, Slides, Forms and Contacts, connect the Google account the agent should act on behalf of. It can't read your Gmail or browse your Drive.",
          reconnectDescription:
            "This agent's Google Workspace connection needs attention. Reconnect so it can keep working with Calendar, Docs and Sheets.",
          connectedDescription:
            "This agent works with the connected Google account's Calendar, Tasks, Docs, Sheets, Slides, Forms and Contacts. It can't read Gmail or browse Drive.",
        },
      },
    },
  },
  {
    id: "github",
    flow: "oauth-popup",
    // One tool marks the lane: `github_pull_token` writes the credential the
    // `gh` CLI and `git` read. All actual GitHub work is shell commands, so
    // there are no other `github_*` tool ids to match.
    matchesTool: (name) => name === "github_pull_token",
    brand: "GitHub",
    logo: "/logo/github.svg",
    subtitle: "Allow GitHub repository access",
    checklistRow: true,
    oauthCard: {
      popupMessageType: "funfo:github-oauth",
      title: "Connect the GitHub account this agent works as",
      description:
        "Connect the GitHub account this agent acts on behalf of, and choose how much it can reach.",
      reconnectDescription:
        "This agent's GitHub connection needs attention. Reconnect so it can keep working with repositories, issues and pull requests.",
      connectLabel: "Connect GitHub",
      reconnectLabel: "Reconnect GitHub",
      connectedLabel: "GitHub connected",
      connectedDescription:
        "This agent works with the connected GitHub account's repositories, issues, pull requests and Actions.",
      // Three presets, three GitHub apps (src/lib/connections/github-scope.ts),
      // narrowest first. `read` and `write` are real permission boundaries —
      // GitHub Apps whose permissions and installed repositories GitHub
      // enforces — not softer prompts, so the copy can promise "cannot".
      // An agent whose template names no preset still starts on `repo`.
      defaultPreset: "repo",
      presets: [
        {
          id: "read",
          label: "Read the repositories you pick",
          description:
            "Reads code, issues, pull requests and Actions in the repositories you pick on GitHub. It cannot change anything.",
          badge: "Read-only",
          nextStep: "You choose the repositories on GitHub.",
        },
        {
          id: "write",
          label: "Work in the repositories you pick",
          description:
            "Pushes, opens pull requests and comments, only in the repositories you pick on GitHub.",
          badge: "Read & write",
          nextStep: "You choose the repositories on GitHub.",
        },
        {
          id: "repo",
          label: "Full access",
          description:
            "Everything the connected account can see and change, in every repository and organization.",
          badge: "Full access",
        },
      ],
    },
  },
  {
    id: "funfo-pos",
    flow: "credential-paste",
    matchesTool: (name) => name.startsWith("funfo_pos_"),
    brand: "funfo POS",
    logo: "/logo/funfo.png",
    subtitle: "Allow POS sales checks",
    checklistRow: true,
  },
  {
    id: "lark",
    flow: "device-qr",
    // The setup tool marks the flow; the worker tools ride the same login.
    // The Lark SPECIALIST derives this lane like every other agent (its old
    // carve-out was removed 2026-08-19): connection state is ambient composer
    // chips now, and a specialist with no chip read as "nothing to connect".
    // Its own in-chat QR walkthrough (lark_auth_setup) still works alongside.
    matchesTool: (name) => name === "lark_auth_setup",
    brand: "Lark",
    logo: "/logo/lark.png",
    subtitle: "Allow Lark access",
    checklistRow: true,
    // The one-scan model (#273): the row's own QR binds the app; the user
    // sign-in + permission grant is asked for in chat, scoped to the job —
    // so the checklist shows it as its own "Copy prompt" step.
    chatGrantStep: true,
  },
  {
    id: "claude-code",
    flow: "credential-paste",
    // One tool marks the lane: `claude_code_pull_token` writes the credential
    // the `claude` CLI reads. All actual coding work is shell commands, so
    // there are no other claude_code_* tool ids to match.
    matchesTool: (name) => name === "claude_code_pull_token",
    brand: "Claude Code",
    logo: "/logo/claude.svg",
    subtitle: "Allow Claude Code to run on your Claude subscription",
    checklistRow: true,
  },
  {
    id: "exa",
    flow: "credential-paste",
    // Matched on the RESEARCH tools, deliberately NOT on `exa_web_search`.
    // Search alone is an optional backup for agents whose real job is
    // elsewhere (the Zengin specialist uses it to disambiguate a bank name,
    // and works fine with no Exa key at all) — a checklist row would read as
    // "setup incomplete" for something that never blocks it. An agent that
    // READS pages or asks Exa for cited answers is doing web research as its
    // job, and that is what wants a key (and a quota) of its own.
    matchesTool: (name) => name === "exa_get_contents" || name === "exa_agent_run",
    brand: "Exa",
    logo: "/logo/exa.svg",
    subtitle: "Give this agent its own web-research key",
    checklistRow: true,
  },
  {
    id: "salesforce",
    flow: "credential-paste",
    // One tool marks the lane: `sf_pull_auth` stages the credential the `sf`
    // CLI signs in with. All actual export work is shell commands, so there
    // are no other sf_* tool ids to match.
    matchesTool: (name) => name === "sf_pull_auth",
    brand: "Salesforce",
    subtitle: "Connect the Salesforce org this agent exports from",
    checklistRow: true,
  },
  {
    id: "aws",
    flow: "credential-paste",
    // One tool marks the lane, like `salesforce`: `aws_pull_auth` stages the
    // IAM access key the `aws` CLI signs requests with. Everything else is
    // shell commands.
    matchesTool: (name) => name === "aws_pull_auth",
    brand: "AWS",
    subtitle: "Connect the AWS account this agent works in",
    checklistRow: true,
  },
  {
    id: "supabase",
    flow: "credential-paste",
    // One tool marks each token lane, like `aws`: the pull tool stages the
    // token the CLI signs in with (cli-token-auth.ts); the rest is shell.
    matchesTool: (name) => name === "supabase_pull_auth",
    brand: "Supabase",
    logo: "/logo/supabase.svg",
    subtitle: "Connect the Supabase account this agent works in",
    checklistRow: true,
  },
  {
    id: "vercel",
    flow: "credential-paste",
    matchesTool: (name) => name === "vercel_pull_auth",
    brand: "Vercel",
    logo: "/logo/vercel.svg",
    subtitle: "Connect the Vercel account this agent deploys with",
    checklistRow: true,
  },
  {
    id: "cloudflare",
    flow: "credential-paste",
    matchesTool: (name) => name === "cloudflare_pull_auth",
    brand: "Cloudflare",
    logo: "/logo/cloudflare.svg",
    subtitle: "Connect the Cloudflare account this agent deploys with",
    checklistRow: true,
  },
  {
    id: "browser-credential",
    flow: "credential-paste",
    matchesTool: (name) => name === "browser_fill_secret",
    brand: "Website sign-ins",
    subtitle: "Save passwords this agent can type without ever seeing them",
    // NOT a checklist row, unlike every other lane here. The others gate one
    // capability and are either connected or not; this one holds a LIST that is
    // legitimately empty — an agent may browse all day and never meet a login
    // wall. A row reading "setup incomplete" for that would be wrong, and the
    // agent asks for a credential when it actually needs one.
    checklistRow: false,
  },
  {
    id: "google-ads",
    flow: "oauth-popup",
    matchesTool: (name) => name.startsWith("google_ads_"),
    brand: "Google Ads",
    logo: "/logo/googleads.svg",
    subtitle: "Allow Google Ads access",
    checklistRow: true,
    // One consent (`adwords`), no presets: the Google Ads API has no read-only
    // scope, so the card cannot promise less than the scope grants. What the
    // agent may change is bounded by its tools (a short list of changes, each
    // confirmed in chat, with limits the control plane checks), and the copy
    // says so. Signs in only through the agent computer's own Google app
    // (`googleApp` on the status; docs/integrations/google-ads.md).
    oauthCard: {
      popupMessageType: "funfo:google-ads-oauth",
      title: "Connect the Google account that manages this Google Ads account",
      description:
        "To read campaigns and reports and make the changes you confirm in chat, connect a Google account that has access to the Google Ads account — directly or through a manager account.",
      reconnectDescription:
        "This agent's Google Ads connection needs attention. Reconnect so it can keep working with campaigns and reports.",
      connectLabel: "Connect Google Ads",
      reconnectLabel: "Reconnect Google Ads",
      connectedLabel: "Google Ads connected",
      connectedDescription:
        "This agent reads campaigns, performance reports and recommendations from the Google Ads accounts the connected Google account can access, and makes the changes you confirm in chat: pausing, budgets, bids, keywords and Google's recommendations.",
    },
  },
  {
    id: "google-analytics",
    flow: "oauth-popup",
    // One read-only sign-in for both products (`analytics.readonly` +
    // `webmasters.readonly`), per agent, only through the agent computer's own
    // Google app like Google Ads (`googleApp` on the status;
    // docs/integrations/google-analytics.md).
    matchesTool: (name) => name.startsWith("google_analytics_") || name.startsWith("search_console_"),
    brand: "Google Analytics",
    logo: "/logo/googleanalytics.svg",
    subtitle: "Allow reading Google Analytics and Search Console",
    checklistRow: true,
    oauthCard: {
      popupMessageType: "agent-os:google-analytics-oauth",
      title: "Connect the Google account that can see your Analytics and Search Console",
      description:
        "Sign in with a Google account that can open your Google Analytics property and your site in Search Console. This agent only reads: reports, real-time numbers, search queries, and whether pages are indexed. Keep both permissions ticked on Google's screen.",
      reconnectDescription:
        "This agent's Google Analytics and Search Console connection needs attention. Reconnect so it can keep reading your reports.",
      connectLabel: "Connect Google Analytics",
      reconnectLabel: "Reconnect Google Analytics",
      connectedLabel: "Google Analytics connected",
      connectedDescription:
        "This agent reads reports from the Google Analytics properties and the Search Console sites the connected Google account can open. It changes nothing in either.",
    },
  },
  {
    id: "slack",
    flow: "app-install",
    // Every slack_* tool works through the person's own Slack sign-in. The
    // agent's Slack CHANNEL (its bot) is not a lane and has no tool ids here.
    matchesTool: (name) => name.startsWith("slack_"),
    brand: "Slack",
    logo: "/logo/slack.jpg",
    subtitle: "Allow Slack access",
    checklistRow: true,
  },
  {
    id: "x",
    flow: "credential-paste",
    // Every x_* tool posts or reads through the agent's own X developer app
    // (four pasted keys, src/lib/connections/x-auth.ts). No agent computer-wide
    // fallback: the keys ARE the account the agent posts as.
    matchesTool: (name) => name.startsWith("x_"),
    brand: "X",
    logo: "/logo/x.svg",
    subtitle: "Connect the X account this agent posts as",
    checklistRow: true,
  },
  {
    id: "facebook",
    flow: "credential-paste",
    // Every facebook_* tool posts or reads as ONE Facebook Page, through a Meta
    // app the customer owns (App ID, App Secret and an Explorer token, swapped
    // for a Page token on connect: src/lib/connections/facebook-auth.ts). No
    // agent computer-wide fallback: the Page token IS the Page it posts on.
    matchesTool: (name) => name.startsWith("facebook_"),
    brand: "Facebook",
    logo: "/logo/facebook.svg",
    subtitle: "Connect the Facebook Page this agent posts on",
    checklistRow: true,
  },
  {
    id: "instagram",
    flow: "credential-paste",
    // Every instagram_* tool posts as, and reads, ONE Instagram professional
    // account, through a Meta app the customer owns (one token from the App
    // Dashboard's Generate token, renewed by the agent computer:
    // src/lib/connections/instagram-auth.ts). No agent computer-wide
    // fallback: the token IS the account the agent posts as.
    matchesTool: (name) => name.startsWith("instagram_"),
    brand: "Instagram",
    logo: "/logo/instagram.svg",
    subtitle: "Connect the Instagram account this agent posts as",
    checklistRow: true,
  },
  {
    id: "meta-ads",
    flow: "credential-paste",
    // `meta_ads_connection` marks the lane; Meta's own tools arrive per turn
    // under the same prefix. One pasted token from a Meta app the customer
    // owns, tried on Meta's ads server at connect
    // (src/lib/connections/meta-ads-auth.ts). No agent computer-wide fallback:
    // the token IS the ad accounts the agent reaches.
    matchesTool: (name) => name.startsWith("meta_ads_"),
    brand: "Meta Ads",
    logo: "/logo/meta.svg",
    subtitle: "Connect the ad accounts this agent works on",
    checklistRow: true,
  },
  {
    id: "linkedin",
    flow: "oauth-popup",
    // Every linkedin_* tool posts as the person who signed in, through the
    // Agent OS LinkedIn app (src/lib/serverless/linkedin-oauth.ts). Per agent
    // only: the token IS the profile the agent posts on.
    matchesTool: (name) => name.startsWith("linkedin_"),
    brand: "LinkedIn",
    logo: "/logo/linkedin.svg",
    subtitle: "Allow posting on LinkedIn",
    checklistRow: true,
    oauthCard: {
      popupMessageType: "agent-os:linkedin-oauth",
      title: "Connect the LinkedIn profile this agent posts on",
      description:
        "Sign in with LinkedIn so this agent can publish posts on your profile. The agent follows your instructions and asks in chat when it needs confirmation. LinkedIn asks you to sign in again every 60 days.",
      reconnectDescription:
        "This agent's LinkedIn sign-in has expired or needs attention. LinkedIn signs apps out after 60 days — reconnect to keep posting.",
      connectLabel: "Connect LinkedIn",
      reconnectLabel: "Reconnect LinkedIn",
      connectedLabel: "LinkedIn connected",
      connectedDescription:
        "This agent posts on the connected LinkedIn profile, after you approve each post.",
    },
  },
  {
    id: "youtube",
    flow: "oauth-popup",
    // Every youtube_* tool acts on the channel chosen at sign-in, through the
    // Agent OS Google app (src/lib/serverless/youtube-oauth.ts). Per agent
    // only: the token IS the channel the agent runs.
    matchesTool: (name) => name.startsWith("youtube_"),
    brand: "YouTube",
    logo: "/logo/youtube.svg",
    subtitle: "Allow running a YouTube channel",
    checklistRow: true,
    disconnectDeletesData: true,
    oauthCard: {
      popupMessageType: "agent-os:youtube-oauth",
      title: "Connect the YouTube channel this agent runs",
      description:
        "Sign in with Google and pick the channel. This agent can then upload videos and Shorts, edit them, answer comments and read the channel's numbers. The agent follows your instructions and asks in chat when it needs confirmation.",
      reconnectDescription:
        "This agent's YouTube sign-in needs attention — it was removed in the Google account or is missing a permission. Reconnect to keep running the channel.",
      connectLabel: "Connect YouTube",
      reconnectLabel: "Reconnect YouTube",
      connectedLabel: "YouTube connected",
      connectedDescription:
        "This agent runs the connected YouTube channel, after you approve each upload, edit and reply.",
    },
  },
  {
    id: "tiktok",
    flow: "oauth-popup",
    // Every tiktok_* tool acts on the account that signed in, through the
    // Agent OS app at developers.tiktok.com (src/lib/serverless/
    // tiktok-oauth.ts). Per agent only: the token IS the account it posts to.
    matchesTool: (name) => name.startsWith("tiktok_"),
    brand: "TikTok",
    logo: "/logo/tiktok.svg",
    subtitle: "Allow posting to a TikTok account",
    checklistRow: true,
    disconnectDeletesData: true,
    oauthCard: {
      popupMessageType: "agent-os:tiktok-oauth",
      title: "Connect the TikTok account this agent posts to",
      description:
        "Sign in with TikTok and leave every permission on. This agent can then prepare videos for the account and read its numbers. The agent gives you a posting form where you preview the video, choose who can see it, and publish.",
      reconnectDescription:
        "This agent's TikTok sign-in needs attention — access was removed in TikTok, it expired, or a permission was switched off. Reconnect to keep posting.",
      connectLabel: "Connect TikTok",
      reconnectLabel: "Reconnect TikTok",
      connectedLabel: "TikTok connected",
      connectedDescription: "This agent posts to the connected TikTok account, after you approve each post.",
    },
  },
  {
    id: "mf-expense",
    // Paste, then sign in: Cloud Expense registers API apps inside the
    // customer's own account, so the card first takes that app's Client ID +
    // Secret, then opens Money Forward's consent popup
    // (src/lib/serverless/mf-expense-oauth.ts). Per agent only: the token IS
    // the person whose expenses the agent handles. Not the クラウド会計 MCP —
    // that is an MCP connection, not a lane.
    flow: "credential-paste",
    matchesTool: (name) => name.startsWith("mf_expense_"),
    brand: "Money Forward クラウド経費",
    logo: "/logo/moneyforward.png",
    subtitle: "Allow working with Cloud Expense",
    checklistRow: true,
  },
  {
    id: "line",
    // Paste two values from the LINE Developers Console: the channel secret
    // and a channel access token. LINE has no sign-in that hands an Official
    // Account to an app, so this is the whole connect. The lane IS the agent's
    // LINE channel: connecting here also makes the agent reachable on the
    // account, exactly like the Channels tab (src/lib/channels/line-connect.ts).
    flow: "credential-paste",
    matchesTool: (name) => name.startsWith("line_"),
    brand: "LINE",
    logo: "/logo/line.jpg",
    subtitle: "Connect the LINE Official Account this agent runs",
    checklistRow: true,
  },
];

const LANES_BY_ID = new Map(CONNECTION_LANES.map((lane) => [lane.id, lane]));

export function connectionLaneById(id: string): ConnectionLane | null {
  return LANES_BY_ID.get(id as ConnectionLaneId) ?? null;
}

export function isOauthPopupLane(
  lane: ConnectionLane,
): lane is Extract<ConnectionLane, { flow: "oauth-popup" }> {
  return lane.flow === "oauth-popup";
}

/** ALL lanes a tool list implies, in registry order (multi-lane, not first-match). */
export function connectionLanesForTools(
  toolNames: readonly string[] | null | undefined,
): ConnectionLane[] {
  const names = toolNames ?? [];
  return CONNECTION_LANES.filter((lane) => names.some((name) => lane.matchesTool(name)));
}

/**
 * Lanes for an agent row: tools are the primary signal; the specialist
 * template's `lanes` declarations cover template-seeded rows whose
 * `tool_names` haven't hydrated yet. Template resolution matches
 * `resolveTemplateLaneScope`: the stamped `template_id` wins, then slug
 * inference (`slug` — pass the runtime slug when the row has no stamp).
 *
 * The Lark SPECIALIST used to be carved out of the `lark` lane (its QR
 * walkthrough was the one front door, and the old checklist card next to it
 * read as a confusing second one). Removed 2026-08-19: connection state is
 * quiet composer chips now, and the specialist showing NO status looked like
 * "nothing to connect" instead.
 */
export function connectionLanesForAgent(
  agent:
    | {
        tool_names?: readonly string[] | null;
        template_id?: string | null;
        slug?: string | null;
      }
    | null
    | undefined,
): ConnectionLane[] {
  if (!agent) return [];
  const template =
    (agent.template_id ? getSpecialistTemplate(agent.template_id) : null) ??
    (agent.slug ? specialistTemplateForAgentSlug(agent.slug) : null);
  const lanes = connectionLanesForTools(agent.tool_names);
  const fallback = (template?.lanes ?? [])
    .map((ref) => connectionLaneById(ref.lane))
    .filter((lane): lane is ConnectionLane => Boolean(lane))
    .filter((lane) => !lanes.some((present) => present.id === lane.id));
  return fallback.length > 0 ? [...lanes, ...fallback].sort(laneOrder) : lanes;
}

function laneOrder(a: ConnectionLane, b: ConnectionLane): number {
  return (
    CONNECTION_LANES.findIndex((l) => l.id === a.id) -
    CONNECTION_LANES.findIndex((l) => l.id === b.id)
  );
}

/**
 * The template-declared scope for one of an agent's lanes
 * (docs/plans/connection-lanes.md): the stamped `template_id` wins over slug
 * inference — an agent converted to another template keeps its slug, which
 * would otherwise resolve the OLD template. Returns undefined when neither
 * declares one; each consumer applies its lane default (gws ⇒ the full
 * workspace scope set, lark ⇒ no extra capability areas).
 */
export function resolveTemplateLaneScope(
  agentSlug: string,
  templateId: string | null | undefined,
  laneId: ConnectionLaneId,
): string | string[] | undefined {
  const template =
    (templateId ? getSpecialistTemplate(templateId) : null) ??
    specialistTemplateForAgentSlug(agentSlug);
  return template?.lanes?.find((ref) => ref.lane === laneId)?.scope;
}
