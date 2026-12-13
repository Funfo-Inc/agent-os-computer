/**
 * Tool + skill BUNDLES: capabilities whose parts don't work apart.
 *
 * An agent either holds a bundle whole or not at all. Holding ANY of a
 * bundle's own tools or skills gives the agent every one of them, plus what
 * the bundle brings `with` it, wherever an agent's lists are read
 * (`storedAgentToRuntimeConfig`), saved (`upsertAgent`), resolved into tools
 * (`resolveToolsByName`) or laid down as skills (`agentsAttachedToSkill`,
 * the restore and boot re-materialize paths). So an agent that picked tools
 * one id at a time (`self_update`, `agent_create`, the Tools tab) still ends
 * up with the full set, an agent saved before a bundle existed picks it up on
 * the next image, and a tool added to a bundle later reaches every holder the
 * same way. docs/tool-bundles.md has the rules and the reasoning.
 *
 * Measured before this existed (2026-11-11): 11 of the fleet's 42 browsing
 * agents held a random part of the browser set. One Google Workspace agent
 * had no `browser_screenshot` or `browser_evaluate` and could not set a
 * Calendar task's time; one Lark agent had no `browser_type`.
 *
 * Rules the tests hold (bundles.test.ts):
 * - A tool or skill is an OWN member of at most one bundle, so holding it
 *   names exactly one bundle.
 * - `with.tools` are shared helpers (`show_qr`, `transcribe_audio`,
 *   `data_table`) that ride along but are no bundle's own member, so holding
 *   one alone pulls nothing in: `transcribe_audio` for meeting notes never
 *   brings the video editor.
 * - `with.bundles` is the only way one bundle brings another (YouTube brings
 *   Video editing); no cycles.
 * - Role tools stay out: the agent-administration tiers, the Project Manager
 *   and member toolsets, `group_create`, the baseline every agent carries.
 *   They are permission grants attached by role, not capabilities.
 *
 * Pure and dependency-free on purpose: the control plane reads the same data
 * through the tool catalog (`listToolCatalog` → each item's `bundle`, and
 * `/admin/catalog/tools` → `bundles`).
 */

export type ToolBundle = {
  /** Stable id: shown on catalog items, never renamed (stored nowhere, but agents and UI key on it). */
  id: string;
  /** English label; the control plane translates it. */
  label: string;
  /** One line on what the bundle lets an agent do. */
  description: string;
  /** Own tools: holding any of them (or an own skill) activates the bundle. */
  tools: readonly string[];
  /** Own skills: same. Skills missing from an agent computer's library are skipped when laid down. */
  skills: readonly string[];
  /** What an active bundle brings along without being triggered by it. */
  with?: {
    /** Shared helper tools — never an own member of any bundle. */
    tools?: readonly string[];
    /** Other bundles brought along whole. */
    bundles?: readonly string[];
  };
};

/**
 * Every browser tool. Mirrors `BROWSER_CATALOG` in tools/browser.ts (a test
 * keeps them equal) so this file stays dependency-free.
 */
const BROWSER_TOOLS = [
  "browser_goto",
  "browser_snapshot",
  "browser_click",
  "browser_type",
  "browser_fill_secret",
  "browser_request_signin",
  "browser_request_takeover",
  "browser_press",
  "browser_select",
  "browser_scroll",
  "browser_close",
  "browser_hover",
  "browser_back",
  "browser_dialog",
  "browser_wait",
  "browser_tabs",
  "browser_drag",
  "browser_screenshot",
  "browser_record",
  "browser_evaluate",
  "browser_download",
  "browser_upload",
] as const;

/**
 * The Google Workspace CLI skills the specialist ships. Mirrors
 * `GWS_SKILL_NAMES` in src/lib/specialists/templates.ts: the services its
 * OAuth scopes cover, without the `gws-workflow*` recipe skills.
 */
const GWS_SKILLS = [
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
] as const;

