"use client";

import { useQueryClient } from "@tanstack/react-query";
import * as React from "react";

import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { chatKeys } from "@/lib/query/keys";
import { type Locale } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { AgentAvatar } from "@/components/agent-art/agent-avatar";

import { EmbedAgentChat } from "./embed-agent-chat";
import { EmbedChatProvider } from "./embed-chat-provider";
import { EmbedSessionFrame } from "./embed-session-frame";

/**
 * Client shell for the direct-agent embed (/embed/team/{handle}/agent/{slug}):
 * a host links a visitor straight to ONE public agent's chat.
 *
 * First visit shows an intro dialog — what the agent does (its description) and
 * an agree button. Agreeing records consent (`user_metadata.embed_consented_at`)
 * and clones the public agent into the member's private copy (POST
 * /api/embed/team/agents), then drops into the regular per-agent chat. A
 * returning member who has consented and already holds a clone goes straight to
 * the chat. Copy is inlined per locale — this layer renders before
 * LocaleProvider context, so it has no access to the app i18n dictionary.
 */

export type AgentEmbedAgent = {
  slug: string;
  name: string;
  description: string | null;
};

type IntroStrings = {
  intro: string;
  aboutLabel: string;
  note: string;
  agree: string;
  agreeing: string;
  error: string;
};

const INTRO_COPY: Record<Locale, IntroStrings> = {
  en: {
    intro:
      "You're about to start chatting with this agent computer's AI agent. Your account has already been set up for you — there's nothing to sign up for.",
    aboutLabel: "What this agent does",
    note: "By continuing, you agree to start using this agent in this agent computer.",
    agree: "Agree & start chatting",
    agreeing: "Starting…",
    error: "Could not prepare the agent. Please try again.",
  },
  ja: {
    intro:
      "このエージェントコンピューターのAIエージェントとのチャットを開始します。アカウントはすでに自動で作成されているため、登録は必要ありません。",
    aboutLabel: "このエージェントができること",
    note: "続行すると、このエージェントコンピューターでこのエージェントの利用を開始することに同意したものとみなされます。",
    agree: "同意してチャットを始める",
    agreeing: "開始しています…",
    error: "エージェントの準備に失敗しました。もう一度お試しください。",
  },
  "zh-CN": {
    intro:
      "您即将开始与此智能体电脑的 AI 智能体对话。账户已为您自动创建，无需注册。",
    aboutLabel: "这个智能体能做什么",
    note: "继续即表示您同意在此智能体电脑开始使用该智能体。",
    agree: "同意并开始对话",
    agreeing: "正在开始…",
    error: "智能体准备失败，请重试。",
  },
};

export function AgentEmbedShell({
  workspaceSlug,
  locale,
  accessToken,
  refreshToken,
  memberUserId,
  memberEmail,
  consented,
  agent,
  memberAgentSlug,
}: {
  workspaceSlug: string;
  locale: Locale;
  accessToken: string;
  refreshToken: string;
  memberUserId: string;
  memberEmail: string;
  consented: boolean;
  agent: AgentEmbedAgent;
  memberAgentSlug: string | null;
}) {
  return (
    <EmbedSessionFrame
      workspaceSlug={workspaceSlug}
      locale={locale}
      accessToken={accessToken}
      refreshToken={refreshToken}
      memberUserId={memberUserId}
      memberEmail={memberEmail}
    >
      <EmbedChatProvider>
        <AgentEmbedBody
          locale={locale}
          consented={consented}
          agent={agent}
          memberAgentSlug={memberAgentSlug}
        />
      </EmbedChatProvider>
    </EmbedSessionFrame>
  );
}

function AgentEmbedBody({
  locale,
  consented,
  agent,
  memberAgentSlug,
}: {
  locale: Locale;
  consented: boolean;
  agent: AgentEmbedAgent;
  memberAgentSlug: string | null;
}) {
  const apiFetch = useWorkspaceApi();
  const workspaceSlug = useWorkspaceSlug();
  const queryClient = useQueryClient();
  const s = INTRO_COPY[locale] ?? INTRO_COPY.en;

  const [mySlug, setMySlug] = React.useState<string | null>(memberAgentSlug);
  // Straight to chat only when BOTH are already true — a consented member
  // opening a new agent link still sees that agent's intro once.
  const [agreed, setAgreed] = React.useState(consented && memberAgentSlug !== null);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const onAgree = React.useCallback(async () => {
    setSubmitting(true);
    setError(null);
    try {
      // Consent is best-effort (the dialog just reappears next session on a
      // network blip) — but the clone must succeed, or there is no agent to chat
      // with.
      if (!consented) {
        await apiFetch("/api/embed/consent", { method: "POST" }).catch(() => undefined);
      }
      let slug = mySlug;
      if (!slug) {
        const res = await apiFetch("/api/embed/team/agents", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ slug: agent.slug }),
        });
        if (!res.ok) throw new Error(`add agent failed: ${res.status}`);
        const json = (await res.json()) as { slug?: string };
        if (!json.slug) throw new Error("add agent returned no slug");
        slug = json.slug;
        // The chat provider fetched /api/agents before the clone existed.
        await queryClient.invalidateQueries({
          queryKey: chatKeys.runtimeAgents(workspaceSlug),
        });
      }
      setMySlug(slug);
      setAgreed(true);
    } catch {
      setError(s.error);
    } finally {
      setSubmitting(false);
    }
  }, [agent.slug, apiFetch, consented, mySlug, queryClient, s.error, workspaceSlug]);

  if (agreed && mySlug) {
    return (
      <div className="h-svh min-h-0">
        <EmbedAgentChat slug={mySlug} />
      </div>
    );
  }

  return (
    <div className="grid min-h-svh place-items-center bg-muted/30 p-4">
      <div className="w-full max-w-md rounded-xl border bg-card p-6 text-card-foreground shadow-sm">
        <div className="flex items-center gap-3">
          <div className="size-10 shrink-0 overflow-hidden rounded-md border bg-muted">
            <AgentAvatar slug={agent.slug} name={agent.name} />
          </div>
          <h1 className="min-w-0 truncate text-lg font-semibold">{agent.name}</h1>
        </div>
        <p className="mt-4 text-sm leading-relaxed text-muted-foreground">{s.intro}</p>
        {agent.description && agent.description.trim() ? (
          <div className="mt-3 rounded-lg border bg-muted/30 p-3">
            <div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              {s.aboutLabel}
            </div>
            <p className="mt-1 whitespace-pre-line text-sm leading-relaxed">
              {agent.description}
            </p>
          </div>
        ) : null}
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{s.note}</p>
        {error ? (
          <p className="mt-3 text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        <div className="mt-6 flex justify-end">
          <Button onClick={onAgree} disabled={submitting}>
            {submitting ? s.agreeing : s.agree}
          </Button>
        </div>
      </div>
    </div>
  );
}
