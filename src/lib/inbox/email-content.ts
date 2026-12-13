/**
 * Email copy for inbox notifications: an `inbox_notifications` row that
 * `createInboxNotifications` inserts is also delivered to the recipient's
 * mailbox through Resend, and this module decides what that email says.
 * Which kinds are delivered is decided there, not here: a Project's chat
 * (`project_comment_created`) and an agent's question (`agent_question`) are
 * inbox only, so their copy below is not sent today.
 *
 * Pure string work — no Supabase, no env, no fetch — so the per-kind copy is
 * testable on its own. The caller resolves people and agents to display names
 * (payloads carry *ids*; an email must never lead with a uuid —
 * `inboxEmailNameRefs` lists the ids a row needs) and hands them in, along
 * with the recipient's locale (`user_metadata.locale`) so the email arrives in
 * the language their workspace is set to. `EmailStrings` is one required field
 * per phrase, so a new locale or a new phrase fails the typecheck until every
 * variant exists.
 *
 * A discussion email (a group message, a project or task comment) has to stand
 * on its own in a mailbox, far from the app: its subject says who wrote, where
 * and why it reached you ("Cody replied to you in #launch"), the message keeps
 * its line breaks, the message it answers is quoted above it, and the footer
 * names the agent computer it came from. It carries the whole message, not the
 * inbox row's clipped preview, as plain text: a long agent answer or a failed
 * run's error reads to its end without opening the app. Nothing folds (why:
 * the layout's notes on a mail that opens in place).
 */

import { formatAgentEditChanges, parseAgentEditChanges } from "@/lib/agents/edit-notification-changes";
import { emailButton, emailContext, emailLayout, emailQuote } from "@/lib/email/layout";
import type { Locale } from "@/lib/i18n/locales";
import {
  clipPreview,
  PREVIEW_MAX_CHARS,
  previewLines,
  previewText,
} from "@/lib/inbox/preview-text";
import type { Json } from "@/lib/supabase/types";

type JsonObject = { [key: string]: Json | undefined };

function asObject(payload: Json | null | undefined): JsonObject {
  return payload && typeof payload === "object" && !Array.isArray(payload)
    ? (payload as JsonObject)
    : {};
}

function asText(value: Json | undefined): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

/**
 * A stored message preview as one plain line. It is the Markdown the author
 * wrote, so a mail would otherwise print `[label](projects/<uuid>/…)` verbatim;
 * this is the inbox row's own flattening, minus the links a mail line can't
 * carry.
 */
function asPreview(value: Json | undefined): string | null {
  const text = asText(value);
  return text ? previewText(text) || null : null;
}

/**
 * A stored message preview as written — line breaks and list items kept — for
 * a discussion email, which quotes the message instead of summarizing it.
 * `maxLines` keeps a quoted context from outweighing the message itself.
 */
function asMessage(value: Json | undefined, maxLines = Infinity): string | null {
  const text = asText(value);
  if (!text) return null;
  const lines = previewLines(text).split("\n");
  if (lines.length <= maxLines) return lines.join("\n") || null;
  return `${lines.slice(0, maxLines).join("\n")} …`;
}

/** How much of the answered message a discussion email quotes. */
const CONTEXT_MAX_LINES = 4;

/**
 * The most of a message an email carries. Past it the button opens the rest:
 * Gmail clips a mail over ~100 KB behind "View entire message", and CJK text
 * is three bytes a character.
 */
const EMAIL_MESSAGE_MAX_CHARS = 10_000;

/** How much of a mail an inbox list previews: about what the inbox row holds. */
const PREHEADER_MAX_CHARS = PREVIEW_MAX_CHARS;

/**
 * The one line an inbox list shows after the subject: the start of the mail's
 * detail, without its line breaks. Clipped, because the mail already carries
 * the whole message once and a hidden second copy only brings it closer to the
 * size where Gmail clips it.
 */
export function emailPreheader(detail: string): string {
  const line = detail.replace(/\s+/g, " ").trim();
  if (line.length <= PREHEADER_MAX_CHARS) return line;
  // Never split a surrogate pair: half an emoji renders as a box.
  const code = line.charCodeAt(PREHEADER_MAX_CHARS - 1);
  const at = code >= 0xd800 && code <= 0xdbff ? PREHEADER_MAX_CHARS - 1 : PREHEADER_MAX_CHARS;
  return `${line.slice(0, at).trimEnd()}…`;
}

