import type { SupabaseClient } from "@supabase/supabase-js";
import type { Locale } from "../i18n/locales";
import { formatMention } from "../projects/mentions";
import type { Database } from "../supabase/types";

/** Separate from welcome-v1, which delivers the full tour's real project cards. */
export const GROUP_WELCOME_KEY = "group-welcome-v1";
/** The Project Manager's hello, which answers the welcome one second later. */
export const GROUP_HELLO_KEY = "group-welcome-pm";

/** The member's own two managers, by the slugs their group roster carries. */
export type GroupWelcomeManagers = {
  agentManagerSlug: string;
  projectManagerSlug: string;
};

/**
 * Every former managed body, oldest first. `upgradeManagedGroupWelcome` matches
 * these verbatim: a welcome the member edited is theirs and is never rewritten.
 */
export const LEGACY_GROUP_WELCOME_COPY: Record<Locale, readonly string[]> = {
  en: [
    "Welcome to your agent computer! This is an automatic welcome from your Agent Manager. This private group is for you, your Agent Manager, and your Project Manager.\n\nI can help you find and create agents. Your Project Manager can help turn an idea into a project and organize the work.\n\nHere are a few places to start:\n- Groups let you work with people and agents together. Open a DM for a focused conversation with an individual agent.\n- Projects keep Pages, Tables, and Dashboards together, so you can organize information and work with it.\n- Files holds your working files. Drive keeps files you want to save and share.\n- The talent pool has specialists you can add to your team, including Office Nina for documents and Excel files.\n\nTell us what you would like to do, or ask “What can you help me with?” here to get started.",
    "Welcome! This is an automatic welcome from your Agent Manager. This private group is yours, with your Agent Manager and Project Manager here to help.\n\nWant to try making a simple Excel budget with Office Nina? No Microsoft connection is needed. Say “Let’s try Excel,” and we’ll take it one step at a time.",
  ],
  ja: [
    "エージェントコンピューターへようこそ！エージェントマネージャーからの自動ウェルカムメッセージです。この非公開グループには、あなたと専属のエージェントマネージャー、プロジェクトマネージャーが参加しています。\n\n私はエージェントを探したり、作ったりするお手伝いをします。プロジェクトマネージャーは、アイデアをプロジェクトにして仕事を整理するお手伝いをします。\n\n主な機能をご紹介します。\n- グループでは、人とエージェントが一緒に相談できます。エージェントと個別に話したいときは DM を使えます。\n- プロジェクトには、ページ・テーブル・ダッシュボードをまとめて、情報を整理しながら作業できます。\n- 「ファイル」には作業用のファイル、「Drive」には保存・共有したいファイルを置けます。\n- タレントプールから専門エージェントをチームに追加できます。文書や Excel ファイルなら Office Nina が手伝えます。\n\nまずは、このグループで「どんなことを手伝ってもらえる？」と話しかけてみてください。実現したいことが決まっていれば、それも教えてください。",
    "ようこそ！エージェントマネージャーからの自動ウェルカムメッセージです。ここは、あなたと専属のエージェントマネージャー、プロジェクトマネージャーだけのグループです。\n\nOffice Nina と簡単な予算の Excel ファイルを作ってみませんか？Microsoft への接続は不要です。「Excel を試したい」と話しかけてください。一つずつご案内します。",
  ],
  "zh-CN": [
    "欢迎使用智能体电脑！这是智能体经理自动发送的欢迎消息。这个私密群组只有你、你的智能体经理和项目经理。\n\n我可以帮你寻找和创建智能体。项目经理可以帮你把想法变成项目，并整理具体工作。\n\n先认识几个常用功能：\n- 群组让成员与智能体一起协作；私信适合与单个智能体深入交流。\n- 项目将页面、表格和仪表盘放在一起，方便整理信息和开展工作。\n- 「文件」保存工作文件；Drive 保存你想保留和分享的文件。\n- 从人才库添加专家到你的团队，例如让 Office Nina 帮你制作文档和 Excel 文件。\n\n在这里告诉我们你想做什么，或者先问一句「你们能帮我做什么？」。",
    "欢迎！这是智能体经理自动发送的欢迎消息。这个私密群组属于你，专属智能体经理和项目经理会在这里帮你。\n\n想试试和 Office Nina 制作一份简单的 Excel 预算吗？无需连接 Microsoft。说一句「我想试试 Excel」，我们会一步一步来。",
  ],
};

