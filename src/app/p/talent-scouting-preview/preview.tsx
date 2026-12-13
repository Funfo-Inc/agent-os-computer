"use client";

import { HttpAgent } from "@ag-ui/client";
import { CopilotChatMessageView, CopilotKitProvider, type Message } from "@copilotkit/react-core/v2";
import { useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import { AgentOsCopilotAssistantMessage } from "@/components/chat/agent-os-copilot-assistant-message";
import { AgentOsCopilotUserMessage } from "@/components/chat/agent-os-copilot-user-message";
import { latestActivityToolCallId } from "@/components/chat/message-transforms";
import { ThreadScrollView, renderStableThreadMessages } from "@/components/chat/thread-scroll-view";
import { AgentOsCopilotToolRenderers, CopilotRunStateContext } from "@/components/chat/tool-cards";
import type { RuntimeAgentsResponse } from "@/components/shell/types";
import { WorkspaceFetchProvider } from "@/lib/api/workspace-fetch-context";
import { LocaleProvider, type Locale } from "@/lib/i18n";
import { chatKeys } from "@/lib/query/keys";

// Design preview for Talent scouting: the Agent Manager answering "do you
// know someone who can be our receptionist?" from the Talent pool, through
// the real transcript renderer and the real `talent_offer` card. Sample data
// only — no agent run; "Add to team" here calls the real add route, which
// this preview's made-up agent computer can't satisfy.

const agents = { default: new HttpAgent({ url: "/unused-preview-agent" }) };
const WORKSPACE = "talent-preview";

type Scenario = "offer" | "on-team" | "cli";

const SPECIALIST: Record<Scenario, string> = { offer: "receptionist", "on-team": "receptionist", cli: "gws" };

const copy: Record<Locale, Record<Scenario, { ask: string; reason: string; answer: string }>> = {
  en: {
    offer: {
      ask: "Do you know about someone can be our receptionist?",
      reason: "Answers your phone, takes messages and transfers calls — exactly the job you described.",
      answer: "Nobody on your team handles reception yet, but **Receptionist Rosa** from the Talent pool does exactly this. Add Rosa from the card — the first chat walks you through the reception guide and phone number.",
    },
    "on-team": {
      ask: "Do you know about someone can be our receptionist?",
      reason: "Already on your team — answers your phone and takes messages.",
      answer: "You already have **Receptionist Rosa** on your team — open the chat from the card to set up or adjust your reception guide.",
    },
    cli: {
      ask: "Is there anyone who can handle my Gmail and calendar?",
      reason: "Works in your Gmail, Calendar and Drive with your own sign-in.",
      answer: "**Google Workspace Sam** from the Talent pool covers Gmail, Calendar and Drive. Adding Sam needs a tool installed on this agent computer first, so the card opens the Talent pool page instead.",
    },
  },
  ja: {
    offer: {
      ask: "受付をしてくれる人を知っていますか？",
      reason: "電話に出て、伝言を受け、担当者へ転送します。ご希望の仕事そのものです。",
      answer: "チームにはまだ受付担当がいませんが、タレントプールの **受付 Rosa** がまさにこの仕事をします。カードから追加してください。最初のチャットで受付ガイドと電話番号の設定を案内します。",
    },
    "on-team": {
      ask: "受付をしてくれる人を知っていますか？",
      reason: "すでにチームにいます。電話応対と伝言を担当します。",
      answer: "**受付 Rosa** はすでにチームにいます。カードからチャットを開いて、受付ガイドを設定・調整してください。",
    },
    cli: {
      ask: "Gmail とカレンダーを任せられる人はいますか？",
      reason: "あなた自身のサインインで Gmail・カレンダー・ドライブを扱います。",
      answer: "タレントプールの **Google Workspace Sam** が Gmail・カレンダー・ドライブを担当できます。追加にはこのエージェントコンピューターへのツールのインストールが先に必要なため、カードからタレントプールのページを開きます。",
    },
  },
  "zh-CN": {
    offer: {
      ask: "你知道谁能做我们的前台吗？",
      reason: "接听电话、记录留言并转接来电——正是你描述的工作。",
      answer: "团队里还没有负责前台的成员，但人才库中的 **前台 Rosa** 正是做这件事的。从卡片添加 Rosa——第一次聊天会带你设置前台指南和电话号码。",
    },
    "on-team": {
      ask: "你知道谁能做我们的前台吗？",
      reason: "已经在你的团队中，负责接听电话和记录留言。",
      answer: "**前台 Rosa** 已经在你的团队中——从卡片打开聊天，设置或调整前台指南。",
    },
    cli: {
      ask: "有谁能帮我处理 Gmail 和日历吗？",
      reason: "用你自己的登录处理 Gmail、日历和云端硬盘。",
      answer: "人才库中的 **Google Workspace Sam** 可以处理 Gmail、日历和云端硬盘。添加前需要先在这台智能体电脑上安装工具，所以卡片会打开人才库中的页面。",
    },
  },
};

function toolCall(id: string, name: string, args: unknown): Message {
  return { id, role: "assistant", content: "", toolCalls: [{ id, type: "function", function: { name, arguments: JSON.stringify(args) } }] };
}
function toolResult(id: string, output: unknown): Message {
  return { id: `${id}:result`, role: "tool", toolCallId: id, content: JSON.stringify(output) };
}

function transcript(locale: Locale, scenario: Scenario): Message[] {
  const text = copy[locale][scenario];
  const specialist = SPECIALIST[scenario];
  const query = scenario === "cli" ? "gmail calendar" : "receptionist";
  return [
    { id: "ask", role: "user", content: text.ask },
    toolCall("list", "agent_list", { query }),
    toolResult("list", {
      agents: [],
      talent_pool: [{ id: specialist, name: specialist, category: "", summary: "", ...(scenario === "on-team" ? { on_your_team: "receptionist-1a2b3c4d" } : {}) }],
    }),
    toolCall("offer", "talent_offer", { specialist, reason: text.reason }),
    toolResult("offer", { ok: true, specialist, note: "A card is showing." }),
    { id: "answer", role: "assistant", content: text.answer },
  ];
}

/** Seed (or clear) the viewer's own team so the card's "On your team" path renders. */
function useSeededTeam(onTeam: boolean) {
  const queryClient = useQueryClient();
  React.useEffect(() => {
    const team: RuntimeAgentsResponse = {
      agents: onTeam
        ? [{ id: "preview-rosa", slug: "receptionist-1a2b3c4d", name: "Receptionist Rosa", status: "active", is_owner: true }]
        : [],
      runtime: { ok: true, error: null, asleep: false, slugs: [], mountedSlugs: [], mismatches: { onlyInSupabase: [], onlyInRuntime: [] } },
    };
    queryClient.setQueryData(chatKeys.runtimeAgents(WORKSPACE), team);
  }, [onTeam, queryClient]);
}

export function TalentScoutingPreview() {
  const [locale, setLocale] = React.useState<Locale>("ja");
  const [scenario, setScenario] = React.useState<Scenario>("offer");
  const [narrow, setNarrow] = React.useState(false);
  const [dark, setDark] = React.useState(false);
  useSeededTeam(scenario === "on-team");
  const messages = React.useMemo(() => transcript(locale, scenario), [locale, scenario]);

  const controls = "inline-flex h-8 items-center gap-1.5 rounded-md border bg-background px-3 text-xs hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring";
  return (
    <main className={`${dark ? "dark " : ""}min-h-screen bg-background px-4 py-10 text-foreground sm:px-8`}>
      <div className="mx-auto max-w-4xl">
        <div className="mb-7 flex flex-wrap items-start justify-between gap-5">
          <div>
            <p className="mb-2 text-xs text-muted-foreground">Agent OS · Design preview</p>
            <h1 className="text-xl font-medium tracking-tight">Talent scouting</h1>
            <p className="mt-2 max-w-lg text-sm text-muted-foreground">Asked to find someone, the Agent Manager checks the team, scouts the Talent pool, and offers the specialist as a card.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <select aria-label="Preview scenario" className={controls} value={scenario} onChange={(event) => setScenario(event.target.value as Scenario)}>
              <option value="offer">Offer (instant add)</option>
              <option value="on-team">Already on your team</option>
              <option value="cli">Needs the Talent pool (CLI)</option>
            </select>
            <select aria-label="Preview language" className={controls} value={locale} onChange={(event) => setLocale(event.target.value as Locale)}>
              <option value="en">English</option><option value="ja">日本語</option><option value="zh-CN">简体中文</option>
            </select>
            <button className={controls} aria-pressed={narrow} onClick={() => setNarrow((value) => !value)}>Narrow view</button>
            <button className={controls} aria-pressed={dark} onClick={() => setDark((value) => !value)}>Dark mode</button>
          </div>
        </div>
        <LocaleProvider key={locale} initialLocale={locale}>
          <WorkspaceFetchProvider value={{ workspaceSlug: WORKSPACE }}>
            <CopilotKitProvider agents__unsafe_dev_only={agents} showDevConsole={false}>
              <AgentOsCopilotToolRenderers />
              <CopilotRunStateContext.Provider value={{ running: false, cancelGeneration: 0, latestToolCallId: latestActivityToolCallId(messages), dispatches: new Map() }}>
                <div className={`agent-os-composer-scope mx-auto flex h-[640px] flex-col overflow-hidden rounded-2xl border bg-background ${narrow ? "max-w-[360px]" : "w-full"}`}>
                  <div className="flex items-center justify-between border-b px-6 py-4 text-sm font-medium">
                    <span>{locale === "ja" ? "エージェントマネージャー" : locale === "zh-CN" ? "智能体经理" : "Agent Manager"}</span>
                    <span className="text-xs font-normal text-muted-foreground" role="status">Complete</span>
                  </div>
                  <ThreadScrollView>
                    <CopilotChatMessageView messages={messages} isRunning={false} assistantMessage={AgentOsCopilotAssistantMessage} userMessage={AgentOsCopilotUserMessage}>
                      {renderStableThreadMessages}
                    </CopilotChatMessageView>
                  </ThreadScrollView>
                  <div className="m-4 rounded-xl border px-4 py-3 text-sm text-muted-foreground">{locale === "ja" ? "メッセージを入力…" : locale === "zh-CN" ? "输入消息…" : "Message your agent…"}</div>
                </div>
              </CopilotRunStateContext.Provider>
            </CopilotKitProvider>
          </WorkspaceFetchProvider>
        </LocaleProvider>
        <p className="mt-4 text-xs text-muted-foreground">Sample data only. This preview uses the chat components without making an agent run.</p>
      </div>
    </main>
  );
}