export type InboxEmailCopy = {
  subject: string;
  /**
   * Optional second line: a filename, an update summary, or a discussion
   * email's whole message.
   */
  detail: string | null;
  /** What a reply answers, quoted above it: "You wrote:" and an excerpt. */
  context?: { label: string; text: string } | null;
  /** The button lands on a message, so it says "Open message". */
  opensMessage?: boolean;
};

/**
 * Display names the copy may need beyond the actor, resolved by the caller
 * from the ids `inboxEmailNameRefs` lists.
 */
export type InboxEmailNames = {
  /** User id → display name. */
  users?: ReadonlyMap<string, string>;
  /** Agent id → display name. */
  agents?: ReadonlyMap<string, string>;
  /** The recipient, so a reply to their own message reads "You wrote:". */
  recipientUserId?: string | null;
};

type EmailStrings = {
  /** Formats a known human actor's display name (ja appends さん). */
  actor: (name: string) => string;
  fallbackTeammate: string;
  fallbackAgent: string;
  fallbackSpecialist: string;
  fallbackProject: string;
  untitledChat: string;
  driveObjectCreated: (agent: string) => string;
  driveFolderShared: (actor: string) => string;
  chatSessionShared: (actor: string) => string;
  /** Someone put the recipient on a task (by hand, or through their agent). */
  taskMentioned: (actor: string) => string;
  /** The person a task was given to marked it done; the recipient asked for it. */
  taskCompleted: (actor: string) => string;
  /*
   * Where a discussion message landed, as the discussion subjects below embed
   * it. ja / zh pad a bare name with spaces and let a 「」-quoted one sit flush,
   * so the particles around it read naturally either way.
   */
  placeGroup: (name: string) => string;
  placeProject: (name: string) => string;
  placeTask: (title: string | null) => string;
  /** A task's run that ended: `place` is `placeTask`. */
  taskRunFinished: (agent: string, place: string) => string;
  taskRunFailed: (agent: string, place: string) => string;
  taskRunCancelled: (place: string) => string;
  /** An agent's reply to the recipient's own request. */
  discussionAnswered: (actor: string, place: string) => string;
  discussionMentioned: (actor: string, place: string) => string;
  /** A reply in a thread the recipient is part of. */
  discussionReplied: (actor: string, place: string) => string;
  discussionCommented: (actor: string, place: string) => string;
  youWrote: string;
  wrote: (author: string) => string;
  /** The context label when its author can't be named. */
  inReplyTo: string;
  /** Footer: the agent computer the notification came from. */
  fromWorkspace: (name: string) => string;
  agentSharedWorkspace: (agent: string) => string;
  sharedBy: (actor: string) => string;
  agentIntroduced: (actor: string, agent: string) => string;
  agentMemberGranted: (actor: string, agent: string) => string;
  agentCloned: (actor: string, agent: string) => string;
  agentConfigEdited: (actor: string, agent: string) => string;
  agentOwnerChanged: (actor: string, agent: string) => string;
  agentDeleted: (actor: string, agent: string) => string;
  specialistUpdatedTo: (agent: string, version: string) => string;
  specialistUpdated: (agent: string) => string;
  agentQuestion: (agent: string) => string;
  modelFallbackEngaged: (agent: string) => string;
  modelFallbackDetail: (model: string) => string;
  lineQuotaLow: (agent: string) => string;
  lineQuotaOut: (agent: string) => string;
  lineQuotaUsed: (used: number, limit: number) => string;
  lineQuotaLowDetail: string;
  lineQuotaOutDetail: string;
  /** `name` is the person who was signed in; null when Lark gave no name. */
  larkSignInEnded: (agent: string, name: string | null) => string;
  larkSignInExpiredDetail: (agent: string) => string;
  larkSignInRemovedDetail: (agent: string) => string;
  runInterrupted: (agent: string) => string;
  runInterruptedDetail: string;
  genericSubject: string;
  /** The button for a discussion message, which it opens directly. */
  openMessage: string;
  /** The button for every other kind: it opens what the inbox row would. */
  openInApp: string;
  textCta: string;
};