export const TOOL_BUNDLES: readonly ToolBundle[] = [
  {
    id: "browser",
    label: "Browser",
    description: "Drive a real web browser: open pages, click, type, sign in, take screenshots, download and upload files.",
    tools: BROWSER_TOOLS,
    skills: [],
  },
  {
    id: "note",
    label: "note",
    description: "Write, publish and report on articles on note.com through the browser.",
    tools: [],
    skills: ["note-writing"],
    with: { bundles: ["browser"] },
  },
  {
    id: "google-workspace",
    label: "Google Workspace",
    description: "Gmail, Calendar, Drive, Docs, Sheets, Slides, Tasks, Contacts and Forms through the gws CLI.",
    tools: ["gws_pull_token"],
    skills: GWS_SKILLS,
    // The step-by-step setup of the agent computer's own Google Cloud
    // project, which `gws_pull_token` names when the sign-in needs one first
    // (the Mac app) or the person asks for one.
    with: { bundles: ["google-app-setup"] },
  },
  {
    // The `lark-*` skills come from the upstream CLI archive and change with
    // it; the Lark install attaches them (src/lib/api/runtime-tools-lark.ts),
    // so the bundle holds the sign-in pair only.
    id: "lark",
    label: "Lark",
    description: "Sign the agent in to Lark (Feishu) and use the Lark CLI.",
    tools: ["lark_auth_setup", "lark_auth_confirm"],
    skills: [],
    with: { tools: ["show_qr"] },
  },
  {
    id: "github",
    label: "GitHub",
    description: "Work on GitHub repositories, issues and pull requests, and clone repos into the workspace.",
    tools: ["github_pull_token"],
    skills: ["github", "git-workspace"],
  },
  {
    id: "claude-code",
    label: "Claude Code",
    description: "Run Claude Code on the agent computer for coding work.",
    tools: ["claude_code_pull_token"],
    skills: [],
    with: { bundles: ["github"] },
  },
  {
    id: "codex",
    label: "Codex",
    description: "Run Codex on the agent computer for coding work.",
    tools: ["codex_pull_token"],
    skills: [],
    with: { bundles: ["github"] },
  },
  {
    id: "salesforce",
    label: "Salesforce",
    description: "Query and export Salesforce data through the sf CLI.",
    tools: ["sf_pull_auth"],
    skills: ["salesforce-export"],
  },
  {
    id: "aws",
    label: "AWS",
    description: "Work with AWS through the aws CLI.",
    tools: ["aws_pull_auth"],
    skills: ["aws-cli"],
  },
  {
    id: "supabase",
    label: "Supabase",
    description: "Work with Supabase projects through the supabase CLI.",
    tools: ["supabase_pull_auth"],
    skills: ["supabase-cli"],
  },
  {
    id: "vercel",
    label: "Vercel",
    description: "Work with Vercel projects through the vercel CLI.",
    tools: ["vercel_pull_auth"],
    skills: ["vercel-cli"],
  },
  {
    id: "cloudflare",
    label: "Cloudflare",
    description: "Work with Cloudflare Workers through the wrangler CLI.",
    tools: ["cloudflare_pull_auth"],
    skills: ["cloudflare-cli"],
  },
  {
    id: "freee",
    label: "freee",
    description: "Work in freee accounting, HR and invoicing, and upload receipts.",
    tools: ["freee_receipt_upload"],
    skills: ["freee-api-skill"],
  },
  {
    id: "google-ads",
    label: "Google Ads",
    description: "Report on Google Ads accounts and make the changes people confirm.",
    tools: [
      "google_ads_list_accounts",
      "google_ads_query",
      "google_ads_describe_resource",
      "google_ads_preview_changes",
      "google_ads_apply_changes",
    ],
    // The reporting cookbook, and the step-by-step setup the agent walks a
    // person through in chat when the agent computer has no Google app yet.
    skills: ["google-ads", "google-ads-setup"],
  },
  {
    id: "google-analytics",
    label: "Google Analytics & Search Console",
    description: "Read Google Analytics reports and Google Search performance, indexing and sitemaps for the team's websites.",
    tools: [
      "google_analytics_properties",
      "google_analytics_property",
      "google_analytics_fields",
      "google_analytics_report",
      "google_analytics_realtime",
      "search_console_sites",
      "search_console_performance",
      "search_console_inspect_url",
      "search_console_sitemaps",
    ],
    // The reporting cookbook. The setup walkthrough is its own bundle, since
    // a skill is an own member of one bundle only and more Google lanes will
    // share it.
    skills: ["google-analytics"],
    with: { bundles: ["google-app-setup"] },
  },
  {
    // The step-by-step walkthrough for making the agent computer's own Google
    // app (a Cloud project and an OAuth client), shared by the Google lanes
    // that sign in through it: Google Analytics & Search Console, and Google
    // Workspace (always in the Mac app, by choice in the cloud). No tools: the
    // card it ends on is `request_connection`, which every agent carries.
    id: "google-app-setup",
    label: "Google Cloud project setup",
    description: "Walk a person through setting up the agent computer's own Google Cloud project, one step per message.",
    tools: [],
    skills: ["google-app-setup"],
  },
  {
    id: "web-search",
    label: "Web search (Exa)",
    description: "Search the web and read the pages it finds.",
    tools: ["exa_web_search", "exa_get_contents"],
    skills: [],
  },
  {
    id: "deep-research",
    label: "Deep research",
    description: "Research a question across many sources and write up the findings.",
    tools: ["exa_agent_run"],
    skills: ["deep-research"],
    with: { bundles: ["web-search"] },
  },
  {
    id: "zengin",
    label: "Zengin bank transfers",
    description: "Read transfer lists and build 全銀 bank-transfer files.",
    tools: ["zengin_ocr"],
    skills: ["zengin"],
    with: { tools: ["data_table"], bundles: ["web-search"] },
  },
  {
    // `video_merge_audio` sits here, not with generation: the Demo specialist
    // narrates its recordings with it, and holding it must not bring the paid
    // `video_generate`.
    id: "video-editing",
    label: "Video editing",
    description: "Trim, join, crop, subtitle and add narration to video clips.",
    tools: ["video_edit", "video_subtitle", "video_merge_audio"],
    skills: ["video-editing"],
    with: { tools: ["transcribe_audio"] },
  },
  {
    // Minutes from a recording: the method and the speaker-labelled
    // transcription travel together, and voice notes ride along.
    id: "meeting-minutes",
    label: "Meeting minutes",
    description: "Turn a meeting recording into minutes: transcript with speakers, decisions and action items.",
    tools: ["transcribe_meeting"],
    skills: ["meeting-minutes"],
    with: { tools: ["transcribe_audio"] },
  },
  {
    // Spoken audio on ElevenLabs voices: finding a voice and voicing travel
    // with the method (writing for the ear, joining, loudness, delivery), and
    // laying the narration under a video comes along.
    id: "voice-production",
    label: "Voice and audio",
    description: "Voice scripts with a chosen voice and add background music: narration, podcasts, briefings, audio for video.",
    tools: ["voice_generate", "voice_list", "music_generate"],
    skills: ["voice-production"],
    with: { bundles: ["video-editing"] },
  },
  {
    id: "video-generation",
    label: "Video generation",
    description: "Generate video clips from a prompt, then edit them.",
    tools: ["video_generate"],
    skills: [],
    with: { bundles: ["video-editing"] },
  },
  {
    id: "office",
    label: "Office documents",
    description: "Read and write Word, Excel and PowerPoint files.",
    tools: [],
    skills: ["docx", "xlsx", "pptx", "doc-to-markdown"],
  },
  {
    id: "x",
    label: "X",
    description: "Post on X, read mentions and DMs, and reply.",
    tools: ["x_account", "x_post", "x_mentions", "x_my_posts", "x_dms", "x_dm_send", "x_delete_post"],
    skills: [],
  },
  {
    id: "facebook",
    label: "Facebook",
    description: "Post on a Facebook Page, read its posts and comments, reply, and keep the Page's info and pictures up to date.",
    tools: [
      "facebook_page",
      "facebook_post",
      "facebook_posts",
      "facebook_comments",
      "facebook_comment_reply",
      "facebook_delete_post",
      "facebook_page_update",
    ],
    // The step-by-step setup the agent walks a person through in chat.
    skills: ["facebook-setup"],
  },
  {
    id: "instagram",
    label: "Instagram",
    description:
      "Post photos, carousels, reels and stories on an Instagram professional account, read its comments and direct messages, and answer them after a person approves.",
    tools: [
      "instagram_account",
      "instagram_post",
      "instagram_posts",
      "instagram_comments",
      "instagram_comment_reply",
      "instagram_comment_hide",
      "instagram_messages",
      "instagram_message_send",
    ],
    // The step-by-step setup the agent walks a person through in chat.
    skills: ["instagram-setup"],
  },
  {
    id: "meta-ads",
    label: "Meta Ads",
    description: "Report on Facebook and Instagram ads and make the changes people agree to, through Meta's own ads tools.",
    // One tool of ours: it checks the connection, and holding it is what
    // attaches Meta's own tools (meta_ads_*) each turn (tools/meta-ads.ts).
    tools: ["meta_ads_connection"],
    // How Meta counts money and results, and the step-by-step setup the agent
    // walks a person through in chat.
    skills: ["meta-ads", "meta-ads-setup"],
  },
  {
    id: "mf-expense",
    label: "Money Forward Cloud Expense",
    description: "Expense lines, receipts, reports and approvals in Money Forward クラウド経費.",
    tools: [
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
    ],
    skills: [],
  },
  {
    id: "linkedin",
    label: "LinkedIn",
    description: "Post on a LinkedIn profile and manage those posts.",
    tools: ["linkedin_account", "linkedin_post", "linkedin_my_posts", "linkedin_edit_post", "linkedin_delete_post"],
    skills: [],
  },
  {
    id: "youtube",
    label: "YouTube",
    description: "Upload and manage videos on a YouTube channel, answer comments and read analytics.",
    tools: [
      "youtube_channel",
      "youtube_videos",
      "youtube_upload",
      "youtube_update_video",
      "youtube_delete_video",
      "youtube_comments",
      "youtube_comment_reply",
      "youtube_comment_moderate",
      "youtube_analytics",
    ],
    skills: [],
    with: { bundles: ["video-editing"] },
  },
  {
    id: "tiktok",
    label: "TikTok",
    description: "Post videos to TikTok and check how they did.",
    tools: ["tiktok_account", "tiktok_videos", "tiktok_post", "tiktok_draft", "tiktok_post_status"],
    skills: [],
    with: { bundles: ["video-editing"] },
  },
  {
    id: "slack",
    label: "Slack",
    description: "Search, read and post in a Slack workspace.",
    tools: [
      "slack_search_messages",
      "slack_list_conversations",
      "slack_read_messages",
      "slack_find_user",
      "slack_post_message",
    ],
    skills: [],
  },
  {
    id: "line",
    label: "LINE",
    description: "Run a LINE Official Account: messages, followers, rich menu, reply buttons and stats.",
    tools: ["line_followers", "line_push", "line_notify", "line_rich_menu", "line_stats", "line_reply_buttons"],
    skills: [],
  },
  {
    id: "google-business-profile",
    label: "Google Business Profile",
    description:
      "Run a business's Google Business Profile: reviews and replies, posts, photos, the listing's details and its performance numbers.",
    tools: [
      "gbp_auth_setup",
      "gbp_auth_confirm",
      "gbp_list_locations",
      "gbp_list_reviews",
      "gbp_reply_review",
      "gbp_performance",
      "gbp_posts",
      "gbp_post",
      "gbp_listing",
      "gbp_update_listing",
      "gbp_photos",
      "gbp_add_photo",
      "gbp_delete",
    ],
    skills: [],
    with: { tools: ["show_qr"] },
  },
];

