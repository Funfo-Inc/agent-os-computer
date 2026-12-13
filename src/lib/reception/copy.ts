// Copy for the Reception project (one per agent with a phone line) and for the
// messages and follow-ups calls post into its discussion. One variant per
// locale, kept in lockstep — `copy.test.ts` checks parity. The table's column
// names and select values are NOT here: the runtime writes them too, so they
// live in schema.ts, parity-tested against the runtime's reception-schema.ts.

import type { Locale } from "@/lib/i18n/locales";

import {
  RECEPTION_FIELD_NAMES,
  RECEPTION_URGENCY_LABELS,
  type ReceptionUrgency,
} from "./schema";

export type ReceptionCopy = {
  projectName: (agentName: string) => string;
  projectDescription: (agentName: string) => string;
  guideTitle: string;
  guideBody: string;
  messageHeading: string;
  handOffHeading: string;
  handOffToldCaller: string;
  handOffWorking: (agentName: string) => string;
  handOffNotStarted: string;
  handOffSessionTitle: (task: string) => string;
  /** The language the follow-up run writes its summary in, named in English for the prompt. */
  summaryLanguage: string;
};

const GUIDE_EN = `This page is what your agent knows on a phone call. It reads it at the start of every call and answers callers from it, so write it the way you would brief a new receptionist, and keep it short.

## About us
- Business name:
- What we do:
- Address and how to find us:

## Opening hours
-

## Common questions
- Q:
  A:

## Who handles what
- Bookings:
- Billing:

## Never say on the phone
- Prices or discounts that are not on this page
- Anyone's personal details`;

const GUIDE_JA = `このページは、電話に出るエージェントが知っている内容です。毎回の通話の最初に読み込み、この内容をもとに答えます。新しい受付担当に説明するつもりで、短めに書いてください。

## 私たちについて
- 店名・社名：
- 事業内容：
- 住所・アクセス：

## 営業時間
-

## よくある質問
- Q：
  A：

## 担当
- 予約：
- お支払い：

## 電話で伝えてはいけないこと
- このページにない料金や割引
- 個人の連絡先などの個人情報`;

const GUIDE_ZH = `这一页是接电话的智能体所掌握的信息。每次通话开始时它都会读取本页，并据此回答来电者。请像给新前台交代工作一样书写，尽量简短。

## 关于我们
- 店名/公司名：
- 业务内容：
- 地址与交通：

## 营业时间
-

## 常见问题
- 问：
  答：

## 负责人
- 预约：
- 付款：

## 电话中不能透露的内容
- 本页未列出的价格或折扣
- 任何人的个人信息`;

export const RECEPTION_COPY: Record<Locale, ReceptionCopy> = {
  en: {
    projectName: (agentName) => `Reception · ${agentName}`,
    projectDescription: (agentName) =>
      `Messages and follow-ups from phone calls to ${agentName}, and the guide it answers callers from.`,
    guideTitle: "Reception guide",
    guideBody: GUIDE_EN,
    messageHeading: "Phone message",
    handOffHeading: "Follow-up from a call",
    handOffToldCaller: "The caller was told",
    handOffWorking: (agentName) =>
      `${agentName} is working on it now. Anything that leaves the team waits for your approval.`,
    handOffNotStarted:
      "Not started automatically: too many follow-ups came in from calls in the last hour. Ask the agent to pick it up.",
    handOffSessionTitle: (task) => `Call follow-up: ${task}`,
    summaryLanguage: "English",
  },
  ja: {
    projectName: (agentName) => `受付 · ${agentName}`,
    projectDescription: (agentName) =>
      `${agentName} への電話の伝言と対応依頼、そして通話中に参照する受付ガイドです。`,
    guideTitle: "受付ガイド",
    guideBody: GUIDE_JA,
    messageHeading: "電話の伝言",
    handOffHeading: "通話後の対応依頼",
    handOffToldCaller: "発信者への案内",
    handOffWorking: (agentName) =>
      `${agentName} が対応を始めています。チームの外に出る操作は、あなたの承認を待ちます。`,
    handOffNotStarted:
      "自動では開始していません。直近1時間の通話からの対応依頼が多すぎるためです。エージェントに対応を依頼してください。",
    handOffSessionTitle: (task) => `通話後の対応：${task}`,
    summaryLanguage: "Japanese",
  },
  "zh-CN": {
    projectName: (agentName) => `前台 · ${agentName}`,
    projectDescription: (agentName) =>
      `打给 ${agentName} 的电话留言与跟进事项，以及它接听来电时参考的前台指南。`,
    guideTitle: "前台指南",
    guideBody: GUIDE_ZH,
    messageHeading: "电话留言",
    handOffHeading: "通话后的跟进事项",
    handOffToldCaller: "已告知来电者",
    handOffWorking: (agentName) =>
      `${agentName} 正在处理。任何发往团队之外的操作都会等待你的批准。`,
    handOffNotStarted: "未自动开始：过去一小时内来自通话的跟进事项过多。请让智能体接手处理。",
    handOffSessionTitle: (task) => `通话后跟进：${task}`,
    summaryLanguage: "Simplified Chinese",
  },
};

export type ReceptionMessageInput = {
  callerName?: string;
  callerIdNumber?: string;
  callbackNumberAsHeard?: string;
  reason: string;
  urgency: ReceptionUrgency;
};

/** The discussion post for a message, labelled like the Messages table's columns. */
export function receptionMessagePost(locale: Locale, message: ReceptionMessageInput): string {
  const fields = RECEPTION_FIELD_NAMES[locale];
  const urgency = RECEPTION_URGENCY_LABELS[locale][message.urgency];
  const details = [
    message.callerName ? `- ${fields.caller}: ${message.callerName}` : "",
    message.callerIdNumber ? `- ${fields.callerId}: ${message.callerIdNumber}` : "",
    message.callbackNumberAsHeard ? `- ${fields.callback}: ${message.callbackNumberAsHeard}` : "",
  ].filter(Boolean);
  return [
    `**${RECEPTION_COPY[locale].messageHeading}** · ${urgency}`,
    details.join("\n"),
    message.reason,
  ]
    .filter(Boolean)
    .join("\n\n");
}

export type ReceptionHandOffInput = {
  task: string;
  toldCaller: string;
  urgency: ReceptionUrgency;
};

export function receptionHandOffPost(
  locale: Locale,
  input: ReceptionHandOffInput & { agentName: string; callerIdNumber?: string; started: boolean },
): string {
  const copy = RECEPTION_COPY[locale];
  const fields = RECEPTION_FIELD_NAMES[locale];
  return [
    `**${copy.handOffHeading}** · ${RECEPTION_URGENCY_LABELS[locale][input.urgency]}`,
    input.callerIdNumber ? `- ${fields.callerId}: ${input.callerIdNumber}` : "",
    input.task,
    `${copy.handOffToldCaller}: ${input.toldCaller}`,
    input.started ? copy.handOffWorking(input.agentName) : copy.handOffNotStarted,
  ]
    .filter(Boolean)
    .join("\n\n");
}