const EMAIL_STRINGS: Record<Locale, EmailStrings> = {
  en: {
    actor: (name) => name,
    fallbackTeammate: "A teammate",
    fallbackAgent: "An agent",
    fallbackSpecialist: "A specialist",
    fallbackProject: "a project",
    untitledChat: "Untitled chat",
    driveObjectCreated: (agent) => `${agent} added a file to your Drive`,
    driveFolderShared: (actor) => `${actor} shared a folder with you`,
    chatSessionShared: (actor) => `${actor} shared a chat with you`,
    taskMentioned: (actor) => `${actor} gave you a task`,
    taskCompleted: (actor) => `${actor} finished a task you asked for`,
    placeGroup: (name) => `#${name}`,
    placeProject: (name) => name,
    placeTask: (title) => (title ? `the task "${title}"` : "a task"),
    taskRunFinished: (agent, place) => `${agent} finished ${place}`,
    taskRunFailed: (agent, place) => `${agent} could not finish ${place}`,
    taskRunCancelled: (place) => `A run of ${place} was cancelled`,
    discussionAnswered: (actor, place) => `${actor} replied to you in ${place}`,
    discussionMentioned: (actor, place) => `${actor} mentioned you in ${place}`,
    discussionReplied: (actor, place) => `${actor} replied in ${place}`,
    discussionCommented: (actor, place) => `${actor} commented in ${place}`,
    youWrote: "You wrote:",
    wrote: (author) => `${author} wrote:`,
    inReplyTo: "In reply to:",
    fromWorkspace: (name) => `Sent from the agent computer "${name}"`,
    agentSharedWorkspace: (agent) => `"${agent}" was shared with your agent computer`,
    sharedBy: (actor) => `Shared by ${actor}`,
    agentIntroduced: (actor, agent) => `${actor} introduced you to "${agent}"`,
    agentMemberGranted: (actor, agent) => `${actor} gave you access to "${agent}"`,
    agentCloned: (actor, agent) => `${actor} cloned your agent "${agent}"`,
    agentConfigEdited: (actor, agent) => `${actor} changed your agent "${agent}"`,
    agentOwnerChanged: (actor, agent) => `${actor} changed who owns "${agent}"`,
    agentDeleted: (actor, agent) => `${actor} deleted your agent "${agent}"`,
    specialistUpdatedTo: (agent, version) => `${agent} was updated to version ${version}`,
    specialistUpdated: (agent) => `${agent} was updated`,
    agentQuestion: (agent) => `${agent} asked you a question`,
    modelFallbackEngaged: (agent) =>
      `${agent} switched to the fallback model — the ChatGPT subscription hit its usage limit`,
    modelFallbackDetail: (model) =>
      `Calls now run on ${model} and bill your API key until the subscription's limit resets.`,
    lineQuotaLow: (agent) => `${agent}'s LINE account is running out of messages`,
    lineQuotaOut: (agent) => `${agent}'s LINE account is out of messages`,
    lineQuotaUsed: (used, limit) => `${used} of ${limit} messages used this month.`,
    lineQuotaLowDetail:
      "Quick answers to people who write in are free. Messages the agent starts, and answers that take over a minute, count. Raise the plan in LINE Official Account Manager if you need more.",
    lineQuotaOutDetail:
      "Until the allowance resets next month, messages the agent starts and answers that take over a minute won't arrive. Raise the plan in LINE Official Account Manager to keep sending.",
    larkSignInEnded: (agent, name) =>
      name
        ? `${agent} is signed out of ${name}'s Lark account`
        : `${agent} is signed out of a personal Lark account`,
    larkSignInExpiredDetail: (agent) =>
      `Lark ends a sign-in that goes 7 days without use. Open a chat with ${agent} and ask it to sign in to Lark again.`,
    larkSignInRemovedDetail: (agent) =>
      `Lark refused to renew the sign-in, so it was removed. Open a chat with ${agent} and ask it to sign in to Lark again.`,
    runInterrupted: (agent) => `${agent} was interrupted before it could reply`,
    runInterruptedDetail:
      "The agent computer restarted mid-run, so this turn was lost and never saved. Send your message again to retry.",
    genericSubject: "You have a new notification",
    openMessage: "Open message",
    openInApp: "Open in Agent OS",
    textCta: "Open it in Agent OS:",
  },
  ja: {
    actor: (name) => `${name} さん`,
    fallbackTeammate: "チームメイト",
    fallbackAgent: "エージェント",
    fallbackSpecialist: "スペシャリスト",
    fallbackProject: "プロジェクト",
    untitledChat: "無題のチャット",
    driveObjectCreated: (agent) => `${agent} がドライブにファイルを追加しました`,
    driveFolderShared: (actor) => `${actor}がフォルダを共有しました`,
    chatSessionShared: (actor) => `${actor}がチャットを共有しました`,
    taskMentioned: (actor) => `${actor}からタスクが届きました`,
    taskCompleted: (actor) => `${actor}があなたの依頼したタスクを完了しました`,
    placeGroup: (name) => ` #${name} `,
    placeProject: (name) => ` ${name} `,
    placeTask: (title) => `「${title ?? "タスク"}」`,
    taskRunFinished: (agent, place) => `${agent}が${place}を完了しました`,
    taskRunFailed: (agent, place) => `${agent}が${place}を完了できませんでした`,
    taskRunCancelled: (place) => `${place}の実行がキャンセルされました`,
    discussionAnswered: (actor, place) => `${actor}が${place}であなたに返信しました`,
    discussionMentioned: (actor, place) => `${actor}が${place}であなたをメンションしました`,
    discussionReplied: (actor, place) => `${actor}が${place}で返信しました`,
    discussionCommented: (actor, place) => `${actor}が${place}にコメントしました`,
    youWrote: "あなたのメッセージ:",
    wrote: (author) => `${author}のメッセージ:`,
    inReplyTo: "返信先のメッセージ:",
    fromWorkspace: (name) => `エージェントコンピューター「${name}」からの通知です`,
    agentSharedWorkspace: (agent) => `「${agent}」がエージェントコンピューターに共有されました`,
    sharedBy: (actor) => `共有者: ${actor}`,
    agentIntroduced: (actor, agent) => `${actor}が「${agent}」を紹介しました`,
    agentMemberGranted: (actor, agent) => `${actor}が「${agent}」へのアクセスを許可しました`,
    agentCloned: (actor, agent) => `${actor}があなたのエージェント「${agent}」をクローンしました`,
    agentConfigEdited: (actor, agent) => `${actor}があなたのエージェント「${agent}」を変更しました`,
    agentOwnerChanged: (actor, agent) => `${actor}が「${agent}」の所有者を変更しました`,
    agentDeleted: (actor, agent) => `${actor}があなたのエージェント「${agent}」を削除しました`,
    specialistUpdatedTo: (agent, version) =>
      `${agent} がバージョン ${version} に更新されました`,
    specialistUpdated: (agent) => `${agent} が更新されました`,
    agentQuestion: (agent) => `${agent} から質問があります`,
    modelFallbackEngaged: (agent) =>
      `${agent} がフォールバックモデルに切り替わりました — ChatGPT サブスクリプションが利用上限に達しました`,
    modelFallbackDetail: (model) =>
      `以降の呼び出しは ${model} で実行され、上限がリセットされるまで API キーに課金されます。`,
    lineQuotaLow: (agent) => `${agent} のLINE公式アカウントのメッセージ通数が残りわずかです`,
    lineQuotaOut: (agent) => `${agent} のLINE公式アカウントのメッセージ通数が上限に達しました`,
    lineQuotaUsed: (used, limit) => `今月は ${limit} 通中 ${used} 通を使いました。`,
    lineQuotaLowDetail:
      "話しかけてきた人へのすぐの返信は無料です。エージェントから送るメッセージと、1分以上かかった返信は通数に数えられます。足りない場合は LINE Official Account Manager でプランを上げてください。",
    lineQuotaOutDetail:
      "来月に通数がリセットされるまで、エージェントから送るメッセージと、1分以上かかった返信は届きません。送り続けるには LINE Official Account Manager でプランを上げてください。",
    larkSignInEnded: (agent, name) =>
      name
        ? `${agent} が ${name} さんの Lark アカウントからサインアウトしました`
        : `${agent} が個人の Lark アカウントからサインアウトしました`,
    larkSignInExpiredDetail: (agent) =>
      `Lark は、7 日間使われなかったサインインを終了します。${agent} とのチャットを開き、もう一度 Lark にサインインするよう依頼してください。`,
    larkSignInRemovedDetail: (agent) =>
      `Lark がサインインの更新を受け付けなかったため、サインインが削除されました。${agent} とのチャットを開き、もう一度 Lark にサインインするよう依頼してください。`,
    runInterrupted: (agent) => `${agent} は応答する前に中断されました`,
    runInterruptedDetail:
      "実行中にエージェントコンピューターが再起動したため、このやり取りは失われ、保存されませんでした。もう一度メッセージを送信してください。",
    genericSubject: "新しい通知があります",
    openMessage: "メッセージを開く",
    openInApp: "Agent OS で開く",
    textCta: "Agent OS で開く:",
  },
  "zh-CN": {
    actor: (name) => name,
    fallbackTeammate: "一位同事",
    fallbackAgent: "一个智能体",
    fallbackSpecialist: "一位专家",
    fallbackProject: "项目",
    untitledChat: "未命名聊天",
    driveObjectCreated: (agent) => `${agent} 向你的云盘添加了一个文件`,
    driveFolderShared: (actor) => `${actor} 与你共享了一个文件夹`,
    chatSessionShared: (actor) => `${actor} 与你共享了一个聊天`,
    taskMentioned: (actor) => `${actor} 给你分配了一个任务`,
    taskCompleted: (actor) => `${actor} 完成了你交代的任务`,
    placeGroup: (name) => ` #${name} `,
    placeProject: (name) => ` ${name} `,
    placeTask: (title) => `「${title ?? "任务"}」`,
    taskRunFinished: (agent, place) => `${agent} 完成了${place}`,
    taskRunFailed: (agent, place) => `${agent} 未能完成${place}`,
    taskRunCancelled: (place) => `${place}的运行已取消`,
    discussionAnswered: (actor, place) => `${actor} 在${place}中回复了你`,
    discussionMentioned: (actor, place) => `${actor} 在${place}中提及了你`,
    discussionReplied: (actor, place) => `${actor} 在${place}的话题串中发表了回复`,
    discussionCommented: (actor, place) => `${actor} 在${place}中发表了评论`,
    youWrote: "你的消息：",
    wrote: (author) => `${author} 的消息：`,
    inReplyTo: "回复的消息：",
    fromWorkspace: (name) => `来自智能体电脑「${name}」的通知`,
    agentSharedWorkspace: (agent) => `「${agent}」已共享到你的智能体电脑`,
    sharedBy: (actor) => `共享者：${actor}`,
    agentIntroduced: (actor, agent) => `${actor} 向你推荐了「${agent}」`,
    agentMemberGranted: (actor, agent) => `${actor} 授予了你访问「${agent}」的权限`,
    agentCloned: (actor, agent) => `${actor} 克隆了你的智能体「${agent}」`,
    agentConfigEdited: (actor, agent) => `${actor} 修改了你的智能体「${agent}」`,
    agentOwnerChanged: (actor, agent) => `${actor} 变更了「${agent}」的所有者`,
    agentDeleted: (actor, agent) => `${actor} 删除了你的智能体「${agent}」`,
    specialistUpdatedTo: (agent, version) => `${agent} 已更新到版本 ${version}`,
    specialistUpdated: (agent) => `${agent} 已更新`,
    agentQuestion: (agent) => `${agent} 向你提问`,
    modelFallbackEngaged: (agent) =>
      `${agent} 已切换到备用模型 — ChatGPT 订阅已达用量上限`,
    modelFallbackDetail: (model) =>
      `后续调用将使用 ${model}，在上限重置前将按 API 密钥计费。`,
    lineQuotaLow: (agent) => `${agent} 的 LINE 官方账号消息条数即将用完`,
    lineQuotaOut: (agent) => `${agent} 的 LINE 官方账号消息条数已用完`,
    lineQuotaUsed: (used, limit) => `本月已使用 ${limit} 条中的 ${used} 条。`,
    lineQuotaLowDetail:
      "及时回复来信的人是免费的。智能体主动发送的消息和超过一分钟才发出的回复会计入条数。如需更多，请在 LINE Official Account Manager 中升级方案。",
    lineQuotaOutDetail:
      "在下月额度重置之前，智能体主动发送的消息和超过一分钟才发出的回复都无法送达。如需继续发送，请在 LINE Official Account Manager 中升级方案。",
    larkSignInEnded: (agent, name) =>
      name ? `${agent} 已退出 ${name} 的 Lark 账号` : `${agent} 已退出个人 Lark 账号`,
    larkSignInExpiredDetail: (agent) =>
      `连续 7 天未使用的登录会被 Lark 结束。请打开与 ${agent} 的聊天，让它重新登录 Lark。`,
    larkSignInRemovedDetail: (agent) =>
      `Lark 拒绝为该登录续期，登录已被移除。请打开与 ${agent} 的聊天，让它重新登录 Lark。`,
    runInterrupted: (agent) => `${agent} 在回复前被中断`,
    runInterruptedDetail:
      "运行期间智能体电脑重启，本次对话已丢失且未保存。请重新发送你的消息。",
    genericSubject: "你有一条新通知",
    openMessage: "打开消息",
    openInApp: "在 Agent OS 中打开",
    textCta: "在 Agent OS 中打开：",
  },
};

