"use client";

import * as React from "react";
import { HttpAgent } from "@ag-ui/client";
import { CopilotChatView, CopilotKitProvider, type Message } from "@copilotkit/react-core/v2";
import { AgentOsCopilotAssistantMessage } from "@/components/chat/agent-os-copilot-assistant-message";
import { AGENT_OS_QUEUED_RUN_MARKER, AGENT_OS_QUEUED_THREAD_RUN_MARKER } from "@/components/chat/message-transforms";
import { AgentOsCopilotUserMessage } from "@/components/chat/agent-os-copilot-user-message";
import { AgentOsCopilotToolRenderers } from "@/components/chat/tool-cards";
import { renderStableThreadMessages, ThreadScrollView } from "@/components/chat/thread-scroll-view";

const agents = { default: new HttpAgent({ url: "/unused-preview-agent" }) };
const paragraph = "The answer stays readable while the agent is working. When the last word arrives, the same text should remain in the same place as the reply finishes.";
const answer = Array.from({ length: 8 }, (_, i) => `### Section ${i + 1}\n\n${paragraph}\n\n- First observation\n- Second observation`).join("\n\n");

export function ChatStreamPreview({ queue }: { queue?: "capacity" | "thread" }) {
  const [mounted, setMounted] = React.useState(false);
  const [running, setRunning] = React.useState(true);
  const [activity, setActivity] = React.useState(false);
  const [short, setShort] = React.useState(false);
  const [saved, setSaved] = React.useState(false);
  const [length, setLength] = React.useState(answer.length);
  const timer = React.useRef<ReturnType<typeof setInterval> | null>(null);
  React.useEffect(() => { setMounted(true); return () => { if (timer.current) clearInterval(timer.current); }; }, []);
  const text = short ? paragraph : answer;
  const messages: Message[] = queue ? [
    { id: "current-user", role: "user", content: "Can you create a storyboard?" },
    { id: "live-answer", role: "assistant", content: queue === "thread" ? AGENT_OS_QUEUED_THREAD_RUN_MARKER : AGENT_OS_QUEUED_RUN_MARKER },
  ] : [
    ...Array.from({ length: 3 }, (_, i): Message[] => [
      { id: `old-user-${i}`, role: "user", content: `Earlier question ${i + 1}` },
      { id: `old-answer-${i}`, role: "assistant", content: paragraph },
    ]).flat(),
    { id: "current-user", role: "user", content: "Explain the observations." },
    ...(activity ? [
      { id: "progress", role: "assistant" as const, content: "I’ll inspect the observations first." },
      { id: "tool", role: "assistant" as const, toolCalls: [{ id: "read", type: "function" as const, function: { name: "read_file", arguments: '{"path":"notes.txt"}' } }] },
      { id: "result", role: "tool" as const, toolCallId: "read", content: "Observations read." },
    ] : []),
    { id: saved ? "saved-answer" : "live-answer", role: "assistant", content: text.slice(0, length) },
  ];
  const reset = () => { if (timer.current) clearInterval(timer.current); setLength(answer.length); setRunning(true); setSaved(false); };
  const replay = () => {
    reset(); setLength(0);
    let n = 0;
    timer.current = setInterval(() => {
      n += 48; setLength(n);
      if (n >= text.length) { clearInterval(timer.current!); timer.current = null; setRunning(false); }
    }, 40);
  };
  return <main className="mx-auto flex h-svh max-w-4xl flex-col gap-3 p-4">
    {!queue && <header className="flex flex-wrap items-center gap-3 text-sm">
      <strong>Stream completion</strong>
      <button onClick={reset}>Reset</button>
      <button onClick={() => setRunning(false)}>Finish</button>
      <button onClick={replay}>Replay</button>
      <button onClick={() => setSaved(true)}>Load saved rows</button>
      <label><input type="checkbox" checked={activity} onChange={(e) => { reset(); setActivity(e.target.checked); }} /> Activity</label>
      <label><input type="checkbox" checked={short} onChange={(e) => { reset(); setShort(e.target.checked); }} /> Short reply</label>
      <output className="w-20">{running ? "Streaming" : "Complete"}</output>
    </header>}
    <div className="min-h-0 flex-1 overflow-hidden rounded-lg border">
      {mounted && <CopilotKitProvider agents__unsafe_dev_only={agents} showDevConsole={false}>
        <AgentOsCopilotToolRenderers />
        <CopilotChatView
          className="agent-os-copilot-chat h-full"
          messages={messages} isRunning={running} hasExplicitThreadId welcomeScreen={false}
          messageView={{ children: renderStableThreadMessages, assistantMessage: AgentOsCopilotAssistantMessage, userMessage: AgentOsCopilotUserMessage }}
          scrollView={ThreadScrollView}
        />
      </CopilotKitProvider>}
    </div>
    <p className="text-xs text-muted-foreground">Local sample messages using the chat renderer. No agent calls.</p>
  </main>;
}