/** Fallback chip labels; the renderer prefers the live directory name. */
const MANAGER_LABELS: Record<Locale, { am: string; pm: string }> = {
  en: { am: "Agent Manager", pm: "Project Manager" },
  ja: { am: "エージェントマネージャー", pm: "プロジェクトマネージャー" },
  "zh-CN": { am: "智能体经理", pm: "项目经理" },
};

/**
 * Former managed templates that named the member's managers. Rendered per
 * member for the upgrade match, so add the current templates here, unchanged,
 * before rewriting them.
 */
const LEGACY_GROUP_WELCOME_TEMPLATES: Record<Locale, readonly string[]> = {
  en: ["Welcome! This group is just you and your two managers.\n\n- {{am}} (me): I find, create, and tune agents for you. Ask me “Is there an agent that can do this?”\n- {{pm}}: starts and organizes projects. Ask “Turn this into a project.”\n\nTo talk to either of us, @-mention the name. To begin, send {{am}} “Let’s start” and I’ll walk you through a simple Excel budget, one step at a time. Or just tell us what you’d like to do."],
  ja: ["ようこそ！このグループは、あなたと専属マネージャー 2 人だけの場所です。\n\n- {{am}}（私）：エージェントの選定・作成・調整を担当します。「こんな仕事を任せられるエージェントはいる？」と聞いてください。\n- {{pm}}：プロジェクトの立ち上げと整理を担当します。「これをプロジェクトにしたい」と頼んでください。\n\n話しかけるときは、@ で相手の名前を指定してください。まずは {{am}} に「はじめる」と送ってみませんか？Excel の予算表を一つ作るところから、一歩ずつご案内します。ほかにやりたいことがあれば、そのまま教えてください。"],
  "zh-CN": ["欢迎！这个群组只有你和你的两位经理。\n\n- {{am}}（我）：帮你寻找、创建和调整智能体。可以问我“有没有能做这件事的智能体？”\n- {{pm}}：负责创建和整理项目。可以说“把这件事做成一个项目”。\n\n想找谁，就用 @ 提到对方的名字。先试试给 {{am}} 发一句「开始」，我会带你一步一步做一份简单的 Excel 预算表。也可以直接告诉我们你想做什么。"],
};

/** The opening line, with the member's name when there is a usable one. */
const GREETING: Record<Locale, (name: string | null) => string> = {
  en: (name) => `Hi${name ? ` ${name}` : ""}, I’m your Agent Manager. Great to meet you!`,
  ja: (name) => `${name ? `${name}さん、` : ""}はじめまして！エージェントマネージャーです。`,
  "zh-CN": (name) => `${name ? `${name}，` : ""}你好！我是你的智能体经理，很高兴认识你。`,
};

/**
 * Two teammates saying hello, not a notice. The Agent Manager's welcome says
 * what it does, points at the Project Manager, suggests one first thing, and
 * asks about the member's work. The Project Manager answers in its own voice
 * and says how to reach it with `@`. Neither promises a run, a hired
 * specialist, or a prepared project. Agent-authored bodies render through the
 * Markdown pipeline, so the mention tokens display as chips.
 */
const GROUP_WELCOME_TEMPLATE: Record<Locale, string> = {
  en: "{{greeting}}\n\nThis group is just the three of us, so talk to me here anytime. My job is finding (or building) agents you can hand work to. For projects, {{pm}} is the one to ask.\n\nA nice first thing to try is a small Excel budget with Office Nina. Or start with whatever’s on your mind today. What kind of work do you do?",
  ja: "{{greeting}}\n\nここは私たち 3 人だけのグループなので、気軽に話しかけてくださいね。私の役目は、お仕事を任せられるエージェントを探したり、一緒に作ったりすることです。プロジェクトのことは {{pm}} が得意なので、そちらもぜひ頼ってください。\n\n最初は、Office Nina と小さな Excel の予算表を作ってみるのがおすすめです。もちろん、いま気になっていることからでも大丈夫。普段どんなお仕事をされているか、よかったら聞かせてください！",
  "zh-CN": "{{greeting}}\n\n这个群组只有我们三个，有什么事随时在这里跟我说。我的工作是帮你找到能分担工作的智能体，或者和你一起打造一个。项目方面的事，找 {{pm}} 最合适。\n\n第一步可以先和 Office Nina 做一份简单的 Excel 预算表。当然，也可以从你眼下最关心的事开始。你平时主要做哪些工作呢？",
};