/**
 * The user id whose display name the copy wants as the actor ("Wei shared a
 * folder with you"), or null when the kind has no human actor worth naming.
 */
export function inboxEmailActorUserId(kind: string, payload: Json | null): string | null {
  const p = asObject(payload);
  switch (kind) {
    case "drive_folder_shared":
    case "chat_session_shared":
    case "agent_shared_workspace":
    case "agent_introduced":
    case "agent_member_granted":
      return asText(p.sharedBy);
    case "agent_cloned":
      return asText(p.clonedBy) ?? asText(p.sharedBy);
    case "agent_config_edited":
      return asText(p.editedBy);
    case "agent_owner_changed":
      return asText(p.changedBy);
    case "agent_deleted":
      return asText(p.deletedBy);
    case "task_mentioned":
      return asText(p.mentionedBy);
    case "task_completed":
      return asText(p.completedBy);
    case "task_comment_created":
    case "project_comment_created":
    case "feed_message_created":
      return asText(p.authorUserId);
    default:
      return null;
  }
}

const DISCUSSION_KINDS = new Set([
  "task_comment_created",
  "project_comment_created",
  "feed_message_created",
]);

/**
 * Every id whose display name the email for this row may print: the actor,
 * and for a discussion message its agent author and the author of the message
 * it answers.
 */
