"use client";

/**
 * Dev-only design preview of the audio card: two recordings attached to a
 * message (the meeting recorder's pair) and an audio file an agent names in
 * its reply. The sound is a tone made in the browser, and the reply's file
 * call is answered here, so nothing reaches an agent computer. Every other
 * request that would change something is refused.
 */
import { HttpAgent } from "@ag-ui/client";
import { CopilotChatMessageView, CopilotKitProvider, type Message } from "@copilotkit/react-core/v2";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Moon, Sun } from "lucide-react";
import * as React from "react";

import { AgentOsCopilotAssistantMessage } from "@/components/chat/agent-os-copilot-assistant-message";
import { AgentOsCopilotUserMessage } from "@/components/chat/agent-os-copilot-user-message";
import { renderStableThreadMessages } from "@/components/chat/thread-scroll-view";
import { AgentOsCopilotToolRenderers } from "@/components/chat/tool-cards";
import { WorkspaceFileRefProvider } from "@/components/chat/workspace-file-ref-context";
import { LocaleProvider, type Locale } from "@/lib/i18n";

const agents = { default: new HttpAgent({ url: "/unused-preview-agent" }) };
const NARRATION_PATH = "users/preview/workspace/preview-thread/outputs/narration-ja.wav";

/** A mono 16-bit WAV of a soft two-note tone, `seconds` long. */
function toneWav(seconds: number, hz: number): Blob {
  const rate = 8000;
  const n = Math.round(seconds * rate);
  const buffer = new ArrayBuffer(44 + n * 2);
  const view = new DataView(buffer);
  const text = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i += 1) view.setUint8(offset + i, value.charCodeAt(i));
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + n * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i += 1) {
    const t = i / rate;
    const note = Math.floor(t) % 2 === 0 ? hz : hz * 1.25;
    const envelope = Math.min(1, (t % 1) * 20) * Math.max(0, 1 - (t % 1));
    view.setInt16(44 + i * 2, Math.round(Math.sin(2 * Math.PI * note * t) * envelope * 0.25 * 32767), true);
  }
  return new Blob([buffer], { type: "audio/wav" });
}

function useToneUrls() {
  const [urls, setUrls] = React.useState<{ you: string; meeting: string; narration: string } | null>(null);
  React.useEffect(() => {
    const next = {
      you: URL.createObjectURL(toneWav(83, 330)),
      meeting: URL.createObjectURL(toneWav(83, 262)),
      narration: URL.createObjectURL(toneWav(42, 392)),
    };
    setUrls(next);
    return () => Object.values(next).forEach((url) => URL.revokeObjectURL(url));
  }, []);
  return urls;
}

/** Answer the reply card's file call here; refuse anything that would write. */
function useFetchFixture(narrationUrl: string | null) {
  React.useEffect(() => {
    if (!narrationUrl) return;
    const realFetch = window.fetch;
    window.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
      if (method !== "GET" && method !== "HEAD") {
        return new Response(JSON.stringify({ error: "preview: writes are blocked" }), { status: 409 });
      }
      if (url.includes("/api/workspace/file")) {
        await new Promise((resolve) => setTimeout(resolve, 700));
        return new Response(
          JSON.stringify({ relay: { kind: "file", key: "preview", url: narrationUrl, contentType: "audio/wav" } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return realFetch(input, init);
    };
    return () => {
      window.fetch = realFetch;
    };
  }, [narrationUrl]);
}

const COPY: Record<Locale, { ask: string; reply: string; label: string }> = {
  en: {
    ask: "Here are both tracks from today's meeting. Please write the minutes.",
    reply: `I voiced the opening script with Miki's voice. Listen here:\n\n\`${NARRATION_PATH}\`\n\nIt runs 42 seconds, one line per scene.`,
    label: "Audio card · design preview · tones made in the browser",
  },
  ja: {
    ask: "今日の会議の録音です（2トラック）。議事録をお願いします。",
    reply: `冒頭のナレーションを Miki の声で読み上げました。こちらで聞けます：\n\n\`${NARRATION_PATH}\`\n\n長さは 42 秒、シーンごとに 1 行です。`,
    label: "音声カード · デザインプレビュー · ブラウザで作ったテスト音",
  },
  "zh-CN": {
    ask: "这是今天会议的两条录音，请整理会议纪要。",
    reply: `我用 Miki 的声音录好了开场旁白，可以在这里收听：\n\n\`${NARRATION_PATH}\`\n\n时长 42 秒，每个场景一句。`,
    label: "音频卡片 · 设计预览 · 浏览器生成的测试音",
  },
};

export function AudioCardPreview() {
  const urls = useToneUrls();
  useFetchFixture(urls?.narration ?? null);
  const [locale, setLocale] = React.useState<Locale>("ja");
  const [dark, setDark] = React.useState(false);
  const [narrow, setNarrow] = React.useState(false);
  const [client] = React.useState(() => new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } }));
  React.useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  const copy = COPY[locale];
  const messages = React.useMemo<Message[]>(() => {
    if (!urls) return [];
    return [
      {
        id: "ask",
        role: "user",
        content: [
          { type: "text", text: copy.ask },
          { type: "audio", source: { type: "url", value: urls.you, mimeType: "audio/wav" }, metadata: { filename: "meeting-20261202-1804-you.m4a" } },
          { type: "audio", source: { type: "url", value: urls.meeting, mimeType: "audio/wav" }, metadata: { filename: "meeting-20261202-1804-meeting.m4a" } },
        ],
      } as Message,
      { id: "reply", role: "assistant", content: copy.reply },
    ];
  }, [urls, copy]);

  const button = "rounded-md border px-2.5 py-1 text-xs hover:bg-muted";
  return (
    <LocaleProvider key={locale} initialLocale={locale}>
      <QueryClientProvider client={client}>
        <main className="min-h-svh bg-background px-4 py-6 text-foreground">
          <div className="mx-auto mb-6 flex max-w-3xl flex-wrap items-center gap-2 border-b pb-4">
            <p className="min-w-0 flex-1 text-xs text-muted-foreground">{copy.label}</p>
            {(["en", "ja", "zh-CN"] as const).map((value) => (
              <button key={value} type="button" className={button} aria-pressed={locale === value} onClick={() => setLocale(value)}>
                {value}
              </button>
            ))}
            <button type="button" className={button} onClick={() => setNarrow((v) => !v)}>
              {narrow ? "Wide" : "Phone width"}
            </button>
            <button type="button" className={button} aria-label="Toggle theme" onClick={() => setDark((v) => !v)}>
              {dark ? <Sun className="size-3.5" /> : <Moon className="size-3.5" />}
            </button>
          </div>
          <div className={`mx-auto ${narrow ? "max-w-[390px]" : "max-w-3xl"}`}>
            {urls ? (
              <CopilotKitProvider agents__unsafe_dev_only={agents} showDevConsole={false}>
                <AgentOsCopilotToolRenderers />
                <WorkspaceFileRefProvider agentSlug="preview-agent" threadId="preview-thread">
                  <CopilotChatMessageView
                    messages={messages}
                    isRunning={false}
                    assistantMessage={AgentOsCopilotAssistantMessage}
                    userMessage={AgentOsCopilotUserMessage}
                  >
                    {renderStableThreadMessages}
                  </CopilotChatMessageView>
                </WorkspaceFileRefProvider>
              </CopilotKitProvider>
            ) : null}
          </div>
        </main>
      </QueryClientProvider>
    </LocaleProvider>
  );
}