const GROUP_HELLO_TEMPLATE: Record<Locale, string> = {
  en: "And I’m your Project Manager. Nice to meet you too!\n\nWhen an idea starts taking shape, let’s turn it into a project together. I’m good at keeping the docs, data, and progress in one place. To reach me, mention {{pm}} in your message. For anything about agents, {{am}} is your go-to.",
  ja: "プロジェクトマネージャーです。私からもよろしくお願いします！\n\nやりたいことが形になってきたら、一緒にプロジェクトにまとめましょう。資料やデータ、進み具合を一か所に整理しておくのが得意です。私に声をかけるときは {{pm}} と呼んでくださいね。エージェント探しは {{am}} にお任せです。",
  "zh-CN": "我是项目经理，也很高兴认识你！\n\n等想法渐渐成形，我们一起把它整理成项目。我擅长把资料、数据和进度集中放在一处。找我的时候，在消息里提到 {{pm}} 就行。找智能体的事，交给 {{am}} 就好。",
};

// Same shape `parseMentions` accepts; anything else would render as a raw token.
const AGENT_SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,62}$/i;

/**
 * A display name safe to greet with, or null. Emails, markup, and anything
 * that could read as a mention token are dropped rather than escaped.
 */
export function welcomeGreetingName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value
    .replace(/[\u0000-\u001f\u007f<>[\]()*_`#|~\\]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return name && name.length <= 40 && !name.includes("@") ? name : null;
}

function render(
  template: string,
  locale: Locale,
  managers: GroupWelcomeManagers,
  name: string | null = null,
): string {
  for (const slug of [managers.agentManagerSlug, managers.projectManagerSlug]) {
    if (!AGENT_SLUG_RE.test(slug)) throw new Error("group_welcome_invalid_manager_slug");
  }
  const labels = MANAGER_LABELS[locale];
  const am = formatMention({ kind: "agent", ref: managers.agentManagerSlug, label: labels.am });
  const pm = formatMention({ kind: "agent", ref: managers.projectManagerSlug, label: labels.pm });
  return template
    .replaceAll("{{greeting}}", GREETING[locale](welcomeGreetingName(name)))
    .replaceAll("{{am}}", am)
    .replaceAll("{{pm}}", pm);
}

/** The Agent Manager's welcome for one member: their own managers as mention tokens. */
export function groupWelcomeBody(
  locale: Locale,
  managers: GroupWelcomeManagers,
  memberName: string | null = null,
): string {
  return render(GROUP_WELCOME_TEMPLATE[locale], locale, managers, memberName);
}

/** The Project Manager's hello that follows the welcome. */
export function groupHelloBody(locale: Locale, managers: GroupWelcomeManagers): string {
  return render(GROUP_HELLO_TEMPLATE[locale], locale, managers);
}

/** Every former managed welcome this member could still have, unedited. */
export function legacyGroupWelcomeBodies(
  locale: Locale,
  managers: GroupWelcomeManagers,
): string[] {
  return [
    ...LEGACY_GROUP_WELCOME_COPY[locale],
    ...LEGACY_GROUP_WELCOME_TEMPLATES[locale].map((template) => render(template, locale, managers)),
  ];
}

type GroupWelcomeInput = {
  tenantId: string;
  channelId: string;
  /** The Agent Manager, who posts the welcome. */
  agentId: string;
  /** The Project Manager, who posts the hello. */
  projectManagerAgentId: string;
  locale: Locale;
  managers: GroupWelcomeManagers;
  memberName: string | null;
};

/**
 * Explicit operator action only; ensureGroupWelcome never upgrades old messages.
 * The body predicate protects concurrent user edits. Only body changes: the
 * original author, created_at and group activity stay intact; updated_at records
 * the edit through the database's normal message trigger.
 */
export async function upgradeManagedGroupWelcome(
  admin: SupabaseClient<Database>,
  input: GroupWelcomeInput,
): Promise<boolean> {
  const updated = await admin.from("feed_messages")
    .update({ body: groupWelcomeBody(input.locale, input.managers, input.memberName) })
    .eq("tenant_id", input.tenantId)
    .eq("channel_id", input.channelId)
    .eq("onboarding_key", GROUP_WELCOME_KEY)
    .eq("agent_id", input.agentId)
    .is("author_id", null)
    .is("parent_id", null)
    .in("body", legacyGroupWelcomeBodies(input.locale, input.managers))
    .select("id");
  if (updated.error) throw new Error("group_welcome_upgrade_failed");
  return (updated.data?.length ?? 0) > 0;
}

/**
 * The Project Manager answers an existing welcome, dated one second after it
 * so it reads as the reply even when added to a group that has moved on. A
 * group without the welcome gets no hello. Returns whether this call added it.
 */
export async function ensureProjectManagerHello(
  admin: SupabaseClient<Database>,
  input: GroupWelcomeInput,
): Promise<boolean> {
  const welcome = await admin.from("feed_messages")
    .select("created_at").eq("tenant_id", input.tenantId)
    .eq("channel_id", input.channelId).eq("onboarding_key", GROUP_WELCOME_KEY)
    .maybeSingle();
  if (welcome.error) throw new Error("group_welcome_lookup_failed");
  if (!welcome.data) return false;
  const createdAt = new Date(Date.parse(welcome.data.created_at) + 1000).toISOString();

  const inserted = await admin.from("feed_messages").upsert({
    tenant_id: input.tenantId,
    channel_id: input.channelId,
    agent_id: input.projectManagerAgentId,
    author_id: null,
    parent_id: null,
    body: groupHelloBody(input.locale, input.managers),
    onboarding_key: GROUP_HELLO_KEY,
    resource_refs: [],
    created_at: createdAt,
  }, { onConflict: "channel_id,onboarding_key", ignoreDuplicates: true }).select("id");
  if (inserted.error) throw new Error("group_hello_create_failed");

  const saved = await admin.from("feed_messages")
    .select("agent_id,created_at").eq("tenant_id", input.tenantId)
    .eq("channel_id", input.channelId).eq("onboarding_key", GROUP_HELLO_KEY)
    .maybeSingle();
  if (saved.error || !saved.data || saved.data.agent_id !== input.projectManagerAgentId)
    throw new Error("group_hello_verification_failed");
  await touchGroupActivity(admin, input, saved.data.created_at);
  return (inserted.data?.length ?? 0) > 0;
}

// Never rewinds a newer conversation, so a retry can repair an interrupted
// touch without making an old welcome look new.
async function touchGroupActivity(
  admin: SupabaseClient<Database>,
  input: GroupWelcomeInput,
  timestamp: string,
) {
  const touched = await admin.from("feed_channels")
    .update({ last_message_at: timestamp }).eq("tenant_id", input.tenantId)
    .eq("id", input.channelId)
    .or(`last_message_at.is.null,last_message_at.lt.${timestamp}`);
  if (touched.error) throw new Error("group_welcome_activity_failed");
}

/** Caller holds the onboarding lease and has verified the private trio. */
export async function ensureGroupWelcome(
  admin: SupabaseClient<Database>,
  input: GroupWelcomeInput,
) {
  // A completed full-tour welcome already introduces these features.
  const fullWelcome = await admin.from("feed_messages")
    .select("id").eq("tenant_id", input.tenantId)
    .eq("channel_id", input.channelId).eq("onboarding_key", "welcome-v1")
    .maybeSingle();
  if (fullWelcome.error) throw new Error("group_welcome_lookup_failed");
  if (fullWelcome.data) return;

  const inserted = await admin.from("feed_messages").upsert({
    tenant_id: input.tenantId,
    channel_id: input.channelId,
    agent_id: input.agentId,
    author_id: null,
    parent_id: null,
    body: groupWelcomeBody(input.locale, input.managers, input.memberName),
    onboarding_key: GROUP_WELCOME_KEY,
    resource_refs: [],
  }, { onConflict: "channel_id,onboarding_key", ignoreDuplicates: true });
  if (inserted.error) throw new Error("group_welcome_create_failed");

  // Read the persisted timestamp so retries can repair an interrupted touch
  // without changing edited messages or making old welcomes appear new.
  const saved = await admin.from("feed_messages")
    .select("agent_id,created_at").eq("tenant_id", input.tenantId)
    .eq("channel_id", input.channelId).eq("onboarding_key", GROUP_WELCOME_KEY)
    .maybeSingle();
  if (saved.error || !saved.data || saved.data.agent_id !== input.agentId)
    throw new Error("group_welcome_verification_failed");
  await touchGroupActivity(admin, input, saved.data.created_at);
  await ensureProjectManagerHello(admin, input);
}