export function inboxEmailNameRefs(
  kind: string,
  payload: Json | null,
): { userIds: string[]; agentIds: string[] } {
  const p = asObject(payload);
  const actor = inboxEmailActorUserId(kind, payload);
  if (!DISCUSSION_KINDS.has(kind)) return { userIds: actor ? [actor] : [], agentIds: [] };
  const replyTo = asObject(p.replyTo);
  const userIds = [actor, asText(replyTo.authorUserId)];
  const agentIds = [asText(p.agentId), asText(replyTo.agentId)];
  return {
    userIds: userIds.filter((id): id is string => id !== null),
    agentIds: agentIds.filter((id): id is string => id !== null),
  };
}

/**
 * The subject, message and quoted context every discussion kind shares; only
 * the place differs. Why the message reached the recipient decides the verb:
 * an agent answering them, a mention, a thread they are in, or a comment.
 */
/** Who wrote a discussion message, as its email's subject names them. */
function discussionAuthor(
  p: JsonObject,
  s: EmailStrings,
  actorName: string | null,
  names: InboxEmailNames,
): string {
  const agentId = asText(p.agentId);
  return asText(p.authorUserId)
    ? actorName
      ? s.actor(actorName)
      : s.fallbackTeammate
    : ((agentId ? names.agents?.get(agentId) : null) ??
      asText(p.agentName) ??
      (agentId ? s.fallbackAgent : s.fallbackTeammate));
}