const BUNDLE_BY_ID = new Map(TOOL_BUNDLES.map((bundle) => [bundle.id, bundle]));
const BUNDLE_BY_TOOL = new Map<string, ToolBundle>();
const BUNDLE_BY_SKILL = new Map<string, ToolBundle>();
for (const bundle of TOOL_BUNDLES) {
  for (const tool of bundle.tools) BUNDLE_BY_TOOL.set(tool, bundle);
  for (const skill of bundle.skills) BUNDLE_BY_SKILL.set(skill, bundle);
}

export function getToolBundle(id: string): ToolBundle | null {
  return BUNDLE_BY_ID.get(id) ?? null;
}

/** The bundle a tool is an own member of, if any (not the bundles it rides along with). */
export function bundleIdForTool(toolId: string): string | null {
  return BUNDLE_BY_TOOL.get(toolId)?.id ?? null;
}

/** The bundle a skill is an own member of, if any. */
export function bundleIdForSkill(skillId: string): string | null {
  return BUNDLE_BY_SKILL.get(bareSkillId(skillId))?.id ?? null;
}

/**
 * Legacy snapshot keys (`skills/<id>`, `skills/<id>/SKILL.md`) read as the bare
 * id, the same reading as `normalizeSkillId` in skill-editor.ts (not imported:
 * this file stays dependency-free).
 */
