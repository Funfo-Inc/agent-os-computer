import {
  LARK_AGENT_COPY,
  LARK_AGENT_TOOL_NAMES,
} from "@/lib/api/runtime-tools-lark-copy";
import {
  GBP_AGENT_COPY,
  GBP_AGENT_TOOL_NAMES,
} from "@/lib/api/runtime-tools-gbp-copy";
import {
  DEFAULT_SPECIALIST_MODEL,
  withDefaultAgentTools,
} from "@/lib/mastra/default-agents";
import { DEFAULT_LOCALE, type Locale } from "@/lib/i18n/locales";

import { AWS_AGENT_COPY, AWS_AGENT_TOOL_NAMES } from "./aws-copy";
import { BROWSER_AGENT_COPY, BROWSER_AGENT_TOOL_NAMES } from "./browser-copy";
import { DEMO_AGENT_COPY, DEMO_AGENT_TOOL_NAMES } from "./demo-copy";
import { GITHUB_AGENT_COPY, GITHUB_AGENT_TOOL_NAMES } from "./github-copy";
import { LANDING_PAGE_COPY } from "./landing-page-copy";
import { GOOGLE_ADS_AGENT_COPY, GOOGLE_ADS_AGENT_TOOL_NAMES } from "./google-ads-copy";
import { META_ADS_AGENT_COPY, META_ADS_AGENT_TOOL_NAMES } from "./meta-ads-copy";
import { GOOGLE_ANALYTICS_AGENT_COPY, GOOGLE_ANALYTICS_AGENT_TOOL_NAMES } from "./google-analytics-copy";
import { X_AGENT_COPY, X_AGENT_TOOL_NAMES } from "./x-copy";
import { FACEBOOK_AGENT_COPY, FACEBOOK_AGENT_TOOL_NAMES } from "./facebook-copy";
import { INSTAGRAM_AGENT_COPY, INSTAGRAM_AGENT_TOOL_NAMES } from "./instagram-copy";
import { LINKEDIN_AGENT_COPY, LINKEDIN_AGENT_TOOL_NAMES } from "./linkedin-copy";
import { YOUTUBE_AGENT_COPY, YOUTUBE_AGENT_TOOL_NAMES } from "./youtube-copy";
import { TIKTOK_AGENT_COPY, TIKTOK_AGENT_TOOL_NAMES } from "./tiktok-copy";
import { NOTE_AGENT_COPY, NOTE_AGENT_TOOL_NAMES } from "./note-copy";
import { GWS_AGENT_COPY, GWS_AGENT_TOOL_NAMES } from "./gws-copy";
import {
  GOOGLE_CALENDAR_DOCS_AGENT_COPY,
  GOOGLE_CALENDAR_DOCS_AGENT_TOOL_NAMES,
} from "./google-calendar-docs-copy";
import {
  CLAUDE_CODE_AGENT_COPY,
  CLAUDE_CODE_AGENT_TOOL_NAMES,
} from "./claude-code-copy";
import { CODEX_AGENT_COPY, CODEX_AGENT_TOOL_NAMES } from "./codex-copy";
import { LINE_AGENT_COPY, LINE_AGENT_TOOL_NAMES } from "./line-copy";
import {
  SALESFORCE_AGENT_COPY,
  SALESFORCE_AGENT_TOOL_NAMES,
} from "./salesforce-copy";
import { OFFICE_AGENT_COPY } from "./office-copy";
import { IVY_DASHBOARD_SETUP } from "./ivy-setup";
import { VISIBILITY_COPY } from "./ai-visibility-copy";
import { SENTRY_AGENT_COPY, SENTRY_AGENT_TOOL_NAMES } from "./sentry-copy";
import { SUPABASE_AGENT_COPY, SUPABASE_AGENT_TOOL_NAMES } from "./supabase-copy";
import { VERCEL_AGENT_COPY, VERCEL_AGENT_TOOL_NAMES } from "./vercel-copy";
import { FREEE_AGENT_COPY, FREEE_AGENT_TOOL_NAMES } from "./freee-copy";
import {
  EXA_RESEARCH_AGENT_COPY,
  EXA_RESEARCH_AGENT_TOOL_NAMES,
} from "./exa-research-copy";
import { IMAGE_GEN_AGENT_COPY, IMAGE_GEN_AGENT_TOOL_NAMES } from "./image-gen-copy";
import { VIDEO_GEN_AGENT_COPY, VIDEO_GEN_AGENT_TOOL_NAMES } from "./video-gen-copy";
import { DIAGRAM_AGENT_COPY, DIAGRAM_AGENT_TOOL_NAMES } from "./diagram-copy";
import { MEETING_MINUTES_AGENT_COPY, MEETING_MINUTES_AGENT_TOOL_NAMES } from "./meeting-minutes-copy";
import { VOICE_AGENT_COPY, VOICE_AGENT_TOOL_NAMES } from "./voice-copy";
import { RECEPTIONIST_AGENT_COPY, RECEPTIONIST_AGENT_TOOL_NAMES } from "./receptionist-copy";
import {
  MONEYFORWARD_AGENT_COPY,
  MONEYFORWARD_AGENT_TOOL_NAMES,
} from "./moneyforward-copy";
import {
  SCREENSHOT_LIBRARIAN_AGENT_COPY,
  SCREENSHOT_LIBRARIAN_AGENT_TOOL_NAMES,
} from "./screenshot-librarian-copy";
import { ZAPIER_AGENT_COPY, ZAPIER_AGENT_TOOL_NAMES } from "./zapier-copy";
import { ZENGIN_AGENT_COPY } from "./zengin-copy";
import type { SpecialistChangelogEntry, SpecialistTemplate } from "./types";

// The specialist roster surfaced in the Agents hub. Each entry instantiates a
// predefined workspace agent ("Add to team"). All copy modules are server-free,
// so this registry is safe to import from client components (the hub + preview
// sheet) as well as the server-side create path. Keep it free of `server-only`
// imports.

// Direct `gws-*` CLI skills from googleworkspace/cli attached to the Google
// Workspace specialist. Kept to the services its OAuth scopes cover (gmail,
// calendar, drive, docs, sheets, slides, tasks, contacts, forms). The
// `gws-workflow*` recipe skills are deliberately not shipped — they only
// restate the `gws workflow +…` helper commands, which the CLI itself
// documents via `gws workflow --help` (the install script skips their
// folders and the post-install sweeps residue from earlier installs).
// Every template's `toolNames` goes through `withDefaultAgentTools` so all
// specialists ship the baseline tools on top of their job-specific list — same
// baseline as the seeded admin/assistant agents and the runtime's
// `agent_create` injection. The changelog entry for this bump is shared across
// templates.
//
// NOTE: the baseline gained `show_html` in runtime image 0.6.18 and lost it
// again in 0.80.0 (docs/plans/show-html-tool.md) — visuals are `.html` files
// the workspace previews. Instances that still carry the id are fine on any
// image: the runtime drops an unknown id at build and accepts it on re-save.
const BASE_TOOLS_CHANGELOG_SUMMARY =
  "Ships the baseline chat tools: the task list (`write_todos`/`read_todos`) and `ask_user` for quick option questions in chat.";

/**
 * Every template's 2026-09-03 bump: the roster got first names
 * (docs/specialists.md → "Naming"). One string for all of them, so the hub's
 * changelog line and the inbox note translate once.
 */
const PERSONA_CHANGELOG_SUMMARY =
  "Given a first name of its own, and the owner prefix is gone — the roster reads as teammates, not job titles.";

/**
 * The same day's correction: the persona is ONE name in every language, and
 * its script follows the service's home — Japanese services carry a Japanese
 * name (freee ふみ), everything else a Western one (Office Nina).
 */
const PERSONA_ORIGIN_CHANGELOG_SUMMARY =
  "One first name in every language now: Japanese services carry a Japanese name, the rest a Western one.";

/** The 2026-10-20 rename: the product is Agent OS (AGENTS.md → "Naming"). */
const AGENT_OS_RENAME_CHANGELOG_SUMMARY =
  "Updated for the Agent OS name: its instructions, profile card, and the branch and alias names it uses.";

// `ask_user` first shipped in runtime image 0.6.14 — auto-updates must not
// push it to older images (their editor rejects unknown tool ids).
const BASE_TOOLS_MIN_RUNTIME_VERSION = "0.6.14";

const GWS_SKILL_NAMES = [
  "gws-shared",
  "gws-gmail",
  "gws-gmail-send",
  "gws-gmail-read",
  "gws-gmail-reply",
  "gws-gmail-reply-all",
  "gws-gmail-forward",
  "gws-gmail-triage",
  "gws-gmail-watch",
  "gws-calendar",
  "gws-calendar-agenda",
  "gws-calendar-insert",
  "gws-drive",
  "gws-drive-upload",
  "gws-docs",
  "gws-docs-write",
  "gws-sheets",
  "gws-sheets-append",
  "gws-sheets-read",
  "gws-slides",
  "gws-tasks",
  "gws-people",
  "gws-forms",
];

// The `gws-*` skills for the services Google Calendar & Docs Gina's
// `calendar-docs` consent reaches (src/lib/serverless/gws-oauth.ts): Sam's
// list without Gmail and Drive. The runtime's Google Workspace bundle
// (apps/mastra-runtime/src/bundles.ts) still lays the Gmail and Drive skills
// down beside these, since `gws_pull_token` belongs to it; her prompt says
// they aren't for her sign-in.
const GOOGLE_CALENDAR_DOCS_SKILL_NAMES = [
  "gws-shared",
  "gws-calendar",
  "gws-calendar-agenda",
  "gws-calendar-insert",
  "gws-docs",
  "gws-docs-write",
  "gws-sheets",
  "gws-sheets-append",
  "gws-sheets-read",
  "gws-slides",
  "gws-tasks",
  "gws-people",
  "gws-forms",
];