function discussionCopy(
  p: JsonObject,
  s: EmailStrings,
  actorName: string | null,
  names: InboxEmailNames,
  place: string,
  message: string | null,
): InboxEmailCopy {
  const author = discussionAuthor(p, s, actorName, names);
  const subject =
    p.answered === true
      ? s.discussionAnswered(author, place)
      : p.mentioned === true
        ? s.discussionMentioned(author, place)
        : asText(p.parentId)
          ? s.discussionReplied(author, place)
          : s.discussionCommented(author, place);
  return {
    subject,
    // The whole message when the notifier handed it over; a row on its own
    // only has the clipped preview.
    detail: asMessage(message ? clipPreview(message, EMAIL_MESSAGE_MAX_CHARS) : p.preview),
    context: replyContext(asObject(p.replyTo), s, names),
    opensMessage: true,
  };
}

function replyContext(
  replyTo: JsonObject,
  s: EmailStrings,
  names: InboxEmailNames,
): InboxEmailCopy["context"] {
  const text = asMessage(replyTo.preview, CONTEXT_MAX_LINES);
  if (!text) return null;
  const userId = asText(replyTo.authorUserId);
  const agentId = asText(replyTo.agentId);
  if (userId && userId === names.recipientUserId) return { label: s.youWrote, text };
  const userName = userId ? names.users?.get(userId) : null;
  const agentName = agentId ? names.agents?.get(agentId) : null;
  const author = userName ? s.actor(userName) : agentName;
  return { label: author ? s.wrote(author) : s.inReplyTo, text };
}