function bareSkillId(name: string): string {
  return name
    .trim()
    .replace(/^skills\//, "")
    .replace(/\/SKILL\.md$/i, "")
    .replace(/\/+$/, "");
}

export type BundleExpansion = {
  tools: string[];
  skills: string[];
  /** Active bundle ids, in activation order (own members first, then what they bring). */
  bundles: string[];
};

/**
 * An agent's lists with every bundle it touches made whole. Order-stable: the
 * input lists come back first and unchanged, additions are appended, so a
 * version diff reads as an addition and an agent that already holds whole
 * bundles gets its lists back untouched.
 */
export function expandBundles(input: {
  tools?: readonly string[] | null;
  skills?: readonly string[] | null;
}): BundleExpansion {
  const tools = [...(input.tools ?? [])];
  const skills = [...(input.skills ?? [])];
  const heldTools = new Set(tools);
  const heldSkills = new Set(skills.map(bareSkillId));

  const active: string[] = [];
  const seen = new Set<string>();
  const activate = (bundle: ToolBundle) => {
    if (seen.has(bundle.id)) return;
    seen.add(bundle.id);
    active.push(bundle.id);
    for (const next of bundle.with?.bundles ?? []) {
      const brought = BUNDLE_BY_ID.get(next);
      if (brought) activate(brought);
    }
  };
  for (const tool of tools) {
    const bundle = BUNDLE_BY_TOOL.get(tool);
    if (bundle) activate(bundle);
  }
  for (const skill of skills) {
    const bundle = BUNDLE_BY_SKILL.get(bareSkillId(skill));
    if (bundle) activate(bundle);
  }

  for (const id of active) {
    const bundle = BUNDLE_BY_ID.get(id)!;
    for (const tool of [...bundle.tools, ...(bundle.with?.tools ?? [])]) {
      if (heldTools.has(tool)) continue;
      heldTools.add(tool);
      tools.push(tool);
    }
    for (const skill of bundle.skills) {
      if (heldSkills.has(skill)) continue;
      heldSkills.add(skill);
      skills.push(skill);
    }
  }
  return { tools, skills, bundles: active };
}

/** `expandBundles` for a tool list alone — what `resolveToolsByName` needs. */
export function expandBundleTools(tools: readonly string[] | null | undefined): string[] {
  return expandBundles({ tools }).tools;
}

/**
 * Every tool and skill a bundle brings when active, own members and riders
 * and brought bundles together — what the catalog shows as its contents.
 */
export function bundleContents(id: string): { tools: string[]; skills: string[] } {
  const bundle = BUNDLE_BY_ID.get(id);
  if (!bundle) return { tools: [], skills: [] };
  const { tools, skills } = expandBundles({ tools: bundle.tools, skills: bundle.skills });
  return { tools, skills };
}

export type ToolBundleCatalogItem = {
  id: string;
  label: string;
  description: string;
  /** Everything the bundle brings when active (`bundleContents`). */
  tools: string[];
  skills: string[];
  /** Bundles it brings along whole. */
  includes: string[];
};

/**
 * The bundles as the catalog serves them (`/admin/catalog/tools` → `bundles`,
 * and the control plane's tool sources): a picker offers each as one item and
 * shows what it brings.
 */
export function listBundleCatalog(): ToolBundleCatalogItem[] {
  return TOOL_BUNDLES.map((bundle) => {
    const { tools, skills } = bundleContents(bundle.id);
    return {
      id: bundle.id,
      label: bundle.label,
      description: bundle.description,
      tools,
      skills,
      includes: [...(bundle.with?.bundles ?? [])],
    };
  });
}

/**
 * An agent's lists with one bundle taken off: everything it brings (own
 * members, riders, brought bundles) is removed, then whatever the agent's
 * other bundles still need comes back. `keptBy` names the active bundles that
 * bring this one along — when it is non-empty the bundle is still there, and
 * the caller says so rather than reporting a removal that did not happen.
 */
export function withoutBundle(
  input: { tools?: readonly string[] | null; skills?: readonly string[] | null },
  bundleId: string,
): BundleExpansion & { keptBy: string[] } {
  const contents = bundleContents(bundleId);
  const dropTools = new Set(contents.tools);
  const dropSkills = new Set(contents.skills);
  const remaining = expandBundles({
    tools: (input.tools ?? []).filter((tool) => !dropTools.has(tool)),
    skills: (input.skills ?? []).filter((skill) => !dropSkills.has(bareSkillId(skill))),
  });
  const keptBy = remaining.bundles.filter(
    (id) => id !== bundleId && (BUNDLE_BY_ID.get(id)?.with?.bundles ?? []).includes(bundleId),
  );
  return { ...remaining, keptBy };
}