export const SPECIALIST_TEMPLATES: SpecialistTemplate[] = [
  {
    slug: "freee",
    introducedOn: "2026-06-18",
    version: "1.6.0",
    changelog: [
      { version: "1.6.0", summary: PERSONA_ORIGIN_CHANGELOG_SUMMARY },
      { version: "1.5.0", summary: PERSONA_CHANGELOG_SUMMARY },
      {
        version: "1.4.0",
        summary:
          "No longer stamps a `freee-mcp` memo tag (メモタグ) on the records it creates — your books stay untagged unless you ask for a tag.",
      },
      {
        version: "1.3.0",
        summary: BASE_TOOLS_CHANGELOG_SUMMARY,
      },
      {
        version: "1.2.0",
        summary: "The default model is now GPT-5.6 Terra.",
      },
      {
        version: "1.1.2",
        summary: "The example-request chips on the profile card now show a copy icon.",
      },
      {
        version: "1.1.1",
        summary: "The example requests on the profile card now copy to the clipboard on click.",
      },
      {
        version: "1.1.0",
        summary: "Adds the agent's profile card — the visual introduction on its chat page.",
      },
      { version: "1.0.0", summary: "Initial freee specialist." },
    ],
    icon: "Receipt",
    logo: "/logo/freee.png",
    category: "Back office",
    model: DEFAULT_SPECIALIST_MODEL,
    toolNames: withDefaultAgentTools(FREEE_AGENT_TOOL_NAMES),
    copy: FREEE_AGENT_COPY,
    minRuntimeVersion: BASE_TOOLS_MIN_RUNTIME_VERSION,
    connections: [
      {
        kind: "mcp",
        catalogId: "freee",
        summary: "Attendance, expenses & other freee data",
      },
      {
        kind: "rest",
        provider: "freee",
        summary: "Receipt file uploads (領収書)",
      },
    ],
    // freee's MCP ships as two pieces: the server (generic HTTP-verb tools) and
    // the official `freee-api-skill` (API references + recipes the tool
    // descriptions tell the agent to consult). We vendor that skill into
    // `default-skills/`, so skill-bootstrap publishes it to every tenant and the
    // `instant` provision can attach it at create time — same as `xlsx`.
    skillNames: ["freee-api-skill"],
    skills: {
      summary: "Official freee API skill",
      areas: ["Accounting", "HR / payroll", "Expenses", "Invoices", "Attendance"],
    },
    // Fallback signal only (the requirement is derived from the `freee_*`
    // tools): the per-agent freee REST connection that powers
    // `freee_receipt_upload`. The MCP data connection above is
    // workspace-level and NOT covered by this entry.
    lanes: [{ lane: "freee" }],
    provision: { kind: "instant" },
  },
  {
    slug: "moneyforward",
    introducedOn: "2026-07-28",
    version: "1.4.0",
    changelog: [{ version: "1.4.0", summary: "Confirm in conversation; actions no longer pause for approval." },
      {
        version: "1.3.0",
        summary:
          "Now also works with Money Forward クラウド経費: expense lines, receipts, reports and approvals, each change after your approval.",
      },
      { version: "1.2.0", summary: PERSONA_ORIGIN_CHANGELOG_SUMMARY },
      { version: "1.1.0", summary: PERSONA_CHANGELOG_SUMMARY },
      { version: "1.0.0", summary: "Initial Money Forward specialist." },
    ],
    icon: "BookOpenCheck",
    logo: "/logo/moneyforward.png",
    category: "Back office",
    model: DEFAULT_SPECIALIST_MODEL,
    // Two connections, one per Money Forward product. クラウド会計 arrives
    // through the connected Money Forward MCP (which, unlike freee's, covers
    // voucher (証憑) upload — no REST-lane gap to fill there). クラウド経費 has
    // no MCP, so the first-party `mf_expense_*` tools (runtime 0.274.0) call
    // its official API through the `mf-expense` lane, signed in with the
    // customer's own Cloud Expense app. No official Money Forward Agent Skill
    // exists to vendor; both tool sets self-describe.
    toolNames: withDefaultAgentTools(MONEYFORWARD_AGENT_TOOL_NAMES),
    copy: MONEYFORWARD_AGENT_COPY,
    minRuntimeVersion: "0.276.0",
    connections: [
      {
        kind: "mcp",
        catalogId: "moneyforward",
        summary: "Journals, reports & other クラウド会計 data",
      },
    ],
    lanes: [{ lane: "mf-expense" }],
    provision: { kind: "instant" },
  },
  {
    slug: "zapier",
    introducedOn: "2026-09-02",
    version: "1.2.0",
    changelog: [
      { version: "1.2.0", summary: PERSONA_ORIGIN_CHANGELOG_SUMMARY },
      { version: "1.1.0", summary: PERSONA_CHANGELOG_SUMMARY },
      { version: "1.0.0", summary: "Initial Zapier specialist." },
    ],
    icon: "Zap",
    logo: "/logo/zapier.svg",
    category: "Operations",
    model: DEFAULT_SPECIALIST_MODEL,
    // No first-party tools, and — unlike the other MCP-backed specialists —
    // no fixed tool surface at all: the connected Zapier MCP exposes exactly
    // the tools the user curates on their own Zapier server (mcp.zapier.com),
    // drawn from the thousands of apps Zapier connects. The instructions
    // carry the onboarding job of walking the user through adding them.
    toolNames: withDefaultAgentTools(ZAPIER_AGENT_TOOL_NAMES),
    copy: ZAPIER_AGENT_COPY,
    minRuntimeVersion: BASE_TOOLS_MIN_RUNTIME_VERSION,
    connections: [
      {
        kind: "mcp",
        catalogId: "zapier",
        summary: "User-curated actions across the apps Zapier connects",
      },
    ],
    provision: { kind: "instant" },
  },
  {
    slug: "lark",
    introducedOn: "2026-06-18",
    version: "1.8.0",
    changelog: [
      {
        version: "1.8.0",
        summary:
          "After you scan the sign-in QR, the agent shows a Done button to click instead of asking you to type that you're finished.",
      },
      { version: "1.7.0", summary: PERSONA_ORIGIN_CHANGELOG_SUMMARY },
      { version: "1.6.0", summary: PERSONA_CHANGELOG_SUMMARY },
      {
        version: "1.5.0",
        summary: BASE_TOOLS_CHANGELOG_SUMMARY,
      },
      {
        version: "1.4.0",
        summary:
          "Setup guidance matches the new one-scan connect card: the card only creates the agent's Lark app; sign-in and permissions are requested in chat, scoped to the agent's job.",
      },
      {
        version: "1.3.1",
        summary:
          "The profile card leads with a copyable \"Set up Lark for me\" request that starts the in-chat setup.",
      },
      {
        version: "1.3.0",
        summary:
          "Setup guidance and the profile card now describe per-agent Lark logins: up to two QR scans in chat, credentials belong to this agent alone.",
      },
      {
        version: "1.2.0",
        summary: "The default model is now GPT-5.6 Terra.",
      },
      {
        version: "1.1.2",
        summary: "The example-request chips on the profile card now show a copy icon.",
      },
      {
        version: "1.1.1",
        summary: "The example requests on the profile card now copy to the clipboard on click.",
      },
      {
        version: "1.1.0",
        summary: "Adds the agent's profile card — the visual introduction on its chat page.",
      },
      { version: "1.0.0", summary: "Initial Lark/Feishu specialist." },
    ],
    icon: "MessageSquare",
    logo: "/logo/lark.png",
    category: "Communication",
    model: DEFAULT_SPECIALIST_MODEL,
    // LARK_AGENT_TOOL_NAMES already carries the baseline tools (the lark-cli
    // post-install's ensureLarkAgent uses it directly); the wrapper dedupes.
    toolNames: withDefaultAgentTools(LARK_AGENT_TOOL_NAMES),
    copy: LARK_AGENT_COPY,
    minRuntimeVersion: BASE_TOOLS_MIN_RUNTIME_VERSION,
    // Lark auth is completed by chatting with the agent (lark-cli's
    // human-in-the-loop QR flow), not a connection card — so no managed
    // connection surfaces on the detail page.
    connections: [],
    // Declared so the recipe names the sign-in too (an agent built from it is
    // told to request the `lark` lane); `lark_auth_setup` already implies it
    // for the specialist's own rows. No scope: no extra capability areas.
    lanes: [{ lane: "lark" }],
    // The official Lark skill bundle is imported on install; concrete `lark-*`
    // skill ids are resolved then, so the preview shows the covered surfaces.
    skills: {
      summary: "Official Lark skill bundle",
      areas: [
        "Messenger",
        "Docs",
        "Base",
        "Sheets",
        "Calendar",
        "Mail",
        "Tasks",
        "Wiki",
        "Drive",
      ],
    },
    provision: { kind: "cli", toolKey: "lark-cli" },
  },
  {
    slug: "line",
    introducedOn: "2026-07-30",
    version: "1.6.0",
    changelog: [
      {
        version: "1.6.0",
        summary:
          "Connects to LINE with a card, like Google: a LINE chip above the message box, and a card in chat where you paste the two values. Connecting also sets up the LINE channel, so there's no separate step on the Channels tab.",
      },
      {
        version: "1.5.1",
        summary:
          "Explains LINE's current setup: create the Official Account first, turn on its Messaging API, then copy the two tokens from the LINE Developers Console.",
      },
      {
        version: "1.5.0",
        summary:
          "Replies on LINE can carry tap buttons, cards, pictures and stickers, and messages you send to followers can too. Menu buttons can also send a choice back silently or open a date picker.",
      },
      {
        version: "1.4.0",
        summary:
          "Can publish the menu under your LINE chat and read how the account is doing: messages left this month, followers, deliveries and menu taps. People outside your team who write to an open account can't use any of this.",
      },
      { version: "1.3.0", summary: PERSONA_ORIGIN_CHANGELOG_SUMMARY },
      { version: "1.2.0", summary: PERSONA_CHANGELOG_SUMMARY },
      {
        version: "1.1.0",
        summary:
          "The profile card's setup step now takes you straight to the Channels tab, and the sample roster no longer mixes 'who someone is' into the 'when they last wrote' column.",
      },
      { version: "1.0.0", summary: "Initial LINE Official Account specialist." },
    ],
    // A megaphone, not a speech bubble: Lark already holds the conversation
    // icon, and this agent's distinguishing job is the outbound side.
    icon: "Megaphone",
    logo: "/logo/line.jpg",
    category: "Communication",
    model: DEFAULT_SPECIALIST_MODEL,
    toolNames: withDefaultAgentTools(LINE_AGENT_TOOL_NAMES),
    copy: LINE_AGENT_COPY,
    // `line_reply_buttons` is baked into runtime image 0.241.0 — an older
    // runtime's editor rejects the id, so the auto-update sweep must skip
    // those tenants rather than push an agent it cannot build.
    minRuntimeVersion: "0.241.0",
    // The `line` lane: a LINE chip above the message box, a Connections-tab
    // row and the in-chat card (`request_connection`), where the Channel
    // secret + access token from the LINE Developers Console are pasted. The
    // lane IS the agent's LINE channel (src/lib/channels/line-connect.ts), so
    // connecting there also connects the channel the Channels tab shows. The
    // line_* tools derive the lane on their own; this declaration covers a
    // row whose tool_names haven't hydrated yet.
    connections: [],
    lanes: [{ lane: "line" }],
    // Nothing to install: LINE has no CLI and no app-mint API, so the agent is
    // ready the moment its channel credentials are pasted.
    provision: { kind: "instant" },
  },
  {
    slug: "browser",
    introducedOn: "2026-06-18",
    version: "1.20.0",
    changelog: [
      {
        version: "1.20.0",
        summary:
          "The agent no longer posts a screenshot after every step, anywhere: in the Agent OS app the Browser tab beside the chat shows its browser live, and in a chat app such as Slack or Lark its reply has a button that opens the browser live in Agent OS. Ask when you want a screenshot. When it needs you for a step only a person can do, the Browser tab comes to the front with its page: do the step there and send a message when it's done.",
      },
      {
        version: "1.19.0",
        summary:
          "On your own computer the Browser tab beside the chat shows the browser live, so the agent no longer posts a screenshot after every step there: only the result, or when you ask. Everywhere else it still shows its progress in screenshots.",
      },
      {
        version: "1.18.0",
        summary:
          "Passkeys saved on your phone or computer can't reach the agent's browser, so a passkey prompt there never finishes, even when you take control. The agent now picks the site's other sign-in method (\"Use another method\") itself, and when it hands you the browser to sign in, the card tells you to choose another method if the site asks for a passkey.",
      },
      {
        version: "1.17.0",
        summary:
          "Can upload files to websites: attach a file in chat (or point it at one it downloaded) and it fills the page's file field or \"Upload\" button with it — receipts on an expense form, a résumé on an application, a CSV on an importer.",
      },
      {
        version: "1.16.0",
        summary:
          "When a site blocks the agent with something only you can finish — a reCAPTCHA, an SMS code, a passkey prompt — it now hands you its browser right in the chat: press \"Take control\", finish the step in the live view, and hand it back. Whatever you sign into stays signed in for the agent.",
      },
      { version: "1.15.0", summary: "Can use Gmail one-time codes and invoice-specific temporary passwords for an authorized task, including a handoff to another agent on this agent computer when requested. Reusable account passwords still use secure sign-in." },
      { version: "1.14.0", summary: PERSONA_ORIGIN_CHANGELOG_SUMMARY },
      { version: "1.13.0", summary: PERSONA_CHANGELOG_SUMMARY },
      {
        version: "1.12.0",
        summary:
          "The agent can now record a short video clip of its browsing (`browser_record`): start it before a multi-step flow — a long form, a checkout — and the clip automatically zooms in on each click and keystroke, then plays right in the chat.",
      },
      {
        version: "1.11.0",
        summary:
          "The agent can now hand you the files it finds: a new download tool saves what a site serves — an invoice PDF, a CSV export — straight into your agent computer, including files behind its signed-in session, and links them in the chat as clickable preview cards. Data it reads off a page is saved as a real file (CSV, Markdown) instead of living only in a screenshot.",
      },
      {
        version: "1.10.0",
        summary:
          "Sign-in fixes: the agent can now actually type a saved password (the fill tool was dropping its arguments), and the chat card is more compact — name, sign-in URL, email and password, with the fine print folded away. 2FA setup keys are no longer stored: when a site asks for a one-time code, the agent asks you to send the current code in chat — it expires in seconds, so unlike a password it is safe there, and the second factor stays something only you hold.",
      },
      {
        version: "1.9.0",
        summary:
          "At a login wall the agent now asks for the sign-in right in the chat: a secure input card saves the email, password and optional 2FA key straight to the encrypted store — nothing enters the conversation. All saved sign-ins are also visible in one place under Settings → Keychain.",
      },
      {
        version: "1.8.0",
        summary:
          "Sign-ins no longer need a password — or a 2FA code — in the chat. Save them on the agent's Connections tab and it fills both straight into the page: the agent never sees either value, and nothing is written to the conversation or its trace.",
      },
      {
        version: "1.6.0",
        summary:
          "Each agent now drives its OWN browser, with its own cookies and saved logins kept separate from every other agent's — so two agents can browse at the same time instead of one blocking the other. Sign-ins made in the previous shared browser don't carry over: sign in once per agent that needs a site.",
      },
      {
        version: "1.5.0",
        summary:
          "The agent now sends a screenshot after opening a page and after each action that changes it, so you can watch progress along the way.",
      },
      {
        version: "1.4.0",
        summary:
          "No more Brave Search API key: the `brave_web_search` tool and its required-key setup step are removed.",
      },
      {
        version: "1.3.0",
        summary: BASE_TOOLS_CHANGELOG_SUMMARY,
      },
      {
        version: "1.2.0",
        summary: "The default model is now GPT-5.6 Terra.",
      },
      {
        version: "1.1.2",
        summary: "The example-request chips on the profile card now show a copy icon.",
      },
      {
        version: "1.1.1",
        summary: "The example requests on the profile card now copy to the clipboard on click.",
      },
      {
        version: "1.1.0",
        summary: "Adds the agent's profile card — the visual introduction on its chat page.",
      },
      { version: "1.0.0", summary: "Initial browser specialist." },
    ],
    icon: "Globe",
    category: "Productivity",
    model: DEFAULT_SPECIALIST_MODEL,
    // Browsing only — no `brave_web_search`: shipping it made the hub demand a
    // `BRAVE_SEARCH_API_KEY` before the specialist felt usable. A workspace
    // that wants Brave search can still attach the baked runtime tool to any
    // agent via the tool catalog.
    toolNames: withDefaultAgentTools(BROWSER_AGENT_TOOL_NAMES),
    copy: BROWSER_AGENT_COPY,
    // 0.12.0 gave each agent its own browser profile; 0.13.0 added
    // `browser_fill_secret` and the `browser` secret namespace behind it;
    // 0.14.0 adds `browser_request_signin` (the in-chat sign-in card) and the
    // username metadata the fill tool's label listing reports; 0.17.0 adds
    // `browser_download`; 0.25.0 adds `browser_record` (short clips with
    // encode-time zoom) and the ffmpeg it needs baked into the image. The
    // v1.12.0 prompt tells the agent to record multi-step flows, so on an
    // older image it would name a tool it does not have. 0.100.0 adds
    // `browser_request_takeover` (the take-control card + the runtime's
    // takeover socket), auto-attached to every browsing agent by the runtime —
    // the v1.16.0 prompt names it, so it needs that image too. 0.159.0 adds
    // `browser_upload`, auto-attached the same way and named by the v1.17.0
    // prompt; like the takeover card it stays out of BROWSER_AGENT_TOOL_NAMES,
    // so the bump is copy-only and applies without a reinstall.
    minRuntimeVersion: "0.159.0",
    // Sessions persist inside the browser profile, so there is nothing to
    // authorize; the saved sign-ins the Connections tab manages are a LIST that
    // is legitimately empty, which is why the lane renders its own card there
    // rather than a checklist row (see `browser-credential` in lanes.ts).
    connections: [],
    provision: { kind: "cli", toolKey: "browser" },
  },
  {
    slug: "demo",
    introducedOn: "2026-08-12",
    version: "1.5.0",
    changelog: [
      { version: "1.5.0", summary: "Can use Gmail one-time codes and invoice-specific temporary passwords for an authorized task, including a handoff to another agent on this agent computer when requested. Reusable account passwords still use secure sign-in." },
      { version: "1.4.0", summary: PERSONA_ORIGIN_CHANGELOG_SUMMARY },
      { version: "1.3.0", summary: PERSONA_CHANGELOG_SUMMARY },
      {
        version: "1.2.0",
        summary:
          "Renamed to Demo Video Specialist — it now hands back a finished video (voiced narration, burned-in captions), not clips plus a script to read. Profile card refreshed to match. The routing slug is unchanged, so existing agents keep their history.",
      },
      {
        version: "1.1.0",
        summary:
          "Clips now mark every click with a visible ripple (and zoomed clips no longer play fast), and the specialist produces finished cuts: it voices the narration with text_to_speech, lays it onto the clip with video_merge_audio, and burns matching captions with video_subtitle.",
      },
      {
        version: "1.0.0",
        summary:
          "Initial demo specialist: scripts a product demo scene by scene, records each scene as a short clip with automatic zoom toward every click and keystroke, and delivers the clips with narration lines.",
      },
    ],
    icon: "Clapperboard",
    category: "Productivity",
    model: DEFAULT_SPECIALIST_MODEL,
    // The browser toolset (shared id list with the browser specialist) — the
    // demo job is entirely in the instructions. `instant`, not `cli`: the
    // browser bits are baked into every runtime image (the `browser` tool
    // install only writes an activation marker + optionally bumps the compute
    // plan, and its post-install is hardwired to create the BROWSER
    // specialist), so there is nothing for an install stream to deliver here.
    // A workspace that wants the bigger Chromium box still gets it by
    // installing the Browser integration; without it the demo agent just runs
    // with default headroom.
    toolNames: withDefaultAgentTools(DEMO_AGENT_TOOL_NAMES),
    copy: DEMO_AGENT_COPY,
    // Needs the post-production trio (text_to_speech / video_merge_audio /
    // video_subtitle) plus browser_record's workspace clip copy — all 0.29.0.
    minRuntimeVersion: "0.29.0",
    // Same posture as the browser specialist: sessions persist in the agent's
    // own browser profile, and saved sign-ins surface through the
    // browser-credential lane rather than a checklist row.
    connections: [],
    provision: { kind: "instant" },
  },
  {
    slug: "gws",
    introducedOn: "2026-07-09",
    // 1.7.0: the guided Google Cloud project setup in chat, as Google Ads Max
    // and Google Analytics Ana have (docs/integrations/google-own-app.md,
    // "Guided setup in chat"). Its skill, `google-app-setup`, is not in
    // `skillNames` below: the google-workspace bundle brings it from the
    // image whose copy has the Google Workspace lane (0.364.0), and listing it
    // here would attach the older, Analytics-only copy on an agent computer
    // that has not updated yet. For the same reason this bump raises no
    // `minRuntimeVersion`: on an older image the prompt's new lines find no
    // skill and the card's own written guide is what the person follows, as
    // before.
    version: "1.7.0",
    changelog: [
      { version: "1.7.0", summary: "Guides you through setting up your agent computer's own Google Cloud project for Google Workspace in chat, one step per message: required before the first sign-in in the Mac app, optional in the cloud. You do each step in Google Cloud yourself, and the Client secret goes only into the connect card, never the chat." },
      { version: "1.6.0", summary: "Can use Gmail one-time codes and invoice-specific temporary passwords for an authorized task, including a handoff to another agent on this agent computer when requested. Reusable account passwords still use secure sign-in." },
      { version: "1.5.0", summary: PERSONA_ORIGIN_CHANGELOG_SUMMARY },
      { version: "1.4.0", summary: PERSONA_CHANGELOG_SUMMARY },
      {
        version: "1.3.0",
        summary: BASE_TOOLS_CHANGELOG_SUMMARY,
      },
      {
        version: "1.2.0",
        summary: "The default model is now GPT-5.6 Terra.",
      },
      {
        version: "1.1.0",
        summary:
          "Retires the gws-workflow recipe skills — the `gws workflow` helper commands still work and `gws workflow --help` documents them.",
      },
      {
        version: "1.0.1",
        summary: "The example-request chips on the profile card now show a copy icon.",
      },
      { version: "1.0.0", summary: "Initial Google Workspace specialist." }],
    icon: "LayoutGrid",
    logo: "/logo/google.jpg",
    category: "Productivity",
    model: DEFAULT_SPECIALIST_MODEL,
    toolNames: withDefaultAgentTools(GWS_AGENT_TOOL_NAMES),
    copy: GWS_AGENT_COPY,
    minRuntimeVersion: BASE_TOOLS_MIN_RUNTIME_VERSION,
    // The official `gws-*` Agent Skills are copied onto the volume by the
    // gws-cli install script and published by its post-install import; this
    // static list attaches them (an id that failed to import resolves to
    // nothing at materialize time, which is safe). Only the direct CLI skills
    // ship — the upstream repo's persona-*/recipe-* skills are deliberately
    // excluded — and the list covers exactly the services the OAuth scopes in
    // src/lib/serverless/gws-oauth.ts grant; extending one means extending
    // the other (and bumping `version`).
    skillNames: GWS_SKILL_NAMES,
    skills: {
      summary: "Official Google Workspace skill bundle",
      areas: [
        "Gmail",
        "Calendar",
        "Drive",
        "Docs",
        "Sheets",
        "Slides",
        "Tasks",
        "Contacts",
        "Forms",
      ],
    },
    // Auth is the per-agent Google OAuth connection (Connect Google card on
    // the agent's page) — no MCP connection rows to pre-create. Full
    // workspace consent (no scope): the specialist drives the whole CLI.
    connections: [],
    lanes: [{ lane: "gws" }],
    provision: { kind: "cli", toolKey: "gws-cli" },
  },
  {
    slug: "google-calendar-docs",
    introducedOn: "2026-11-18",
    version: "1.0.0",
    changelog: [{ version: "1.0.0", summary: "Initial Google Calendar & Docs specialist." }],
    icon: "CalendarDays",
    logo: "/logo/google.jpg",
    category: "Productivity",
    model: DEFAULT_SPECIALIST_MODEL,
    // Google Workspace without Gmail and full Drive: Calendar, Tasks, Docs,
    // Sheets, Slides, Forms and Contacts through the same `gws` CLI as Sam,
    // on a consent made only of scopes Google verifies without a security
    // assessment, signed in through her OWN Google app — the one we get
    // verified, so people connect with no warning screen
    // (docs/plans/app-verification.md, "Google: two apps"). Sam stays the
    // full suite on his app, never submitted, trusted by each Workspace
    // organization's admin (docs/integrations/gws-admin-trust.md).
    toolNames: withDefaultAgentTools(GOOGLE_CALENDAR_DOCS_AGENT_TOOL_NAMES),
    copy: GOOGLE_CALENDAR_DOCS_AGENT_COPY,
    // The `gws` CLI and its skills are built into every image from 0.210.0,
    // so nothing installs: the skills are already in the library.
    minRuntimeVersion: "0.210.0",
    skillNames: GOOGLE_CALENDAR_DOCS_SKILL_NAMES,
    skills: {
      summary: "Official Google Workspace skills for Calendar, Docs and more",
      areas: ["Calendar", "Tasks", "Docs", "Sheets", "Slides", "Forms", "Contacts"],
    },
    // Auth is the agent's own Google connection (the "Connect Google
    // Workspace" card on its page, or `request_connection` lane 'gws' in
    // chat), narrowed to the `calendar-docs` preset. No MCP rows.
    connections: [],
    lanes: [{ lane: "gws", scope: "calendar-docs" }],
    provision: { kind: "instant" },
  },
  {
    slug: "salesforce",
    introducedOn: "2026-08-19",
    version: "1.3.0",
    changelog: [
      { version: "1.3.0", summary: AGENT_OS_RENAME_CHANGELOG_SUMMARY },
      { version: "1.2.0", summary: PERSONA_ORIGIN_CHANGELOG_SUMMARY },
      { version: "1.1.0", summary: PERSONA_CHANGELOG_SUMMARY },
      { version: "1.0.0", summary: "Initial Salesforce data specialist." },
    ],
    icon: "Database",
    logo: "/logo/salesforce.png",
    category: "CRM",
    model: DEFAULT_SPECIALIST_MODEL,
    toolNames: withDefaultAgentTools(SALESFORCE_AGENT_TOOL_NAMES),
    copy: SALESFORCE_AGENT_COPY,
    // `sf_pull_auth` first ships in runtime image 0.50.0 — an older runtime's
    // editor rejects the unknown tool id.
    minRuntimeVersion: "0.50.0",
    // The `salesforce-export` skill is written onto the volume by the sf-cli
    // install script and published by its post-install import; this static
    // list attaches it (an id that failed to import resolves to nothing at
    // materialize time, which is safe).
    skillNames: ["salesforce-export"],
    skills: {
      summary: "Bundled Salesforce data-export skill",
      // Universal identifiers, verbatim across locales (like the gws areas).
      areas: ["SOQL", "Bulk API", "CSV"],
    },
    // Auth is the per-agent Salesforce connection (the "Salesforce" card on
    // the agent's page, lane `salesforce`): the sf CLI cannot complete a
    // browser login on the agent computer, so the operator mints an auth URL
    // on their own machine and pastes it into the card. The workspace-wide
    // SFDX_AUTH_URL (Settings → Keychain) is the fallback — `optional: true`
    // plus the lane entry, the exa-research pattern: the hub only sees
    // workspace secrets, so an amber "Not set" would contradict the agent's
    // own connect card.
    requiredSecrets: [
      {
        key: "SFDX_AUTH_URL",
        optional: true,
        summary:
          "Optional agent computer-wide fallback. Each agent normally connects its own org (the \"Salesforce\" card on its page); set SFDX_AUTH_URL under Settings → Keychain only to share one org connection across agents. The value is the force:// URL from running `sf org login web --alias agent-os` then `sf org auth show-sfdx-auth-url --target-org agent-os` on your own computer.",
      },
    ],
    connections: [],
    lanes: [{ lane: "salesforce" }],
    provision: { kind: "cli", toolKey: "sf-cli" },
  },
  {
    slug: "aws",
    introducedOn: "2026-10-22",
    version: "1.0.0",
    changelog: [
      {
        version: "1.0.0",
        summary:
          "Initial AWS specialist: inventories resources, reads logs and metrics, and explains costs through the official AWS CLI, making changes only after you approve them.",
      },
    ],
    icon: "Cloud",
    category: "Coding",
    model: DEFAULT_SPECIALIST_MODEL,
    toolNames: withDefaultAgentTools(AWS_AGENT_TOOL_NAMES),
    copy: AWS_AGENT_COPY,
    // `aws_pull_auth` first ships in runtime image 0.161.0 — an older
    // runtime's editor rejects the unknown tool id.
    minRuntimeVersion: "0.161.0",
    // The `aws-cli` skill is written onto the volume by the aws-cli install
    // script and published by its post-install import; this static list
    // attaches it (an id that failed to import resolves to nothing at
    // materialize time, which is safe).
    skillNames: ["aws-cli"],
    skills: {
      summary: "Bundled AWS CLI operations skill",
      // Universal identifiers, verbatim across locales (like the sf areas).
      areas: ["EC2", "S3", "Lambda", "CloudWatch", "Cost Explorer"],
    },
    // Auth is the per-agent AWS connection (the "AWS" card on the agent's
    // page, lane `aws`): an IAM access key is an identity with a permission
    // boundary, so each agent holds its own. The workspace-wide pair
    // (Settings → Keychain) is the fallback — `optional: true` plus the lane
    // entry, the salesforce pattern: the hub only sees workspace secrets.
    requiredSecrets: [
      {
        key: "AWS_ACCESS_KEY_ID",
        optional: true,
        summary:
          "Optional agent computer-wide fallback. Each agent normally connects its own IAM access key (the \"AWS\" card on its page); set AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY under Settings → Keychain only to share one key across agents. Use a dedicated IAM user with only the permissions the agents need.",
      },
    ],
    connections: [],
    lanes: [{ lane: "aws" }],
    provision: { kind: "cli", toolKey: "aws-cli" },
  },
  {
    slug: "supabase",
    introducedOn: "2026-10-30",
    version: "1.0.0",
    changelog: [
      {
        version: "1.0.0",
        summary:
          "Initial Supabase specialist: inspects schemas and data with read-only SQL, checks migrations and Edge Functions, and generates types through the official Supabase CLI, changing a project only after you approve.",
      },
    ],
    icon: "Database",
    logo: "/logo/supabase.svg",
    category: "Coding",
    model: DEFAULT_SPECIALIST_MODEL,
    toolNames: withDefaultAgentTools(SUPABASE_AGENT_TOOL_NAMES),
    copy: SUPABASE_AGENT_COPY,
    // `supabase_pull_auth` first ships in runtime image 0.201.0 — an older
    // runtime's editor rejects the unknown tool id.
    minRuntimeVersion: "0.201.0",
    // The `supabase-cli` skill (and the read-only `supabase-sql` helper it
    // documents) are written onto the volume by the supabase-cli install
    // script and published by its post-install import; this static list
    // attaches the skill (an id that failed to import resolves to nothing at
    // materialize time, which is safe).
    skillNames: ["supabase-cli"],
    skills: {
      summary: "Bundled Supabase CLI skill and read-only SQL helper",
      // Universal identifiers, verbatim across locales (like the aws areas).
      areas: ["Postgres", "Migrations", "Edge Functions", "TypeScript types"],
    },
    // Auth is the per-agent Supabase connection (the "Supabase" card on the
    // agent's page, lane `supabase`): an access token acts with its account's
    // role in every organization it belongs to, so each agent holds its own.
    // The agent computer-wide token (Settings → Keychain) is the fallback —
    // `optional: true` plus the lane entry, the aws pattern: the hub only sees
    // workspace secrets.
    requiredSecrets: [
      {
        key: "SUPABASE_ACCESS_TOKEN",
        optional: true,
        summary:
          "Optional agent computer-wide fallback. Each agent normally connects its own access token (the \"Supabase\" card on its page); set SUPABASE_ACCESS_TOKEN under Settings → Keychain only to share one token across agents. A token acts with its account's role, so a read-only member is the safe choice.",
      },
    ],
    connections: [],
    lanes: [{ lane: "supabase" }],
    provision: { kind: "cli", toolKey: "supabase-cli" },
  },
  {
    slug: "landing-page",
    introducedOn: "2026-12-08",
    version: "1.2.0",
    changelog: [
      {
        version: "1.2.0",
        summary:
          "Opens the page it is building in its own browser, so you can watch it and click through the draft in the Browser tab beside the chat before anything is uploaded.",
      },
      {
        version: "1.1.0",
        summary:
          "Connects to your Cloudflare account with its own token, uploads each change as a version with its own preview link, and publishes the version you approved.",
      },
      { version: "1.0.0", summary: "Create and review landing pages before approving publication." },
    ],
    icon: "LayoutTemplate",
    category: "Marketing",
    model: DEFAULT_SPECIALIST_MODEL,
    copy: LANDING_PAGE_COPY,
    setup: { kickoff: {
      en: "Help me set up my landing page. Check my GitHub repository, Cloudflare Worker and existing blog, and show me how to review a change before publishing.",
      ja: "ランディングページの準備を手伝って。GitHub リポジトリ、Cloudflare Worker、既存ブログの場所と、公開前に変更を確認する方法を整理したい。",
      "zh-CN": "帮我准备落地页。先核对我的 GitHub 仓库、Cloudflare Worker 和既有博客，再告诉我如何在发布前预览修改。",
    } },
    // Two identities, both this agent's own: GitHub for the source, and a
    // Cloudflare API token (the "Cloudflare" card, lane `cloudflare`) that
    // `wrangler` uploads versions and publishes the approved one with. The
    // `cloudflare-cli` skill is written onto the volume by the cloudflare-cli
    // install, which hiring Lea runs; `cloudflare_pull_auth` first ships in
    // runtime image 0.375.0. The GitHub card starts on `write`: read & write
    // on the repositories picked on GitHub, which is exactly "write access
    // limited to the customer's repository" the landing-page skill asks for.
    //
    // The browser tools are Browser Ben's, as for Cody and Ada (v1.2.0): the
    // Chromium in the agent computer, this agent's own session. Holding them
    // is what gives Lea's chat the Browser tab, where the person watches the
    // draft served by `astro dev` at `localhost` before any upload.
    // `browser_link` and the cloud Browser tab need 0.370.0, below the
    // 0.375.0 floor already set.
    toolNames: withDefaultAgentTools([
      ...GITHUB_AGENT_TOOL_NAMES,
      "cloudflare_pull_auth",
      ...BROWSER_AGENT_TOOL_NAMES,
    ]),
    lanes: [{ lane: "github", scope: "write" }, { lane: "cloudflare" }],
    skillNames: ["landing-page", "github", "git-workspace", "cloudflare-cli"],
    minRuntimeVersion: "0.375.0",
    requiredSecrets: [
      {
        key: "CLOUDFLARE_API_TOKEN",
        optional: true,
        summary:
          "Optional agent computer-wide fallback. Each agent normally connects its own token (the \"Cloudflare\" card on its page); set CLOUDFLARE_API_TOKEN under Settings → Keychain only to share one token across agents. Make it from the Edit Cloudflare Workers template, for one account, with an expiry.",
      },
    ],
    connections: [],
    provision: { kind: "cli", toolKey: "cloudflare-cli" },
  },
  {
    slug: "vercel",
    introducedOn: "2026-10-30",
    version: "1.0.0",
    changelog: [
      {
        version: "1.0.0",
        summary:
          "Initial Vercel specialist: checks deployments, finds why a build failed, and reviews environment variables and domains through the official Vercel CLI, deploying, promoting or rolling back only after you approve.",
      },
    ],
    icon: "Rocket",
    logo: "/logo/vercel.svg",
    category: "Coding",
    model: DEFAULT_SPECIALIST_MODEL,
    toolNames: withDefaultAgentTools(VERCEL_AGENT_TOOL_NAMES),
    copy: VERCEL_AGENT_COPY,
    // `vercel_pull_auth` first ships in runtime image 0.201.0 — an older
    // runtime's editor rejects the unknown tool id.
    minRuntimeVersion: "0.201.0",
    // The `vercel-cli` skill (and the read-only `vercel-api` helper it
    // documents) are written onto the volume by the vercel-cli install script
    // and published by its post-install import; this static list attaches the
    // skill.
    skillNames: ["vercel-cli"],
    skills: {
      summary: "Bundled Vercel CLI skill and read-only API helper",
      areas: ["Deployments", "Build logs", "Environment variables", "Domains"],
    },
    // Auth is the per-agent Vercel connection (the "Vercel" card on the agent's
    // page, lane `vercel`); the agent computer-wide token is the optional
    // fallback, as for supabase above.
    requiredSecrets: [
      {
        key: "VERCEL_TOKEN",
        optional: true,
        summary:
          "Optional agent computer-wide fallback. Each agent normally connects its own token (the \"Vercel\" card on its page); set VERCEL_TOKEN under Settings → Keychain only to share one token across agents. A team token works with the whole Vercel CLI; a token for one project can only read.",
      },
    ],
    connections: [],
    lanes: [{ lane: "vercel" }],
    provision: { kind: "cli", toolKey: "vercel-cli" },
  },
  {
    slug: "reviews",
    introducedOn: "2026-06-18",
    version: "1.9.0",
    changelog: [
      {
        version: "1.9.0",
        summary:
          "Runs more of the business profile: performance numbers and search terms, posts (updates, events and offers), photos, and editing the description, phone, website and hours. Each public change is shown to you first.",
      },
      {
        version: "1.8.0",
        summary:
          "Connecting Google now happens on a card right in the chat, also when the agent runs on a ChatGPT plan: no QR code or Done button.",
      },
      {
        version: "1.7.0",
        summary:
          "After you sign in with Google, the agent shows a Done button to click instead of asking you to type that you're finished.",
      },
      { version: "1.6.0", summary: PERSONA_ORIGIN_CHANGELOG_SUMMARY },
      { version: "1.5.0", summary: PERSONA_CHANGELOG_SUMMARY },
      {
        version: "1.4.0",
        summary: BASE_TOOLS_CHANGELOG_SUMMARY,
      },
      {
        version: "1.3.0",
        summary: "The default model is now GPT-5.6 Terra.",
      },
      {
        version: "1.2.3",
        summary: "The example-request chips on the profile card now show a copy icon.",
      },
      {
        version: "1.2.2",
        summary: "The example requests on the profile card now copy to the clipboard on click.",
      },
      {
        version: "1.2.1",
        summary:
          "Redesigns the profile card around the agent's job — a review-and-reply scene (also fixes the card not arriving on reinstall).",
      },
      {
        version: "1.2.0",
        summary: "Adds the agent's profile card — the visual introduction on its chat page.",
      },
      {
        version: "1.1.0",
        summary:
          "Per-member Google sign-in with the unified web auth flow (the agent's in-chat auth now matches the Connect Google banner).",
      },
      { version: "1.0.0", summary: "Initial Google Business Profile reviews specialist." },
    ],
    icon: "Star",
    logo: "/logo/google.jpg",
    category: "Operations",
    model: DEFAULT_SPECIALIST_MODEL,
    // GBP_AGENT_TOOL_NAMES already carries the baseline tools (the legacy gbp
    // post-install path uses it directly); the wrapper dedupes.
    toolNames: withDefaultAgentTools(GBP_AGENT_TOOL_NAMES),
    copy: GBP_AGENT_COPY,
    // The gbp_performance / posts / listing / photos / delete tools first
    // ship in runtime image 0.327.0.
    minRuntimeVersion: "0.327.0",
    // Google authorization is completed by chatting with the agent (the
    // sign-in QR is shown inside the conversation and opens the web OAuth
    // consent), not a connection card — so no managed connection surfaces on
    // the detail page.
    connections: [],
    lanes: [{ lane: "gbp" }],
    // Instant, not CLI: the gbp_* tools are baked into the runtime image and
    // nothing on the runtime gates on an install — the legacy `gbp` runtime
    // tool only wrote an activation marker. Kept installable-free so members
    // can add it without an admin "install" that does nothing.
    provision: { kind: "instant" },
  },
  {
    slug: "office",
    introducedOn: "2026-06-18",
    // Renamed from `excel` at 2.0.0. Instances installed under the old slug
    // (`template_id='excel'`, agent slug `excel-<hash>`) keep resolving here and
    // migrate through the ordinary update flow — the apply re-stamps
    // `template_id` to `office` while leaving the agent's own slug, and so its
    // chat history and memory, untouched. See `legacySlugs` in `types.ts`.
    legacySlugs: ["excel"],
    // MUST stay ahead of the retired `excel` template's last version (1.3.0):
    // update detection compares against the version stamped on the instance, so
    // a 1.x here would read as older and never surface an update to them.
    version: "2.2.0",
    changelog: [
      { version: "2.2.0", summary: PERSONA_ORIGIN_CHANGELOG_SUMMARY },
      { version: "2.1.0", summary: PERSONA_CHANGELOG_SUMMARY },
      {
        version: "2.0.0",
        summary:
          "Now the Office Specialist: it writes Word documents and slide decks as well as spreadsheets, and reads any document you send it — including PDFs and legacy .doc/.xls/.ppt — as text it can work with.",
      },
      {
        version: "1.3.0",
        summary: BASE_TOOLS_CHANGELOG_SUMMARY,
      },
      {
        version: "1.2.0",
        summary: "The default model is now GPT-5.6 Terra.",
      },
      {
        version: "1.1.2",
        summary: "The example-request chips on the profile card now show a copy icon.",
      },
      {
        version: "1.1.1",
        summary: "The example requests on the profile card now copy to the clipboard on click.",
      },
      {
        version: "1.1.0",
        summary: "Adds the agent's profile card — the visual introduction on its chat page.",
      },
      { version: "1.0.0", summary: "Initial Excel specialist." },
    ],
    icon: "FileText",
    logo: "/logo/office.png",
    category: "Productivity",
    model: DEFAULT_SPECIALIST_MODEL,
    // No job-specific first-party tools: the specialist works through the
    // built-in document skills plus the always-available workspace tools
    // (filesystem + execute_command). Only the baseline tools are attached.
    toolNames: withDefaultAgentTools([]),
    // All four ship with the runtime and are published to every tenant on boot
    // (skill-bootstrap), so they can be attached at create time. `docx`, `pptx`
    // and `doc-to-markdown` need the stack baked into image 0.11.0 —
    // python-docx/python-pptx, LibreOffice Writer/Impress, and the `anydoc`
    // CLI — hence the minRuntimeVersion below.
    skillNames: ["xlsx", "docx", "pptx", "doc-to-markdown"],
    copy: OFFICE_AGENT_COPY,
    minRuntimeVersion: "0.11.0",
    // The real skills it ships with. Show their actual ids rather than invented
    // capability labels.
    skills: {
      summary: "Built-in document skills",
      areas: ["xlsx", "docx", "pptx", "doc-to-markdown"],
    },
    // Nothing to authorize: documents are produced in the workspace sandbox.
    connections: [],
    provision: { kind: "instant" },
  },
  {
    slug: "zengin",
    introducedOn: "2026-06-20",
    version: "1.7.0",
    changelog: [
      { version: "1.7.0", summary: PERSONA_ORIGIN_CHANGELOG_SUMMARY },
      { version: "1.6.0", summary: PERSONA_CHANGELOG_SUMMARY },
      {
        version: "1.5.0",
        summary:
          "Reading scanned documents now runs on the agent computer's connected ChatGPT subscription — an OpenAI API key is only needed when no subscription is connected.",
      },
      {
        version: "1.4.0",
        summary: BASE_TOOLS_CHANGELOG_SUMMARY,
      },
      {
        version: "1.3.0",
        summary: "The default model is now GPT-5.6 Terra.",
      },
      {
        version: "1.2.3",
        summary: "The example-request chips on the profile card now show a copy icon.",
      },
      {
        version: "1.2.2",
        summary: "The example requests on the profile card now copy to the clipboard on click.",
      },
      {
        version: "1.2.1",
        summary:
          "Redesigns the profile card around the agent's job — the fixed-length transfer record, verified field by field.",
      },
      {
        version: "1.2.0",
        summary: "Adds the agent's profile card — the visual introduction on its chat page.",
      },
      {
        version: "1.1.0",
        summary:
          "Consolidates multiple invoices to the same account into one transfer (with a merge confirmation); uses the renamed data_table tool.",
      },
      { version: "1.0.0", summary: "Initial Zengin transfer-file specialist." },
    ],
    icon: "Landmark",
    category: "Operations",
    model: DEFAULT_SPECIALIST_MODEL,
    // `zengin_ocr` is the dedicated structured payment-extraction tool
    // (vision on this agent's own model); `data_table` is the general validated table tool used to keep
    // the persistent payee master current. PDF reading/splitting (`pdftotext` /
    // `pdftoppm`) comes from the always-available workspace tools (Poppler is
    // baked into the runtime image), so no first-party tool is needed for it.
    // A fast OCR tool is intentionally NOT attached — that path hallucinated
    // digits, which is exactly what this specialist removes.
    // `exa_web_search` is a last-resort BACKUP to disambiguate a bank/branch
    // *name* when the bundled code dataset can't match it — the code itself is
    // still resolved from the authoritative dataset, never taken off the web.
    toolNames: withDefaultAgentTools(["zengin_ocr", "data_table", "exa_web_search"]),
    // The `zengin` skill ships with the runtime and is published to every tenant
    // on boot (skill-bootstrap), so it can be attached at create time.
    skillNames: ["zengin"],
    copy: ZENGIN_AGENT_COPY,
    // 0.6.15 is where `zengin_ocr` started inheriting the caller's credential
    // lane (#336) — above the base-tools floor, because this version's copy
    // promises the ChatGPT subscription can pay for OCR. On an older image the
    // tool is OPENAI_API_KEY-only, so the auto-update sweep should skip it.
    minRuntimeVersion: "0.6.15",
    skills: {
      summary: "Built-in Zengin transfer-file skill",
      areas: ["zengin"],
    },
    // `zengin_ocr` runs vision on the CALLING agent's own model and lane
    // (apps/mastra-runtime/src/tools/ocr-lane.ts): an agent on a
    // `codex/*` model spends the workspace's ChatGPT subscription first and
    // falls back to the metered key; anything else needs the key. Fresh
    // instances are seeded on `codex/*` whenever a subscription is connected
    // (`preferredSeedModel`), so the key is a fallback, not a hard requirement —
    // marked `optional` for the same reason as EXA_API_KEY: the hub only sees
    // workspace secrets, so an amber "Not set" would contradict a workspace
    // whose subscription already pays for OCR.
    requiredSecrets: [
      {
        key: "OPENAI_API_KEY",
        optional: true,
        summary:
          "Reading scanned documents (zengin_ocr, vision on this agent's own model) is paid for by the agent computer's connected ChatGPT subscription when this agent runs on a codex/* model. Set an OpenAI API key under Settings → Providers (OPENAI_API_KEY) if no subscription is connected, or as the fallback for when it hits its usage limit. Born-digital PDFs are read without either.",
      },
      {
        key: "EXA_API_KEY",
        optional: true,
        summary:
          "Optional. Powers the exa_web_search backup for identifying a bank/branch when the bundled code data can't match it. Set under Settings → Keychain (EXA_API_KEY); without it the specialist still works from the bundled dataset.",
      },
    ],
    // Nothing to authorize: the file is built from uploaded files in the workspace sandbox.
    connections: [],
    provision: { kind: "instant" },
  },
  {
    slug: "github",
    introducedOn: "2026-07-28",
    version: "1.3.0",
    changelog: [
      { version: "1.3.0", summary: PERSONA_ORIGIN_CHANGELOG_SUMMARY },
      { version: "1.2.0", summary: PERSONA_CHANGELOG_SUMMARY },
      {
        version: "1.1.0",
        summary:
          "Clones each repository once into a shared per-agent store and reuses it across threads, doing branch work in per-thread worktrees instead of a fresh clone per thread (new `git-workspace` skill).",
      },
      { version: "1.0.0", summary: "Initial GitHub specialist." },
    ],
    icon: "GitPullRequest",
    logo: "/logo/github.svg",
    category: "Coding",
    model: DEFAULT_SPECIALIST_MODEL,
    // All GitHub work happens through the `gh` CLI and `git` in the agent's
    // shell — `gh` is baked into the runtime image, so there is nothing to
    // install. `github_pull_token` is the one platform-side piece: it writes
    // the agent's credential into its own `gh` config home, so each agent acts
    // as ITS OWN connected GitHub account.
    toolNames: withDefaultAgentTools(GITHUB_AGENT_TOOL_NAMES),
    copy: GITHUB_AGENT_COPY,
    // The shared-checkout `git-workspace` skill first ships in image 0.22.0 —
    // an older runtime doesn't have it to attach (`github_pull_token` and the
    // `github` skill themselves are 0.6.18).
    minRuntimeVersion: "0.22.0",
    // Both skills ship with the runtime and are published to every tenant on
    // boot (skill-bootstrap), so they can be attached at create time.
    skillNames: ["github", "git-workspace"],
    skills: {
      summary: "Built-in GitHub CLI and shared repository checkout skills",
      areas: ["Repositories", "Issues", "Pull requests", "Code review", "Actions"],
    },
    // Auth is the per-agent GitHub OAuth connection ("Connect GitHub" card on
    // the agent's page) — no MCP connection rows to pre-create. No lane scope:
    // the specialist does write work (opens PRs), so it takes the full `repo`
    // preset; a review-only agent can declare `scope: "read"` instead, and one
    // that works in a single repository `scope: "write"` (Lea does).
    connections: [],
    lanes: [{ lane: "github" }],
    // Instant, not CLI: `gh` is in the base image and `github_pull_token` is a
    // baked runtime tool, so nothing needs installing on the volume.
    provision: { kind: "instant" },
  },
  {
    slug: "sentry",
    introducedOn: "2026-09-28",
    version: "1.0.0",
    changelog: [{ version: "1.0.0", summary: "Initial Sentry error-triage specialist." }],
    icon: "Bug",
    logo: "/logo/sentry.svg",
    category: "Coding",
    model: DEFAULT_SPECIALIST_MODEL,
    // No first-party tools: everything arrives from the connected Sentry MCP
    // (`mcp.sentry.dev`, DCR one-click) — issues, events, traces, releases,
    // monitors, docs, and Seer. The server's own tool descriptions are
    // detailed, and no official Sentry Agent Skill exists to vendor.
    toolNames: withDefaultAgentTools(SENTRY_AGENT_TOOL_NAMES),
    copy: SENTRY_AGENT_COPY,
    minRuntimeVersion: BASE_TOOLS_MIN_RUNTIME_VERSION,
    connections: [
      {
        kind: "mcp",
        catalogId: "sentry",
        summary: "Issues, events, traces & releases in your Sentry organizations",
      },
    ],
    provision: { kind: "instant" },
  },
  {
    slug: "claude-code",
    introducedOn: "2026-07-31",
    version: "1.15.3",
    changelog: [
      {
        version: "1.15.3",
        summary:
          "A run now installs the project's missing dependencies itself, and when the project uses a package manager that isn't installed (pnpm, for example), it uses it through corepack.",
      },
      {
        version: "1.15.2",
        summary:
          "When the project's own dependencies aren't installed yet, it installs them before building, and it installs what you ask it to. It still adds no test tool and downloads no browser on its own.",
      },
      {
        version: "1.15.1",
        summary:
          "When it starts something new, it makes the folder for the work first and only then starts the run there, so the run no longer fails at its first try.",
      },
      {
        version: "1.15.0",
        summary:
          "When it has built something you open in a browser, it leaves the page open in the Browser tab beside the chat, where you see it live and can click through it, now in Agent OS Cloud too. It sends a screenshot only when you ask for one, and in a chat app such as Slack or Lark its reply has a button that opens its browser live in Agent OS.",
      },
      {
        version: "1.14.0",
        summary:
          "When your project already has Playwright or another headless browser installed, it has Claude Code check how a page looks with it: screenshots it takes and looks at, reported apart from its checks of the HTML. It still installs and downloads nothing. In a folder on your Mac, the dev server is started on the Mac so that it is still there after the run and the Browser tab's Stop can end it.",
      },
      {
        version: "1.13.2",
        summary:
          "Code you paste or attach is enough to work from again: it answers from it instead of first asking where the rest of the project is.",
      },
      {
        version: "1.13.1",
        summary:
          "Before asking which code you mean, it now looks in the chat's work folder and the repositories it already has, and tells you where it looked when what you named isn't there.",
      },
      {
        version: "1.13.0",
        summary:
          "Sends every request about your code to Claude Code, questions and opinions included, instead of answering some from the message alone. It passes your words on unchanged with the files and pictures you attached, and asks which codebase you mean when the chat has none yet.",
      },
      {
        version: "1.12.0",
        summary:
          "Reports back when a Claude Code run it started in the background ends. Before, a run it put in the background itself could end with nobody told, so the chat stopped at its promise to report.",
      },
      {
        version: "1.11.0",
        summary:
          "Every Claude Code run in a chat now goes to the background by itself, so it is never cut off at a time limit and its steps show live in the chat. A run that finishes within 30 seconds still answers in the same reply.",
      },
      {
        version: "1.10.0",
        summary:
          "Starts a Claude Code run that writes or changes something in the background from the first try, so it is no longer cut off at a time limit and started over. A run that was cut off is not tried again the same way. It also tells Claude Code not to install test tools or download a browser to check a page, because it checks the page in its own browser.",
      },
      {
        version: "1.9.0",
        summary:
          "Checks what it builds in its own browser before it reports, and shows you a screenshot. A web server it starts now runs as its own background command, so the page stays up after the Claude Code run ends.",
      },
      {
        version: "1.8.0",
        summary:
          "Hands Claude Code a fuller task: what done means, a check it can run by itself, and to stop and say so instead of guessing. Reads how each run ended before trusting its reply, so a refused action or a failed run no longer passes as done. A follow-up continues the same Claude Code session, and a long task no longer breaks on quotes in the command.",
      },
      {
        version: "1.7.0",
        summary:
          "Code from outside the team (a pull request from a fork, a repository the connected GitHub account cannot push to) now gets a read-only Claude Code run instead of full auto. The agent also prepares and checks its worktree before a run and before a push, and reruns or asks when a run fails instead of quietly writing the code by hand. On a long run it can ask to be woken when the run finishes instead of checking every 30 seconds. It no longer mentions a pasted token: the Claude Code card walks you through connecting, which on a personal agent computer is Claude Code's own sign-in.",
      },
      { version: "1.6.0", summary: AGENT_OS_RENAME_CHANGELOG_SUMMARY },
      { version: "1.5.0", summary: PERSONA_ORIGIN_CHANGELOG_SUMMARY },
      { version: "1.4.0", summary: PERSONA_CHANGELOG_SUMMARY },
      {
        version: "1.3.0",
        summary:
          "Reuses one shared clone per repository across threads and runs Claude Code from a per-thread worktree, instead of cloning the repository again in every thread (new `git-workspace` skill).",
      },
      {
        version: "1.2.0",
        summary:
          "Claude Code sessions now run in full auto mode: they apply edits and run the commands the task needs (tests, builds, git and gh) themselves, instead of being refused mid-run.",
      },
      {
        version: "1.1.0",
        summary:
          "Long `claude` runs now execute in the background with live progress updates in chat, instead of going silent until the foreground timeout.",
      },
      { version: "1.0.0", summary: "Initial Claude Code coding specialist." },
    ],
    icon: "Terminal",
    logo: "/logo/claude.svg",
    category: "Coding",
    model: DEFAULT_SPECIALIST_MODEL,
    // All the coding work happens through the `claude` CLI in the agent's
    // shell (put on the volume by the `claude-code` runtime tool install);
    // `claude_code_pull_token` is the platform-side piece — it writes the
    // Claude-subscription token connected to THIS agent. Unlike Codex's
    // workspace-level ChatGPT subscription, the Claude credential is a
    // PER-AGENT lane (`claude-code` → "Connect Claude Code" card): the user
    // runs the official `claude setup-token` on their own machine and pastes
    // the token on the agent's page, so one member's subscription never
    // powers another member's agent.
    //
    // GitHub rides the same per-agent lane the github/codex specialists
    // use (`github_pull_token` → "Connect GitHub" card).
    //
    // The browser tools are Browser Ben's (v1.8.0): the same Chromium in the
    // agent computer, this agent's own session. It opens what it built at
    // `localhost` there and checks it before reporting, in the cloud and in
    // the Mac app alike.
    toolNames: withDefaultAgentTools([...CLAUDE_CODE_AGENT_TOOL_NAMES, ...BROWSER_AGENT_TOOL_NAMES]),
    copy: CLAUDE_CODE_AGENT_COPY,
    // The v1.11.0 prompt says a chat's `claude -p` run goes to the background
    // by itself, which the agent computer does from 0.348.0
    // (coding-run-background.ts): on an older one such a run would stay in
    // the foreground and be cut off at its timeout. The browser tools (v1.8.0)
    // need 0.159.0, `git-workspace` 0.22.0 and `claude_code_pull_token` 0.7.4.
    minRuntimeVersion: "0.348.0",
    skillNames: ["git-workspace"],
    skills: {
      summary: "Built-in shared repository checkout skill",
      areas: ["Git checkouts"],
    },
    connections: [],
    lanes: [{ lane: "claude-code" }, { lane: "github" }],
    provision: { kind: "cli", toolKey: "claude-code" },
  },
  {
    slug: "codex",
    introducedOn: "2026-09-07",
    version: "1.11.3",
    changelog: [
      {
        version: "1.11.3",
        summary:
          "A run now installs the project's missing dependencies itself, and when the project uses a package manager that isn't installed (pnpm, for example), it uses it through corepack.",
      },
      {
        version: "1.11.2",
        summary:
          "When the project's own dependencies aren't installed yet, it installs them before building, and it installs what you ask it to. It still adds no test tool and downloads no browser on its own.",
      },
      {
        version: "1.11.1",
        summary:
          "When it starts something new, it makes the folder for the work first and only then starts the run there, so the run no longer fails at its first try.",
      },
      {
        version: "1.11.0",
        summary:
          "In the Mac app, in a chat with a folder on your Mac, it can now look at and work in the apps on that Mac: ask it to check the Slack app for unread messages, say, and it hands that to Codex on the Mac, which uses its Computer Use. Codex uses only the apps you set to Always allow for Computer Use in the ChatGPT desktop app, and when an app isn't allowed yet, it tells you how to allow it.",
      },
      {
        version: "1.10.0",
        summary:
          "When it has built something you open in a browser, it leaves the page open in the Browser tab beside the chat, where you see it live and can click through it, now in Agent OS Cloud too. It sends a screenshot only when you ask for one, and in a chat app such as Slack or Lark its reply has a button that opens its browser live in Agent OS.",
      },
      {
        version: "1.9.0",
        summary:
          "When your project already has Playwright or another headless browser installed, it has Codex check how a page looks with it: screenshots it takes and looks at, reported apart from its checks of the HTML. It still installs and downloads nothing. In a folder on your Mac, the dev server is started on the Mac so that it is still there after the run and the Browser tab's Stop can end it.",
      },
      {
        version: "1.8.2",
        summary:
          "Code you paste or attach is enough to work from again: it answers from it instead of first asking where the rest of the project is.",
      },
      {
        version: "1.8.1",
        summary:
          "Before asking which code you mean, it now looks in the chat's work folder and the repositories it already has, and tells you where it looked when what you named isn't there.",
      },
      {
        version: "1.8.0",
        summary:
          "Sends every request about your code to Codex, questions and opinions included, instead of answering some from the message alone. It passes your words on unchanged with the files and pictures you attached, and asks which codebase you mean when the chat has none yet.",
      },
      {
        version: "1.7.0",
        summary:
          "Reports back when a Codex run it started in the background ends. Before, a run it put in the background itself could end with nobody told, so the chat stopped at its promise to report.",
      },
      {
        version: "1.6.0",
        summary:
          "Makes pictures with Codex's own image tool, on the ChatGPT subscription, instead of the image generation tool that bills the OpenAI API key for every image. It can also start from a picture you give it.",
      },
      {
        version: "1.5.0",
        summary:
          "Every Codex run in a chat now goes to the background by itself, so it is never cut off at a time limit and its steps show live in the chat. A run that finishes within 30 seconds still answers in the same reply.",
      },
      {
        version: "1.4.0",
        summary:
          "Starts a Codex run that writes or changes something in the background from the first try, so it is no longer cut off at a time limit and started over. A run that was cut off is not tried again the same way. It also tells Codex not to install test tools or download a browser to check a page, because it checks the page in its own browser.",
      },
      {
        version: "1.3.0",
        summary:
          "Checks what it builds in its own browser before it reports, and shows you a screenshot. A web server it starts now runs as its own background command, so the page stays up after the Codex run ends.",
      },
      {
        version: "1.2.0",
        summary:
          "Code from outside the team (a pull request from a fork, a repository the connected GitHub account cannot push to) now gets a read-only Codex run instead of full auto. The agent also prepares and checks its worktree before a run and before a push, and reruns or asks when a run fails instead of quietly writing the code by hand. On a long run it can ask to be woken when the run finishes instead of checking every 30 seconds. It points to Settings for connecting ChatGPT, which fits the Mac app as well as the cloud.",
      },
      { version: "1.1.0", summary: AGENT_OS_RENAME_CHANGELOG_SUMMARY },
      { version: "1.0.0", summary: "Initial Codex coding specialist." },
    ],
    icon: "Code2",
    // The ChatGPT mark: Codex is the ChatGPT-subscription coding agent, and
    // the same badge marks the subscription card this specialist arrives with.
    logo: "/logo/chatgpt.webp",
    category: "Coding",
    model: DEFAULT_SPECIALIST_MODEL,
    // All the coding work happens through the `codex` CLI in the agent's
    // shell (put on the volume by the `codex` runtime tool install);
    // `codex_pull_token` is the one platform-side piece — it writes the
    // short-lived credential Codex authenticates with. That
    // credential is minted from the WORKSPACE-level ChatGPT (Codex)
    // subscription an admin connects once under Settings → Keychain — so it
    // gets no connection-lane entry — and connecting that subscription is
    // what auto-installs this specialist for the connecting admin
    // (src/lib/api/codex-specialist-auto-enable.ts).
    //
    // GitHub is a PER-AGENT lane (`github_pull_token` → "Connect GitHub"
    // card), same as the github/claude-code specialists.
    //
    // The browser tools are Browser Ben's (v1.3.0), as on Claude Code Cody:
    // this agent's own session of the Chromium in the agent computer, to look
    // at what it built before reporting.
    toolNames: withDefaultAgentTools([...CODEX_AGENT_TOOL_NAMES, ...BROWSER_AGENT_TOOL_NAMES]),
    copy: CODEX_AGENT_COPY,
    // The v1.5.0 prompt says a chat's `codex exec` run goes to the background
    // by itself, which the agent computer does from 0.348.0
    // (coding-run-background.ts). The browser tools (v1.3.0) need 0.159.0,
    // `codex_pull_token` 0.84.0 and `git-workspace` 0.22.0.
    minRuntimeVersion: "0.348.0",
    skillNames: ["git-workspace"],
    skills: {
      summary: "Built-in shared repository checkout skill",
      areas: ["Git checkouts"],
    },
    connections: [],
    lanes: [{ lane: "github" }],
    provision: { kind: "cli", toolKey: "codex" },
  },
  {
    slug: "screenshot-librarian",
    introducedOn: "2026-08-17",
    version: "1.6.0",
    changelog: [
      { version: "1.6.0", summary: PERSONA_ORIGIN_CHANGELOG_SUMMARY },
      { version: "1.5.0", summary: PERSONA_CHANGELOG_SUMMARY },
      {
        version: "1.4.0",
        summary:
          "Actually sends you the link. 1.3.0 told it to hand over the filed Page, but it read that as the same 'never invent a URL' caution that governs the source link and stayed silent — the two are now spelled out as different things.",
      },
      {
        version: "1.3.0",
        summary:
          "Ends by handing you the entry itself: the Page's title and a link that opens it, instead of a file path you cannot click.",
      },
      {
        version: "1.2.0",
        summary:
          "Moves to the current default model. The older model was pinned because vision testing had measured the newer one dropping image attachments; re-measured, that no longer happens, so reading a screenshot no longer costs a generation of reasoning.",
      },
      {
        version: "1.1.0",
        summary:
          "Now called Screenshot Bob. Shows the screenshot in the entry instead of only naming its file, and can now find a source that was published minutes ago — too fresh for any search index — by reading the account's own listing (a YouTube channel feed) from the agent computer.",
      },
      {
        version: "1.0.0",
        summary:
          "Initial Screenshot Librarian: reads a screenshot (article, repo, video, post…), finds the original source on the web, reads the full content, and files a tagged summary Page in your collection Project.",
      },
    ],
    icon: "Bookmark",
    category: "Productivity",
    // This template used to pin `openai/gpt-5.5` against `DEFAULT_SPECIALIST_MODEL`,
    // because vision testing had measured terra SILENTLY DROPPING attachments —
    // the request accepted, the model answering as though no image arrived. For
    // an agent whose first step is looking at the picture that is fatal, so the
    // exception was worth its cost.
    //
    // Re-measured 2026-08-25 and it no longer reproduces: a real LINE screenshot
    // through the same inline-bytes path a channel uses, graded on four facts
    // that exist ONLY in the pixels (playhead, status-bar clock, a thumbnail's
    // duration badge, a second channel's name). 40/40 across 5.5 / terra / sol /
    // luna, 13/13 on terra alone — enough to rule out a drop rate anywhere near
    // high enough to matter, though not a rare one.
    //
    // So the exception is gone and this rides the shared default like every
    // other specialist. If attachment loss is ever suspected here again,
    // re-measure before re-pinning: `scripts/_vision-tier-probe.mts` is the
    // harness that produced these numbers.
    model: DEFAULT_SPECIALIST_MODEL,
    // Search finds the source behind the screenshot, `exa_get_contents` reads
    // it whole. No `exa_agent_run`: a screenshot is one bounded lookup, not a
    // delegated investigation. The Project Page tools (`project_upsert`,
    // `project_search`) it files entries with are NOT template tools — they
    // attach through Project membership, which is where the collection lives.
    toolNames: withDefaultAgentTools(SCREENSHOT_LIBRARIAN_AGENT_TOOL_NAMES),
    copy: SCREENSHOT_LIBRARIAN_AGENT_COPY,
    // 0.70.0 is where `project_upsert` / `project_search` started returning the
    // `url` that opens a Page — the link the report half of this prompt hands
    // over. (Project membership first carried the filing tools themselves at
    // 0.30.0; the exa tools are 0.12.0.) The gate only holds back the AUTOMATIC
    // update, so the prompt still names its fallback for an instance updated by
    // hand onto an older image.
    minRuntimeVersion: "0.70.0",
    // No shipped skills: `project-authoring` — the Page rules the prompt
    // defers to — arrives automatically with Project membership, so attaching
    // it here would only duplicate the membership grant.
    // Same lane/secret posture as exa-research: the per-agent Exa key card,
    // with the workspace key as fallback, surfaced as OPTIONAL because the hub
    // cannot see per-agent secrets.
    lanes: [{ lane: "exa" }],
    requiredSecrets: [
      {
        key: "EXA_API_KEY",
        optional: true,
        summary:
          "Finding a screenshot's source is billed per search by Exa. Either give this agent its own key (the \"Exa\" card on its page — its searches bill against that key alone) or set the agent computer-wide EXA_API_KEY under Settings → Keychain. Without one, it can still file entries from what the screenshot shows, but cannot find sources.",
      },
    ],
    // Nothing to authorize: sources are read from the public web, and the
    // collection Project is joined from the Projects surface, not a card.
    connections: [],
    provision: { kind: "instant" },
  },
  {
    slug: "ai-visibility",
    introducedOn: "2026-12-03",
    catalogIntro: {
      en: "See how often AI answers cite your brand.",
      ja: "AI検索で自社が引用される頻度を競合と比較。",
      "zh-CN": "对比自家品牌和竞品被 AI 引用的频率。",
    },
    setup: {
      projectDashboard: IVY_DASHBOARD_SETUP,
      kickoff: {
        en: "Help me set up my AI visibility Project.",
        ja: "AI検索分析のプロジェクトを設定したいです。",
        "zh-CN": "帮我设置 AI 搜索分析项目。",
      },
    },
    version: "1.2.0",
    changelog: [
      { version: "1.2.0", summary: "Track each decision in the AI visibility setup checklist." },
      { version: "1.1.0", summary: "Compare brand citations and rankings with competitors and draft content for priority gaps." },
      { version: "1.0.0", summary: "Compare brand mentions and citations across AI search answers." },
    ],
    icon: "Telescope",
    category: "Marketing",
    model: DEFAULT_SPECIALIST_MODEL,
    toolNames: withDefaultAgentTools(["task_manage"]),
    skillNames: ["ai-visibility"],
    copy: VISIBILITY_COPY,
    minRuntimeVersion: "0.346.0",
    connections: [{ kind: "mcp", catalogId: "dataforseo", summary: "AI search answers and citations" }],
    provision: { kind: "instant" },
  },
  {
    slug: "exa-research",
    introducedOn: "2026-08-06",
    version: "1.4.0",
    changelog: [
      {
        version: "1.4.0",
        summary:
          "Visual comparisons are written as `.html` files the agent computer previews (the retired `show_html` block is no longer used).",
      },
      { version: "1.3.0", summary: PERSONA_ORIGIN_CHANGELOG_SUMMARY },
      { version: "1.2.0", summary: PERSONA_CHANGELOG_SUMMARY },
      {
        version: "1.1.0",
        summary:
          "Research method v2: designs the report outline before searching, delegates enumerable sections to Exa's research agent concurrently, and keeps findings in agent computer research files.",
      },
      { version: "1.0.0", summary: "Initial deep-research specialist." },
    ],
    icon: "Telescope",
    category: "Productivity",
    model: DEFAULT_SPECIALIST_MODEL,
    // Search finds pages, `exa_get_contents` reads the ones that matter, and
    // `exa_agent_run` delegates a bounded sub-investigation to Exa's own agent
    // (multi-step, schema-shaped output, per-field citations). No
    // `gemini_url_context`: exa_get_contents already reads pages, and adding it
    // would make the specialist demand a second provider key to feel complete.
    toolNames: withDefaultAgentTools(EXA_RESEARCH_AGENT_TOOL_NAMES),
    copy: EXA_RESEARCH_AGENT_COPY,
    // `exa_get_contents` / `exa_agent_run` and the `deep-research` skill first
    // ship in image 0.12.0 — an older runtime's editor rejects both tool ids.
    minRuntimeVersion: "0.12.0",
    // Both ship with the runtime and are published to every tenant on boot
    // (skill-bootstrap), so they can be attached at create time. `deep-research`
    // is the method; `docx` is there because "write it up as a document I can
    // send" is the most common follow-up to a finished report.
    skillNames: ["deep-research", "docx"],
    skills: {
      summary: "Built-in research and document skills",
      areas: ["deep-research", "docx"],
    },
    // The per-agent Exa key ("Exa" card on the agent's page) — the lane whose
    // point is metering, not access: without it the agent falls back to the
    // workspace key and still works. Declared so the row shows before the
    // instance's tool_names hydrate.
    lanes: [{ lane: "exa" }],
    // Surfaced as OPTIONAL in the preview sheet: an agent-scoped key satisfies
    // the requirement just as well, and the hub cannot see per-agent secrets —
    // flagging an amber "Not set" for a workspace key the user deliberately
    // skipped would be wrong.
    requiredSecrets: [
      {
        key: "EXA_API_KEY",
        optional: true,
        summary:
          "Web research is billed per search by Exa. Either give this agent its own key (the \"Exa\" card on its page — its searches bill against that key alone) or set the agent computer-wide EXA_API_KEY under Settings → Keychain. Without one, its research tools won't run.",
      },
    ],
    // Nothing to authorize: research reads the public web.
    connections: [],
    provision: { kind: "instant" },
  },
  {
    slug: "image-gen",
    introducedOn: "2026-09-09",
    version: "1.0.2",
    changelog: [
      {
        version: "1.0.2",
        summary:
          "Now on OpenAI's Images 2.6 models: makes SVG vectors and looping GIFs, follows marks drawn on an image to edit it, and can trade planning for speed.",
      },
      {
        version: "1.0.1",
        summary:
          "Edits work again: the fidelity switch the 2.5 models reject is gone, and what must stay unchanged is now said in the prompt.",
      },
      { version: "1.0.0", summary: "Initial image-generation specialist." },
    ],
    icon: "Palette",
    category: "Creative",
    model: DEFAULT_SPECIALIST_MODEL,
    // One tool does both jobs: a call with reference images is an edit. The
    // baseline's Drive pair is how it delivers files.
    toolNames: withDefaultAgentTools(IMAGE_GEN_AGENT_TOOL_NAMES),
    copy: IMAGE_GEN_AGENT_COPY,
    // 0.254.0 is the first image whose `gpt_image_generate` calls the Images 2.6
    // models, so the auto-update sweep only rewrites the copy to say 2.6 on
    // agent computers that really run 2.6. (Before that the gate was 0.90.0, the
    // first image that stopped forwarding `input_fidelity`, which the 2.5 and
    // 2.6 models all reject with HTTP 400.)
    minRuntimeVersion: "0.254.0",
    // A hard requirement, not `optional`: the Images API is its own endpoint
    // with no ChatGPT-subscription route (the same reason `text_to_speech` is
    // key-only), so an unset workspace key really does mean the agent cannot
    // work — the amber "Not set" is the truth here.
    requiredSecrets: [
      {
        key: "OPENAI_API_KEY",
        summary:
          "Image generation is billed per image by OpenAI and runs only on an API key — the agent computer's connected ChatGPT subscription cannot pay for it. Set OPENAI_API_KEY under Settings → Providers (platform.openai.com → API keys); without it this agent cannot make images.",
      },
    ],
    // Nothing to authorize beyond the key.
    connections: [],
    provision: { kind: "instant" },
  },
  {
    slug: "video-gen",
    introducedOn: "2026-10-22",
    version: "1.1.0",
    changelog: [
      {
        version: "1.1.0",
        summary:
          "Makes video on BytePlus directly instead of through OpenRouter: adds 1080p and changing something in an existing clip. Needs a BytePlus API key in Keychain.",
      },
      { version: "1.0.0", summary: "Initial video-generation specialist." },
    ],
    icon: "Film",
    category: "Creative",
    model: DEFAULT_SPECIALIST_MODEL,
    // `video_generate` makes the shots (text, a start frame, references, or a
    // clip to edit); the two post-production tools lay music/voice under a cut
    // and burn captions. Trimming, joining, and format changes are ffmpeg on
    // the agent computer's shell — the prompt carries the recipes.
    toolNames: withDefaultAgentTools(VIDEO_GEN_AGENT_TOOL_NAMES),
    copy: VIDEO_GEN_AGENT_COPY,
    // `video_generate` moved from OpenRouter to BytePlus in runtime image
    // 0.275.0, and the 1.1.0 prompt names what only that tool has
    // (`videoTask`, 1080p, the BytePlus key).
    minRuntimeVersion: "0.275.0",
    // A hard requirement, like image-gen's OpenAI key: the generation runs on
    // BytePlus and nothing else, so an unset key really does mean the agent
    // cannot make a video.
    requiredSecrets: [
      {
        key: "BYTEPLUS_API_KEY",
        summary:
          "Video generation runs on BytePlus (Seedance 2.5) and is billed to the agent computer's BytePlus account by video length and resolution, about $1.16 for a 5-second 720p clip. Set BYTEPLUS_API_KEY under Settings → Keychain and activate Dreamina Seedance 2.5 in the BytePlus ModelArk console; without it this agent cannot make videos.",
      },
    ],
    // Nothing to authorize beyond the key.
    connections: [],
    provision: { kind: "instant" },
  },
  {
    slug: "diagram",
    introducedOn: "2026-10-22",
    version: "1.0.0",
    changelog: [{ version: "1.0.0", summary: "Initial diagram specialist." }],
    icon: "Workflow",
    category: "Productivity",
    model: DEFAULT_SPECIALIST_MODEL,
    // No job-specific tool: the renderer is the `archify` command on the
    // agent computer's shell (baked into the image at /opt/archify), driven
    // by the `archify` skill. The baseline's Drive pair delivers files.
    toolNames: withDefaultAgentTools(DIAGRAM_AGENT_TOOL_NAMES),
    copy: DIAGRAM_AGENT_COPY,
    // The `archify` command and default skill first ship in runtime image
    // 0.168.0 — on an older image the skill resolves to nothing and the agent
    // has no renderer, so the template gates on it.
    minRuntimeVersion: "0.168.0",
    // The `archify` skill ships with the runtime and is published to every
    // tenant on boot, so it attaches at create time.
    skillNames: ["archify"],
    skills: {
      summary: "Built-in diagram skill",
      areas: ["Workflows", "Architecture", "Sequences", "Data flows", "ERDs", "Timelines"],
    },
    // Runs entirely on the agent computer: no key, no account to connect.
    connections: [],
    provision: { kind: "instant" },
  },
  {
    slug: "google-ads",
    introducedOn: "2026-09-10",
    version: "1.3.0",
    changelog: [
      { version: "1.3.0", summary: "Calls the agent computer's Google sign-in its Google Cloud project, the name the card and Keychain use." },
      {
        version: "1.2.0",
        summary: "Walks you through setting up Google Ads step by step in chat, from the Google app to Explorer access.",
      },
      {
        version: "1.1.0",
        summary:
          "Makes the changes you confirm in chat (pausing, budgets, manual bids, keywords, Google's recommendations); signs in through the agent computer's own Google app.",
      },
      { version: "1.0.0", summary: "Initial Google Ads specialist." },
    ],
    icon: "Megaphone",
    logo: "/logo/googleads.svg",
    category: "Marketing",
    model: DEFAULT_SPECIALIST_MODEL,
    // Three reading first-party tools (accounts, GAQL query, field metadata)
    // — the same surface as Google's own open-source Google Ads MCP server —
    // and two for changes: a preview that changes nothing, and an apply of
    // the previewed set once the person agrees in chat (the platform's
    // conversational confirmation), only in a turn a member started. All go
    // through the control-plane proxy, which mints the agent's token and
    // holds the limits on changes; nothing is installed on the volume
    // (docs/integrations/google-ads.md).
    toolNames: withDefaultAgentTools(GOOGLE_ADS_AGENT_TOOL_NAMES),
    copy: GOOGLE_ADS_AGENT_COPY,
    // The reading tools and the `google-ads` default skill first shipped in
    // 0.92.0; the change tools (which the 1.1.0 prompt uses) in 0.315.0; the
    // `google-ads-setup` skill (the step-by-step setup walkthrough, in the
    // google-ads bundle) in 0.326.0.
    minRuntimeVersion: "0.326.0",
    // The `google-ads` skill (GAQL cookbook + gotchas) and `google-ads-setup`
    // ship with the runtime and are published to every tenant on boot, so they
    // attach at create time.
    skillNames: ["google-ads", "google-ads-setup"],
    skills: {
      summary: "Built-in Google Ads reporting skill",
      areas: ["Campaigns", "Keywords", "Search terms", "Budgets", "Recommendations"],
    },
    // Auth is the per-agent Google Ads OAuth connection ("Connect Google Ads"
    // card on the agent's page), through the agent computer's own Google app
    // (the card guides an owner or admin to one) — no MCP rows to pre-create,
    // and one consent (`adwords`) with no presets to narrow.
    connections: [],
    lanes: [{ lane: "google-ads" }],
    provision: { kind: "instant" },
  },
  {
    slug: "google-analytics",
    introducedOn: "2026-12-04",
    catalogIntro: {
      en: "See which searches bring visitors to your site.",
      ja: "サイトへの流入元と検索キーワードを分析。",
      "zh-CN": "查看哪些搜索词为你的网站带来访客。",
    },
    version: "1.1.0",
    changelog: [
      { version: "1.1.0", summary: "Calls the agent computer's Google sign-in its Google Cloud project, the name the card and Keychain use." },
      { version: "1.0.0", summary: "Initial Google Analytics and Search Console specialist." },
    ],
    icon: "ChartLine",
    logo: "/logo/googleanalytics.svg",
    category: "Marketing",
    model: DEFAULT_SPECIALIST_MODEL,
    // Nine reading first-party tools: Google Analytics properties, a
    // property's streams and key events, field lists, reports and real time
    // (Admin + Data APIs), and Search Console sites, search performance, URL
    // inspection and sitemaps. They call Google directly with a token the
    // control plane mints per call; nothing is installed on the volume and
    // nothing is changed (docs/integrations/google-analytics.md).
    toolNames: withDefaultAgentTools(GOOGLE_ANALYTICS_AGENT_TOOL_NAMES),
    copy: GOOGLE_ANALYTICS_AGENT_COPY,
    // The tools, the `google-analytics` skill and the shared `google-app-setup`
    // walkthrough (in the google-app-setup bundle the google-analytics bundle
    // brings) first ship in 0.352.0.
    minRuntimeVersion: "0.352.0",
    // Both skills ship with the runtime and are published to every tenant on
    // boot, so they attach at create time.
    skillNames: ["google-analytics", "google-app-setup"],
    skills: {
      summary: "Built-in Google Analytics and Search Console reporting skill",
      areas: ["Traffic", "Traffic sources", "Key events", "Search queries", "Indexing"],
    },
    // Auth is the per-agent Google Analytics connection (its card on the
    // agent's page), signed in only through the agent computer's own Google
    // app, in the cloud too: one consent (`analytics.readonly` +
    // `webmasters.readonly`) with no presets to narrow, and no client of ours
    // in the verified Cloud project.
    connections: [],
    lanes: [{ lane: "google-analytics" }],
    provision: { kind: "instant" },
  },
  {
    slug: "x",
    introducedOn: "2026-11-08",
    version: "1.2.0",
    changelog: [{ version: "1.2.0", summary: "Confirm in conversation; actions no longer pause for approval." },
      { version: "1.1.0", summary: "Posts a video, and answers a DM with one; clips X can't play are converted first." },
      { version: "1.0.0", summary: "Initial X specialist." },
    ],
    icon: "Send",
    logo: "/logo/x.svg",
    category: "Marketing",
    model: DEFAULT_SPECIALIST_MODEL,
    // Posts, threads, replies to mentions, DMs (reading, and answering people
    // who wrote first), the account's own posts and stats, and delete — on the
    // agent's OWN X developer app, through X's official API (X suspends
    // accounts it catches automating the website). `x_post`, `x_dm_send` and
    // `x_delete_post` suspend on an approval card, so a person approves every
    // write. No likes / follows / reposts / cold DMs on purpose: those are the
    // automated actions X's rules restrict (docs/plans/social-media-talents.md).
    toolNames: withDefaultAgentTools(X_AGENT_TOOL_NAMES),
    copy: X_AGENT_COPY,
    // The x_* tools and the `x` lane first ship in runtime image 0.247.0;
    // `video` on x_post / x_dm_send (which the 1.1.0 prompt uses) in 0.272.0.
    // An older image would drop the unknown argument and post without the
    // video the approval card showed, so 1.1.0 waits for 0.272.0.
    minRuntimeVersion: "0.276.0",
    skillNames: [],
    // Auth is the per-agent X connection (the "X" card on the agent's page,
    // or `request_connection` lane 'x' in chat): four pasted developer-app
    // keys, verified with X on connect. No MCP rows.
    connections: [],
    lanes: [{ lane: "x" }],
    provision: { kind: "instant" },
  },
  {
    slug: "facebook",
    introducedOn: "2026-11-25",
    version: "1.2.0",
    changelog: [
      { version: "1.2.0", summary: "Reconnecting needs only a fresh token, and the Facebook card is on screen while you generate it." },
      { version: "1.1.0", summary: "Walks you through connecting your Facebook Page step by step in chat." },
      { version: "1.0.0", summary: "Initial Facebook specialist." },
    ],
    icon: "ThumbsUp",
    logo: "/logo/facebook.svg",
    category: "Marketing",
    model: DEFAULT_SPECIALIST_MODEL,
    // Posts (text, a link card, photos or a video), the Page's own posts and
    // reactions, comments and replies to them, and delete — as a Facebook
    // PAGE, through the customer's OWN Meta app and Facebook's official API.
    // Never a personal profile or a group: Meta offers apps no way to post
    // there. No likes / follows / Messenger on purpose
    // (docs/plans/social-media-talents.md, "Facebook: what shipped").
    toolNames: withDefaultAgentTools(FACEBOOK_AGENT_TOOL_NAMES),
    copy: FACEBOOK_AGENT_COPY,
    // The facebook_* tools and the `facebook` lane first ship in runtime
    // image 0.314.0; the `facebook-setup` skill (the step-by-step connect
    // walkthrough, in the facebook bundle) in 0.316.0; its reconnect path and
    // the card at the token step, which the 1.2.0 prompt describes, in 0.326.0.
    minRuntimeVersion: "0.326.0",
    skillNames: ["facebook-setup"],
    // Auth is the per-agent Facebook connection (the "Facebook" card on the
    // agent's page, or `request_connection` lane 'facebook' in chat): the
    // customer's App ID, App Secret and an Explorer token, swapped on connect
    // for a Page token that doesn't expire. No MCP rows.
    connections: [],
    lanes: [{ lane: "facebook" }],
    provision: { kind: "instant" },
  },
  {
    slug: "instagram",
    introducedOn: "2026-12-09",
    version: "1.0.0",
    changelog: [{ version: "1.0.0", summary: "Initial Instagram specialist." }],
    // lucide has no Instagram glyph; the hub card shows `logo`, and the
    // agent's mark wears the camera emblem (blob.ts).
    icon: "Camera",
    logo: "/logo/instagram.svg",
    category: "Marketing",
    model: DEFAULT_SPECIALIST_MODEL,
    // Posts (a photo, a carousel, a reel or a story), the account's own posts
    // with likes and comments, comments and direct messages, and replies to
    // them — on an Instagram PROFESSIONAL account, through the customer's OWN
    // Meta app and the "Instagram API with Instagram Login" (no Facebook
    // Page). Replies, hides and messages go out only after a person's yes in
    // chat (2026-12-09); the runtime refuses them outside a member's own
    // chat turn. No caption edits, deletes, text-only posts, likes or follows:
    // Instagram gives apps none (docs/plans/social-media-talents.md,
    // "Instagram: what's built").
    toolNames: withDefaultAgentTools(INSTAGRAM_AGENT_TOOL_NAMES),
    copy: INSTAGRAM_AGENT_COPY,
    // The instagram_* tools, the `instagram` lane, the token renewal and the
    // `instagram-setup` skill (in the instagram bundle) first ship in runtime
    // image 0.380.0.
    minRuntimeVersion: "0.380.0",
    skillNames: ["instagram-setup"],
    // Auth is the per-agent Instagram connection (the "Instagram" card on the
    // agent's page, or `request_connection` lane 'instagram' in chat): one
    // token generated in the customer's App Dashboard, which the agent
    // computer renews while the agent is used. No MCP rows.
    connections: [],
    lanes: [{ lane: "instagram" }],
    provision: { kind: "instant" },
  },
  {
    slug: "meta-ads",
    introducedOn: "2026-12-09",
    catalogIntro: {
      en: "Report on Facebook and Instagram ads, and make the changes you agree to.",
      ja: "Facebook と Instagram の広告をレポートし、同意した変更を実行。",
      "zh-CN": "汇报 Facebook 和 Instagram 广告，并执行你同意的更改。",
    },
    version: "1.0.0",
    changelog: [{ version: "1.0.0", summary: "Initial Meta Ads specialist." }],
    icon: "Target",
    logo: "/logo/meta.svg",
    category: "Marketing",
    model: DEFAULT_SPECIALIST_MODEL,
    // Reports and changes on Facebook and Instagram ads through META'S OWN
    // ads server (https://mcp.facebook.com/ads), on a token from the
    // customer's OWN Meta app. One first-party tool, `meta_ads_connection`,
    // marks the agent: the agent computer attaches Meta's tools to its turns
    // as `meta_ads_…` and lets the ones that change ads run only in a turn a
    // member started. Meta decides which tools exist, so none are listed here
    // (docs/integrations/meta-ads.md).
    toolNames: withDefaultAgentTools(META_ADS_AGENT_TOOL_NAMES),
    copy: META_ADS_AGENT_COPY,
    // `meta_ads_connection`, the `meta-ads` lane and both skills first ship
    // in runtime image 0.381.0.
    minRuntimeVersion: "0.381.0",
    // `meta-ads` (how Meta counts money, results and attribution; the order
    // every change follows) and `meta-ads-setup` (the step-by-step connect
    // walkthrough) ship with the agent computer, in the meta-ads bundle.
    skillNames: ["meta-ads", "meta-ads-setup"],
    skills: {
      summary: "Built-in Meta Ads reporting skill",
      areas: ["Campaigns", "Ad sets", "Ads", "Budgets", "Audiences"],
    },
    // Auth is the per-agent Meta Ads connection (the "Meta Ads" card on the
    // agent's page, or `request_connection` lane 'meta-ads' in chat): one
    // pasted access token, tried on Meta's ads server before it is saved.
    // Meta's server has no sign-in an outside app can register for and hands
    // out no refresh token, so there is no MCP row to pre-create.
    connections: [],
    lanes: [{ lane: "meta-ads" }],
    provision: { kind: "instant" },
  },
  {
    slug: "linkedin",
    introducedOn: "2026-11-09",
    version: "1.1.0",
    changelog: [{ version: "1.1.0", summary: "Confirm in conversation; actions no longer pause for approval." }, { version: "1.0.0", summary: "Initial LinkedIn specialist." }],
    icon: "Briefcase",
    logo: "/logo/linkedin.svg",
    category: "Marketing",
    model: DEFAULT_SPECIALIST_MODEL,
    // Posts on the profile of the person who signs in — text, a link card,
    // 1–20 images, a document carousel, a video or a poll — plus edit (text
    // only) and delete of its own posts, through the Agent OS LinkedIn app's
    // self-serve "Share on LinkedIn" product. `linkedin_post`,
    // `linkedin_edit_post` and `linkedin_delete_post` suspend on an approval
    // card, so a person approves every write. No reading the feed, comments,
    // likes, messages, analytics or company Pages: a self-serve app can't, and
    // those wait for LinkedIn's Community Management API review
    // (docs/plans/social-media-talents.md → LinkedIn).
    toolNames: withDefaultAgentTools(LINKEDIN_AGENT_TOOL_NAMES),
    copy: LINKEDIN_AGENT_COPY,
    // The linkedin_* tools and the `linkedin` lane first ship in runtime 0.249.0.
    minRuntimeVersion: "0.276.0",
    skillNames: [],
    // Auth is the per-agent LinkedIn sign-in (the "LinkedIn" card on the
    // agent's page, or `request_connection` lane 'linkedin' in chat). No MCP rows.
    connections: [],
    lanes: [{ lane: "linkedin" }],
    provision: { kind: "instant" },
  },
  {
    slug: "youtube",
    introducedOn: "2026-11-10",
    version: "1.1.0",
    changelog: [{ version: "1.1.0", summary: "Confirm in conversation; actions no longer pause for approval." }, { version: "1.0.0", summary: "Initial YouTube specialist." }],
    icon: "Clapperboard",
    logo: "/logo/youtube.svg",
    category: "Marketing",
    model: DEFAULT_SPECIALIST_MODEL,
    // Runs the channel picked at Google sign-in: uploads videos and Shorts
    // (now, unlisted or scheduled) with title, description, tags, audience and
    // AI label, edits and deletes them, reads, answers and moderates comments,
    // and reads YouTube Analytics — through the YouTube Data and Analytics APIs
    // on the Agent OS Google app. The five write tools suspend on an approval
    // card, so a person approves every upload, edit and reply. Clips are cut,
    // cropped to vertical and subtitled with the existing video tools and the
    // `video-editing` skill (decided 2026-11-10: the person's own clips
    // plus light edits — no AI-generated video).
    toolNames: withDefaultAgentTools(YOUTUBE_AGENT_TOOL_NAMES),
    copy: YOUTUBE_AGENT_COPY,
    // The youtube_* tools, the `youtube` lane and the `video-editing` skill
    // first ship in runtime 0.256.0.
    minRuntimeVersion: "0.276.0",
    skillNames: ["video-editing"],
    // Auth is the per-agent YouTube sign-in (the "YouTube" card on the agent's
    // page, or `request_connection` lane 'youtube' in chat). No MCP rows.
    connections: [],
    lanes: [{ lane: "youtube" }],
    provision: { kind: "instant" },
  },
  {
    slug: "tiktok",
    introducedOn: "2026-11-10",
    version: "1.3.0",
    changelog: [{ version: "1.3.0", summary: "Posts your own videos whatever brand they show, Agent OS included." }, { version: "1.2.0", summary: "Review and submit TikTok posts in the chat card." }, { version: "1.1.0", summary: "Confirm in conversation; actions no longer pause for approval." }, { version: "1.0.0", summary: "Initial TikTok specialist." }],
    icon: "Music",
    logo: "/logo/tiktok.svg",
    category: "Marketing",
    model: DEFAULT_SPECIALIST_MODEL,
    // Posts one video at a time to the TikTok account that signed in, or
    // sends it to that person's TikTok inbox as a draft, and reads the
    // account's profile, counts and public videos — through TikTok's official
    // API. The post card submits independently: the person picks who can
    // see it, comments / Duet / Stitch and the commercial disclosure there,
    // so the agent passes only the video, caption, cover frame and AI label.
    // No comments, messages, edits, deletes, photo carousels or sounds: the
    // tools don't do them. Clips are cut, cropped to vertical and subtitled
    // with the existing video tools and the `video-editing` skill, as on
    // youtube (the person's own clips plus light edits — no AI-generated
    // video).
    toolNames: withDefaultAgentTools(TIKTOK_AGENT_TOOL_NAMES),
    copy: TIKTOK_AGENT_COPY,
    // The tiktok_* tools and the `tiktok` lane first ship in runtime 0.258.0;
    // the `video-editing` skill has been in every image since 0.256.0.
    minRuntimeVersion: "0.276.0",
    skillNames: ["video-editing"],
    // Auth is the per-agent TikTok sign-in (the "TikTok" card on the agent's
    // page, or `request_connection` lane 'tiktok' in chat). No MCP rows.
    connections: [],
    lanes: [{ lane: "tiktok" }],
    provision: { kind: "instant" },
  },
  {
    slug: "note",
    introducedOn: "2026-11-09",
    version: "1.0.0",
    changelog: [{ version: "1.0.0", summary: "Initial note specialist." }],
    icon: "NotebookPen",
    category: "Marketing",
    model: DEFAULT_SPECIALIST_MODEL,
    // Writes articles and publishes them on the person's note account. note
    // has no official posting API, so this is the one writing/social
    // specialist that works through the agent's OWN browser (Browser Ben's
    // `browser_*` tools) in note's normal editor, one article at a time
    // (docs/plans/social-media-talents.md → note). A browser click can't
    // suspend on an approval card, so the publish gate is the prompt's rule —
    // an explicit yes in the conversation, and drafts only in a task.
    toolNames: withDefaultAgentTools(NOTE_AGENT_TOOL_NAMES),
    copy: NOTE_AGENT_COPY,
    // The `note-writing` skill (editor walkthrough, publish settings, spam
    // rules) first ships in runtime image 0.253.0; the prompt names it. The
    // browser tools themselves have been in every image since long before.
    minRuntimeVersion: "0.253.0",
    skillNames: ["note-writing"],
    skills: {
      summary: "Built-in note writing skill",
      areas: ["Drafting", "note's editor", "Publishing", "Dashboard"],
    },
    // Sign-in is a session inside the agent's own browser profile (a saved
    // sign-in or a takeover), not a connection: nothing to pre-create.
    connections: [],
    provision: { kind: "instant" },
  },
  {
    slug: "receptionist",
    introducedOn: "2026-10-22",
    version: "1.0.1",
    changelog: [
      { version: "1.0.1", summary: "Rosa's profile card is blue, to match her new colour." },
      { version: "1.0.0", summary: "Initial receptionist specialist." },
    ],
    icon: "Phone",
    category: "Communication",
    model: DEFAULT_SPECIALIST_MODEL,
    // `phone_call` to call someone back (approval-gated in itself). Everything
    // else arrives elsewhere: the four call tools exist only on a phone call,
    // and the Reception project's tools come with its project membership —
    // the project itself is created when the specialist is added
    // (src/lib/reception/project.ts).
    toolNames: withDefaultAgentTools(RECEPTIONIST_AGENT_TOOL_NAMES),
    copy: RECEPTIONIST_AGENT_COPY,
    // The first image with the phone lane's fixed tools, the Reception guide
    // read at pickup, and the caller-origin approval gate. Keep equal to the
    // runtime version bump this shipped with.
    minRuntimeVersion: "0.165.0",
    // Calls run on the realtime voice API, which only an API key can pay for —
    // without it the number rings into a refused session.
    requiredSecrets: [
      {
        key: "OPENAI_API_KEY",
        summary:
          "Phone calls run on OpenAI's realtime voice models, billed per minute of audio, and only an API key can pay for them — the agent computer's connected ChatGPT subscription cannot. Set OPENAI_API_KEY under Settings → Keychain (platform.openai.com → API keys); without it this agent cannot answer calls.",
      },
    ],
    // The phone number is a channel (the Channels tab), not a connection.
    connections: [],
    provision: { kind: "instant" },
  },
  {
    slug: "meeting-minutes",
    introducedOn: "2026-11-13",
    version: "1.1.0",
    changelog: [
      {
        version: "1.1.0",
        summary: "Hands you two Markdown files in your Drive: the minutes, and the full transcript with names.",
      },
      { version: "1.0.0", summary: "Initial meeting-minutes specialist." },
    ],
    icon: "Mic",
    category: "Productivity",
    model: DEFAULT_SPECIALIST_MODEL,
    // `transcribe_meeting` (ElevenLabs Scribe: speakers + timestamps, one call
    // for a long recording) is the meeting-minutes bundle's own tool, so it
    // brings the `meeting-minutes` skill and `transcribe_audio` along. Project
    // tools come with Project membership; the Drive pair with the baseline.
    toolNames: withDefaultAgentTools(MEETING_MINUTES_AGENT_TOOL_NAMES),
    copy: MEETING_MINUTES_AGENT_COPY,
    // `transcribe_meeting` and the `meeting-minutes` skill first ship in runtime
    // image 0.269.0; an older image's editor rejects the tool id.
    minRuntimeVersion: "0.269.0",
    // `meeting-minutes` is the method. Minutes and transcript go out as
    // Markdown (2026-11-16); `docx` stays for anyone who asks for Word.
    skillNames: ["meeting-minutes", "docx"],
    skills: {
      summary: "Built-in meeting-minutes and document skills",
      areas: ["meeting-minutes", "docx"],
    },
    // The owner's own ElevenLabs account pays for transcription, the way
    // OPENAI_API_KEY pays for voice notes.
    requiredSecrets: [
      {
        key: "ELEVENLABS_API_KEY",
        summary:
          "Meeting transcription with speaker labels runs on ElevenLabs and is billed to the agent computer's ElevenLabs account, about $0.20 per audio hour. Set ELEVENLABS_API_KEY under Settings → Keychain (elevenlabs.io → Developers → API keys, with Speech to Text allowed); without it this agent cannot transcribe recordings.",
      },
    ],
    // Nothing to authorize beyond the key.
    connections: [],
    provision: { kind: "instant" },
  },
  {
    // General purpose (2026-12-02): any words → finished audio in a
    // chosen voice. A morning briefing is one use, not the product.
    slug: "voice",
    introducedOn: "2026-12-03",
    catalogIntro: {
      en: "Turn a script into narration in a voice you choose.",
      ja: "台本を好きな声でナレーションに。",
      "zh-CN": "用你选的声音，把文稿读成旁白。",
    },
    version: "1.1.0",
    changelog: [
      {
        version: "1.1.0",
        summary: "Kai can now make background music for a voiceover, or an intro and an outro, and voices with the newest model.",
      },
      { version: "1.0.0", summary: "Initial voice specialist." },
    ],
    icon: "AudioLines",
    category: "Creative",
    model: DEFAULT_SPECIALIST_MODEL,
    // `voice_generate` / `voice_list` (ElevenLabs voices) and `music_generate`
    // (background music) are the voice-production bundle's own tools; they bring the `voice-production`
    // skill and the video-editing bundle along, so narration can go under a
    // video with captions. Listed whole in VOICE_AGENT_TOOL_NAMES.
    toolNames: withDefaultAgentTools(VOICE_AGENT_TOOL_NAMES),
    copy: VOICE_AGENT_COPY,
    // `voice_generate`, `voice_list` and the `voice-production` skill first
    // shipped in runtime image 0.344.0, `music_generate` in 0.377.0; an older
    // image's editor rejects the ids.
    minRuntimeVersion: "0.377.0",
    skillNames: ["voice-production", "video-editing"],
    skills: {
      summary: "Built-in voice-production and video-editing skills",
      areas: ["voice-production", "video-editing"],
    },
    // The owner's own ElevenLabs account pays, the same key meeting
    // transcription uses. A hard requirement: voicing has no other lane.
    requiredSecrets: [
      {
        key: "ELEVENLABS_API_KEY",
        summary:
          "Voicing runs on ElevenLabs and is billed to the agent computer's ElevenLabs account per character, and background music per minute. Set ELEVENLABS_API_KEY under Settings → Keychain (elevenlabs.io → Developers → API keys, allowing Text to Speech, Voices, adding voices from the Voice Library and Music); without it this agent cannot make audio. Music, and publishing or selling the audio, need a paid ElevenLabs plan.",
      },
    ],
    // Nothing to authorize beyond the key.
    connections: [],
    provision: { kind: "instant" },
  },
];