export function inboxEmailContent(
  kind: string,
  payload: Json | null,
  actorName: string | null,
  locale: Locale,
  names: InboxEmailNames = {},
  /** A discussion message's whole text (`InboxNotificationInsert.emailMessage`). */
  message: string | null = null,
): InboxEmailCopy {
  const p = asObject(payload);
  const s = EMAIL_STRINGS[locale];
  const actor = actorName ? s.actor(actorName) : s.fallbackTeammate;
  switch (kind) {
    case "drive_object_created":
      return {
        subject: s.driveObjectCreated(asText(p.agentName) ?? s.fallbackAgent),
        detail: asText(p.filename),
      };
    case "drive_folder_shared":
      return {
        subject: s.driveFolderShared(actor),
        detail: asText(p.folderName),
      };
    case "chat_session_shared":
      return {
        subject: s.chatSessionShared(actor),
        detail: asText(p.title) ?? s.untitledChat,
      };
    case "task_mentioned":
      return {
        subject: s.taskMentioned(actor),
        detail: asText(p.ticketTitle),
      };
    case "task_completed":
      return {
        subject: s.taskCompleted(actor),
        detail: asText(p.ticketTitle),
      };
    case "task_comment_created": {
      const place = s.placeTask(asText(p.ticketTitle));
      const copy = discussionCopy(p, s, actorName, names, place, message);
      // A run that ended (`runStatus`, set by the run's own completion note)
      // is news about the task, not a comment on it.
      const runStatus = asText(p.runStatus);
      if (!runStatus) return copy;
      const agent = discussionAuthor(p, s, actorName, names);
      return {
        ...copy,
        subject:
          runStatus === "succeeded"
            ? s.taskRunFinished(agent, place)
            : runStatus === "cancelled"
              ? s.taskRunCancelled(place)
              : s.taskRunFailed(agent, place),
      };
    }
    case "project_comment_created": {
      const project = asText(p.projectName) ?? s.fallbackProject;
      // The message's home inside the project: the artifact (table/page/app)
      // whose channel it landed on; the project channel reads as the project.
      const artifact = asText(p.anchorName);
      return discussionCopy(
        p,
        s,
        actorName,
        names,
        s.placeProject(artifact ? `${project} / ${artifact}` : project),
        message,
      );
    }
    case "feed_message_created":
      // The group's name, as its sidebar and composer show it — never the
      // slug, which keeps only ASCII and turns 「群组2 仅成员」 into `#2`.
      return discussionCopy(
        p,
        s,
        actorName,
        names,
        s.placeGroup(asText(p.channelName) ?? asText(p.channelSlug) ?? "general"),
        message,
      );
    case "agent_shared_workspace":
      return {
        subject: s.agentSharedWorkspace(asText(p.agentName) ?? s.fallbackAgent),
        detail: actorName ? s.sharedBy(s.actor(actorName)) : null,
      };
    case "agent_introduced":
      return {
        subject: s.agentIntroduced(actor, asText(p.agentName) ?? s.fallbackAgent),
        detail: null,
      };
    case "agent_member_granted":
      return {
        subject: s.agentMemberGranted(actor, asText(p.agentName) ?? s.fallbackAgent),
        detail: null,
      };
    case "agent_cloned":
      return {
        subject: s.agentCloned(actor, asText(p.agentName) ?? s.fallbackAgent),
        detail: null,
      };
    case "agent_config_edited": {
      // What changed, one line per field; absent on rows written before the
      // change list existed, and when the version history couldn't be read.
      const changes = formatAgentEditChanges(parseAgentEditChanges(p.changes), locale);
      return {
        subject: s.agentConfigEdited(actor, asText(p.agentName) ?? s.fallbackAgent),
        detail: changes.length ? changes.join("\n") : null,
      };
    }
    case "agent_owner_changed":
      return {
        subject: s.agentOwnerChanged(actor, asText(p.agentName) ?? s.fallbackAgent),
        detail: null,
      };
    case "agent_deleted":
      return {
        subject: s.agentDeleted(actor, asText(p.agentName) ?? s.fallbackAgent),
        detail: null,
      };
    case "specialist_updated": {
      const agent = asText(p.agentName) ?? s.fallbackSpecialist;
      const version = asText(p.toVersion);
      return {
        subject: version ? s.specialistUpdatedTo(agent, version) : s.specialistUpdated(agent),
        detail: asText(p.summary),
      };
    }
    case "agent_question":
      return {
        subject: s.agentQuestion(asText(p.agentName) ?? s.fallbackAgent),
        detail: asPreview(p.preview),
      };
    case "agent_run_interrupted":
      return {
        subject: s.runInterrupted(asText(p.agentName) ?? s.fallbackAgent),
        detail: s.runInterruptedDetail,
      };
    case "model_fallback_engaged": {
      const model = asText(p.fallbackModel);
      return {
        subject: s.modelFallbackEngaged(asText(p.agentName) ?? s.fallbackAgent),
        detail: model ? s.modelFallbackDetail(model) : null,
      };
    }
    case "line_quota_alert": {
      const agent = asText(p.agentName) ?? s.fallbackAgent;
      const out = p.level === "out";
      const used = typeof p.used === "number" ? p.used : null;
      const limit = typeof p.limit === "number" ? p.limit : null;
      const counted = used !== null && limit !== null ? `${s.lineQuotaUsed(used, limit)} ` : "";
      return {
        subject: out ? s.lineQuotaOut(agent) : s.lineQuotaLow(agent),
        detail: `${counted}${out ? s.lineQuotaOutDetail : s.lineQuotaLowDetail}`,
      };
    }
    case "lark_signin_ended": {
      const agent = asText(p.agentName) ?? s.fallbackAgent;
      return {
        subject: s.larkSignInEnded(agent, asText(p.userName)),
        detail:
          p.reason === "removed" ? s.larkSignInRemovedDetail(agent) : s.larkSignInExpiredDetail(agent),
      };
    }
    default:
      return { subject: s.genericSubject, detail: null };
  }
}

/**
 * The CTA target for a notification email.
 *
 * The inbox feed is workspace-scoped — `GET /api/inbox/notifications` filters on
 * the *active* workspace — so the link has to name the workspace the
 * notification belongs to. A slugless `/inbox/notifications` isn't broken (the
 * app re-roots it under whatever workspace the recipient was last in), but for
 * anyone in two workspaces it silently opens the wrong feed and the
 * notification they were emailed about isn't in the list.
 *
 * A null slug falls back to that slugless path rather than dropping the CTA —
 * one workspace is the common case, and there the re-root lands correctly.
 *
 * With the notification's id the link carries `?open=<id>`: the inbox marks
 * that notification read and goes on to where its row would — the message
 * itself — so the reader lands on what the email was about, and the inbox
 * doesn't keep showing it as unread (opening a message directly never marks
 * its notification read).
 */
export function workspaceNotificationsUrl(
  appUrl: string | null | undefined,
  slug: string | null,
  notificationId?: string | null,
): string | null {
  if (!appUrl) return null;
  const path = slug
    ? `/${encodeURIComponent(slug)}/inbox/notifications`
    : "/inbox/notifications";
  const url = new URL(path, appUrl);
  if (notificationId) url.searchParams.set("open", notificationId);
  return url.toString();
}

export function renderInboxNotificationEmail({
  subject,
  detail,
  context,
  opensMessage,
  notificationsUrl,
  workspaceName,
  locale,
  appUrl,
}: InboxEmailCopy & {
  notificationsUrl: string | null;
  /** The agent computer the notification came from, named in the footer. */
  workspaceName?: string | null;
  locale: Locale;
  /** App origin the brand mark is served from. */
  appUrl?: string | null;
}): {
  html: string;
  text: string;
} {
  const s = EMAIL_STRINGS[locale];
  const footer = workspaceName ? s.fromWorkspace(workspaceName) : null;
  const text = [
    subject,
    ...(context
      ? ["", context.label, ...context.text.split("\n").map((line) => `> ${line}`.trimEnd())]
      : []),
    ...(detail ? ["", detail] : []),
    ...(notificationsUrl ? ["", s.textCta, notificationsUrl] : []),
    ...(footer ? ["", footer] : []),
  ].join("\n");

  const body =
    (context ? emailContext(context) : "") +
    (detail ? emailQuote(detail) : "") +
    (notificationsUrl
      ? emailButton({ label: opensMessage ? s.openMessage : s.openInApp, href: notificationsUrl })
      : "");
  const html = emailLayout({
    lang: locale,
    title: subject,
    preheader: detail ? emailPreheader(detail) : null,
    body: body || undefined,
    footer,
    appUrl,
  });

  return { html, text };
}