/**
 * Resolve a template by its slug, or by a slug it has since been renamed away
 * from (`legacySlugs`) — installed rows keep the id they were stamped with, so
 * a rename that didn't resolve here would strand them (see `legacySlugs`).
 * Current slugs win: a legacy alias is only consulted when nothing matches.
 */
export function getSpecialistTemplate(slug: string): SpecialistTemplate | null {
  return (
    SPECIALIST_TEMPLATES.find((t) => t.slug === slug) ??
    SPECIALIST_TEMPLATES.find((t) => t.legacySlugs?.includes(slug)) ??
    null
  );
}

/**
 * The values a template shipped at the agent's install/last-update, stored as
 * `agents.template_baseline`. Used by `computeSpecialistDiff` to distinguish a
 * tool the template RETIRED from one the user ADDED, and to flag which user-owned
 * fields (`model`/`instructions`/`name`/`description`) the user has customized
 * (so an update never silently overwrites them). Copy is in the owner's locale.
 * There is no automatic gating — the diff is informational; the user decides.
 */
export type SpecialistBaseline = {
  toolNames: string[];
  skillNames: string[];
  model: string;
  instructions: string;
  name: string;
  description: string;
};

export function buildSpecialistBaseline(
  template: SpecialistTemplate,
  locale: Locale = DEFAULT_LOCALE,
): SpecialistBaseline {
  const copy = template.copy[locale] ?? template.copy[DEFAULT_LOCALE];
  return {
    toolNames: template.toolNames,
    skillNames: template.skillNames ?? [],
    model: template.model,
    instructions: copy.instructions,
    // The template's own name in the owner's locale. Every install carries it
    // verbatim — the persona IS the name ("Zapier Zoe"), there is no owner
    // prefix to personalize — so a name that differs is a rename the member
    // made, and the update flow protects it.
    name: copy.name,
    description: copy.description,
  };
}

/**
 * Resolve the template a given agent slug was provisioned from. Specialist
 * instances are `<template>` (workspace-scoped) or `<template>-<userHash>`
 * (per-member). Exact match first, then strip the trailing `-<hash>` segment.
 * Used by the provenance backfill and update detection.
 */
export function specialistTemplateForAgentSlug(
  agentSlug: string,
): SpecialistTemplate | null {
  const exact = getSpecialistTemplate(agentSlug);
  if (exact) return exact;
  const lastHyphen = agentSlug.lastIndexOf("-");
  if (lastHyphen > 0) {
    return getSpecialistTemplate(agentSlug.slice(0, lastHyphen));
  }
  return null;
}

/**
 * Is this agent slug a per-MEMBER instance of the template, rather than the
 * legacy workspace-scoped one?
 *
 * Per-member instances are `<template>-<userHash>`; the workspace-scoped install
 * is the bare template slug (or a slug the template was renamed away from). The
 * distinction is NOT `agents.owner_user_id`: a shared instance is stamped with
 * the workspace creator so that "every agent belongs to a human" holds, which
 * makes it look per-member to anything reading that column alone. Only a member's
 * own copy may be named for them — putting one person's name on the agent the
 * whole workspace runs would be a lie about who it is for.
 */
export function isMemberSpecialistSlug(
  template: Pick<SpecialistTemplate, "slug" | "legacySlugs">,
  slug: string,
): boolean {
  return slug !== template.slug && !(template.legacySlugs ?? []).includes(slug);
}

/**
 * Compare two semver strings numerically (so "1.10.0" > "1.9.0"). Returns
 * negative if a<b, 0 if equal, positive if a>b. Missing parts default to 0;
 * non-numeric input sorts as 0. Pre-release/build metadata is ignored.
 */
export function compareSemver(a: string, b: string): number {
  const parse = (v: string): number[] =>
    String(v ?? "")
      .split("-")[0]
      .split(".")
      .map((n) => Number.parseInt(n, 10) || 0);
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * True when `latestVersion` is strictly newer than `installedVersion`. Null/empty
 * installed version (unstamped agent) is NOT an update — backfill stamps those.
 */
export function isSpecialistUpdateAvailable(
  installedVersion: string | null | undefined,
  latestVersion: string | null | undefined,
): boolean {
  if (!installedVersion || !latestVersion) return false;
  return compareSemver(latestVersion, installedVersion) > 0;
}

/**
 * The "what's new" of an update: the changelog entries newer than the version
 * an instance was stamped with, newest first. An install three versions behind
 * gets all three lines, not only the latest. No installed version (an
 * unstamped row) returns the whole history.
 */
export function specialistChangelogSince(
  template: Pick<SpecialistTemplate, "changelog">,
  installedVersion: string | null | undefined,
): SpecialistChangelogEntry[] {
  return (template.changelog ?? []).filter(
    (entry) => !installedVersion || compareSemver(entry.version, installedVersion) > 0,
  );
}

/**
 * Field-level view of how a template's CURRENT shipped config differs from an
 * installed agent's config. Surfaced (via `GET …/specialists/updates` → the
 * `specialist_update` tool) so an admin agent can explain the update in chat and
 * the user can pick what to apply. Uses `template_baseline` only to flag which
 * fields the user has customized (so the agent can warn before overwriting).
 */
export type SpecialistDiff = {
  slug: string;
  templateId: string;
  installedVersion: string | null;
  latestVersion: string;
  updateAvailable: boolean;
  provision: SpecialistTemplate["provision"]["kind"];
  changelog: { version: string; summary: string }[];
  /** Template ships these but the agent lacks them (candidates to add). */
  toolsAdded: string[];
  /** Template retired these but the agent still has them (candidates to drop). */
  toolsRemoved: string[];
  skillsAdded: string[];
  skillsRemoved: string[];
  promptChanged: boolean;
  nameChanged: boolean;
  descriptionChanged: boolean;
  modelChanged: boolean;
  /** User-owned fields the user has edited away from what the template shipped. */
  userCustomized: string[];
};

/**
 * Compute the field-level diff between a template's latest shipped config and an
 * installed agent's current config (pure — no I/O; client-safe). `baseline` is
 * what the template shipped at the agent's install/last-update, used ONLY to
 * distinguish "template retired this" from "user added this" and to flag user
 * customizations.
 */
export function computeSpecialistDiff(
  template: SpecialistTemplate,
  current: {
    tool_names?: string[] | null;
    skill_names?: string[] | null;
    instructions?: string | null;
    name?: string | null;
    description?: string | null;
    model?: string | null;
  },
  installedVersion: string | null,
  baseline: Partial<SpecialistBaseline>,
  locale: Locale = DEFAULT_LOCALE,
  /**
   * The model this template SEEDS on this workspace. `template.model` is the
   * portable `openai/*` id; on a workspace with a ChatGPT subscription
   * `preferredSeedModel` maps it to the `codex/*` twin, and that twin is what
   * the agent runs. Comparing against the raw id there reports "the model
   * changed" on every pass forever — and an apply acting on that would move
   * the agent OFF the subscription onto the API key.
   *
   * Callers without tenant context (the client-side preview) omit it and get
   * the unmapped reading, which is correct for a workspace with no
   * subscription and the pre-existing behaviour everywhere else.
   */
  expectedModel?: string | null,
): SpecialistDiff {
  const copy = template.copy[locale] ?? template.copy[DEFAULT_LOCALE];
  const expectedName = copy.name;
  const seededModel = expectedModel ?? template.model;
  const curTools = current.tool_names ?? [];
  const curSkills = current.skill_names ?? [];
  const tplTools = template.toolNames;
  const tplSkills = template.skillNames ?? [];
  const baseTools = baseline.toolNames ?? [];
  const baseSkills = baseline.skillNames ?? [];

  // Add candidates: shipped by the template but absent on the agent.
  const toolsAdded = tplTools.filter((x) => !curTools.includes(x));
  const skillsAdded = tplSkills.filter((x) => !curSkills.includes(x));
  // Remove candidates: retired by the template (was in baseline, gone from
  // template) yet still on the agent. User's own additions never appear here.
  const toolsRemoved = baseTools.filter(
    (x) => !tplTools.includes(x) && curTools.includes(x),
  );
  const skillsRemoved = baseSkills.filter(
    (x) => !tplSkills.includes(x) && curSkills.includes(x),
  );

  const promptChanged = (current.instructions ?? "") !== copy.instructions;
  const nameChanged = (current.name ?? "") !== expectedName;
  const descriptionChanged = (current.description ?? "") !== copy.description;
  const modelChanged = (current.model ?? "") !== seededModel;

  const userCustomized: string[] = [];
  const flag = (field: string, cur: string, base: string | undefined) => {
    if (base !== undefined && cur !== base) userCustomized.push(field);
  };
  flag("instructions", current.instructions ?? "", baseline.instructions);
  flag("name", current.name ?? "", baseline.name);
  flag("description", current.description ?? "", baseline.description);
  flag("model", current.model ?? "", baseline.model);

  return {
    slug: template.slug,
    templateId: template.slug,
    installedVersion,
    latestVersion: template.version,
    updateAvailable: isSpecialistUpdateAvailable(installedVersion, template.version),
    provision: template.provision.kind,
    changelog: specialistChangelogSince(template, installedVersion),
    toolsAdded,
    toolsRemoved,
    skillsAdded,
    skillsRemoved,
    promptChanged,
    nameChanged,
    descriptionChanged,
    modelChanged,
    userCustomized,
  };
}

/**
 * Templates shown in the general specialist hub. Every specialist is global now
 * that Source-scoped franchise rosters are gone, so this is the full catalog;
 * kept as a named alias so hub/onboarding consumers don't all have to change.
 */
export const HUB_SPECIALIST_TEMPLATES: SpecialistTemplate[] = SPECIALIST_TEMPLATES;
