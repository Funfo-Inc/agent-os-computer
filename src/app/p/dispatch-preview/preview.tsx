"use client";

import { HttpAgent } from "@ag-ui/client";
import { CopilotKitProvider } from "@copilotkit/react-core/v2";
import * as React from "react";
import {
  CopilotAgentDispatchCard,
  DispatchSenderContext,
} from "@/components/chat/agent-dispatch-card";
import { CopilotRunStateContext } from "@/components/chat/run-state-context";
import { LiveReplyCard, ReplyCardActionsProvider } from "@/components/discussion/live-reply-card";
import type { ChatToolDispatch } from "@/components/shell/types";
import type { DispatchProgress } from "@/lib/chat/dispatch-progress";
import type { ReplyActivity, ReplyCard } from "@/lib/feed/turns/card";
import { cardFooter, compactSteps, stepLabel } from "@/lib/feed/turns/card-steps";
import { LocaleProvider, type Locale } from "@/lib/i18n";

const agents = { default: new HttpAgent({ url: "/unused-preview-agent" }) };
const prompt =
  "Please collaborate on a diagram: turn the timeline into a readable visual, keeping Japan and global incidents separate. Start with a composition proposal, then produce the final diagram after feedback. Distinguish attack dates, disclosures, and claims. Use two lanes with sparse labels and a dedicated legend. Show selected incidents, label date ranges clearly, and preserve uncertainty. Return the finished files and a short explanation.\n\n".repeat(
    4,
  );
const reply =
  "**Composition proposal — Selected incident chronology**\n\nI suggest two parallel lanes, one for Japan and one for global incidents. Each marker will identify whether the date describes an attack, disclosure, or claim.\n\n" +
  "- Use sparse labels and a dedicated date-type legend.\n- Keep the selected incidents in chronological order.\n- Show uncertain dates as ranges.\n- Keep the source notes alongside the timeline.\n".repeat(
    3,
  );
const progress: DispatchProgress = {
  started_at: 1_000,
  finished_at: 125_000,
  step_count: 9,
  steps: [
    "web_search",
    "web_search",
    "web_fetch",
    "mastra_workspace_read_file",
    "mastra_workspace_write_file",
    "mastra_workspace_edit_file",
    "mastra_workspace_edit_file",
    "browser_screenshot",
    "drive_upload",
  ].map((tool) => ({ tool, error: false })),
};
const shortLines = Array.from({ length: 12 }, (_, i) => `Line ${i + 1}`).join(
  "\n",
);

type GroupState = "working" | "done" | "stopped" | "failed";

/** Group replies as the agent computer writes them: English steps whatever the app's language. */
const groupReplies: { title: string; text: string; seconds: number; steps: Omit<ReplyActivity, "id" | "label" | "status">[] }[] = [
  {
    title: "Three steps, none with details",
    text: "Both posts have been deleted from the official X account. I verified that neither appears in recent posts.",
    seconds: 14,
    steps: [{ tool: "x_delete_post" }, { tool: "x_delete_post" }, { tool: "x_my_posts" }],
  },
  {
    title: "Two steps, one with details",
    text: "The beta announcement is live on the company site.",
    seconds: 9,
    steps: [
      {
        tool: "web_search",
        input: '{\n  "query": "Agent OS beta announcement"\n}',
        result: "5 results. Top: “Agent OS hosted beta starts today”, published this morning on the company site.",
      },
      { tool: "browser_navigate" },
    ],
  },
  {
    title: "One step",
    text: "The account has 2 posts this week.",
    seconds: 9,
    steps: [{ tool: "x_my_posts" }],
  },
  {
    title: "One step, with details",
    text: "The table has 42 rows.",
    seconds: 4,
    steps: [{ tool: "table_query", input: '{ "table": "Messages", "limit": 100 }', result: "42 rows" }],
  },
  {
    title: "Handed to another agent (its progress, while working)",
    text: "All 15 projects are in one Table now, with a dashboard that switches between them.",
    seconds: 1_480,
    steps: [{ tool: "skill" }, { tool: "agent_run", input: '{\n  "slug": "project-manager"\n}', detail: "Working with a table · 412 steps" }],
  },
];

function groupCard(reply: (typeof groupReplies)[number], state: GroupState, started: boolean): ReplyCard {
  const all: ReplyActivity[] = reply.steps.map((step, index) => ({
    ...step,
    id: `${reply.title}:${index}`,
    label: stepLabel(step.tool, "en") ?? step.tool,
    status: "done",
  }));
  const last = all.length - 1;
  const activity = !started
    ? []
    : state === "working"
      ? all.map((step, index) => (index === last ? { ...step, status: "working" as const, result: undefined } : step))
      : state === "failed"
        ? all.map((step, index) => (index === last ? { ...step, status: "failed" as const } : step))
        : all;
  return {
    state,
    mention: null,
    requestedBy: null,
    interrupted: false,
    requests: [],
    status:
      state === "working"
        ? "⏳ Working on it…"
        : cardFooter({ outcome: state, steps: activity.length, durationMs: reply.seconds * 1000 }, "en"),
    steps: compactSteps(activity.map((step) => ({ label: step.label, error: step.status === "failed" })), "en"),
    activity,
    buttons: [],
    error: state === "failed" ? "The connection was interrupted. Please try again." : null,
  };
}

export function DispatchPreview() {
  const [locale, setLocale] = React.useState<Locale>("en");
  const [mode, setMode] = React.useState("succeeded");
  const [textMode, setTextMode] = React.useState("long");
  const [dark, setDark] = React.useState(false);
  const [startedAt, setStartedAt] = React.useState<number | null>(null);
  const running = mode === "running" || mode === "queued";
  React.useEffect(() => {
    setStartedAt(Date.now() - 30_000);
  }, []);
  React.useEffect(() => {
    const original = window.fetch;
    window.fetch = (input, init) => {
      if (String(input) === "/api/chat/dispatch/preview-dispatch/cancel") {
        setMode("cancelled");
        return Promise.resolve(Response.json({ ok: true }));
      }
      return original(input, init);
    };
    return () => {
      window.fetch = original;
    };
  }, []);
  const live: ChatToolDispatch = {
    id: "preview-dispatch",
    agent: "dana",
    step: mode === "queued" ? null : "mastra_workspace_edit_file",
    stepIndex: mode === "queued" ? 0 : 9,
    stepArgs: { path: "users/private/internal-file.md" },
    phase: mode === "queued" ? "queued" : "running",
    queuePosition: mode === "queued" ? 2 : null,
    progress: {
      ...progress,
      started_at: startedAt ?? 0,
      finished_at: null,
      ...(mode === "queued" ? { steps: [], step_count: 0 } : {}),
    },
  };
  const groupState: GroupState =
    running ? "working" : mode === "cancelled" ? "stopped" : mode === "failed" ? "failed" : "done";
  const groupStatus = groupState === "working" ? "streaming" : groupState === "failed" ? "failed" : "complete";
  const result = JSON.stringify({
    agent: "dana",
    status: mode === "legacy" ? "succeeded" : mode,
    result_text:
      textMode === "short"
        ? "The diagram is ready."
        : textMode === "lines"
          ? shortLines.replaceAll("\n", "  \n")
          : reply,
    error:
      mode === "failed"
        ? "Could not finish the diagram. Please try again."
        : null,
    ...(mode === "legacy" ? {} : { progress }),
  });
  return (
    <LocaleProvider initialLocale={locale} key={locale}>
      <div className={dark ? "dark" : ""}>
        <main className="min-h-screen bg-background p-5 text-foreground sm:p-10">
          <div className="mx-auto max-w-3xl space-y-6">
            <h1 className="text-lg font-semibold">Agent hand-off preview</h1>
            <div className="flex flex-wrap gap-3 text-sm">
              <select
                aria-label="Language"
                value={locale}
                onChange={(event) => setLocale(event.target.value as Locale)}
                className="rounded border bg-background p-2"
              >
                <option value="en">English</option>
                <option value="ja">日本語</option>
                <option value="zh-CN">中文</option>
              </select>
              <select
                aria-label="State"
                value={mode}
                onChange={(event) => setMode(event.target.value)}
                className="rounded border bg-background p-2"
              >
                <option value="succeeded">Completed / saved history</option>
                <option value="running">Working</option>
                <option value="queued">Queued</option>
                <option value="cancelled">Stopped</option>
                <option value="failed">Failed</option>
                <option value="legacy">Older conversation</option>
              </select>
              <select
                aria-label="Message length"
                value={textMode}
                onChange={(event) => setTextMode(event.target.value)}
                className="rounded border bg-background p-2"
              >
                <option value="long">Long messages</option>
                <option value="short">Short messages</option>
                <option value="lines">Short text, 12 lines</option>
              </select>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={dark}
                  onChange={(event) => setDark(event.target.checked)}
                />
                Dark
              </label>
            </div>
            <p>
              I’ll ask Dana to turn the timeline into a diagram, keeping Japan
              and global incidents separate.
            </p>
            <CopilotKitProvider
              agents__unsafe_dev_only={agents}
              showDevConsole={false}
            >
              <DispatchSenderContext.Provider
                value={{ slug: "nina", name: "Nina" }}
              >
                <CopilotRunStateContext.Provider
                  value={{
                    cancelGeneration: 0,
                    running,
                    latestToolCallId: "preview",
                    dispatches:
                      running && startedAt
                        ? new Map([["preview", live]])
                        : new Map(),
                  }}
                >
                  <CopilotAgentDispatchCard
                    key={`${mode}:${textMode}`}
                    name="agent_run"
                    parameters={{
                      slug: "dana",
                      prompt:
                        textMode === "short"
                          ? "Please draw the timeline."
                          : textMode === "lines"
                            ? shortLines
                            : prompt,
                    }}
                    status={running ? "executing" : "complete"}
                    result={running ? undefined : result}
                    toolCallId="preview"
                  />
                </CopilotRunStateContext.Provider>
              </DispatchSenderContext.Provider>
            </CopilotKitProvider>
            <div className="max-w-md space-y-5 border-t pt-5">
              <h2 className="text-sm text-muted-foreground">
                Group and Project replies (follow the State above)
              </h2>
              <ReplyCardActionsProvider
                value={{
                  canStop: () => true,
                  canRetry: true,
                  stop: async () => setMode("cancelled"),
                  retry: async () => setMode("running"),
                }}
              >
                {groupReplies.map((reply) => (
                  <section key={reply.title} className="space-y-1.5">
                    <h3 className="text-[11px] text-muted-foreground">{reply.title}</h3>
                    <LiveReplyCard
                      card={groupCard(reply, groupState, mode !== "queued")}
                      status={groupStatus}
                      turnId="preview-turn"
                      directory={{ people: [], agents: [] }}
                      callerUserId={null}
                    >
                      {groupState === "working" ? null : <p className="text-sm leading-6">{reply.text}</p>}
                    </LiveReplyCard>
                  </section>
                ))}
                <section className="space-y-1.5">
                  <h3 className="text-[11px] text-muted-foreground">Interrupted on its last step</h3>
                  <LiveReplyCard
                    card={{ ...groupCard(groupReplies[0], "working", true), interrupted: true }}
                    status="complete"
                    turnId="preview-turn"
                    directory={{ people: [], agents: [] }}
                    callerUserId={null}
                  >
                    {null}
                  </LiveReplyCard>
                </section>
              </ReplyCardActionsProvider>
              <h3 className="text-[11px] text-muted-foreground">Older reply (step labels only)</h3>
              <LiveReplyCard
                card={{
                  state: "done",
                  mention: null,
                  requestedBy: null,
                  interrupted: false,
                  requests: [],
                  status: "✓ 9 steps · 2m 4s",
                  steps: ["🔎 Searching the web ×2", "✏️ Editing files ×3"],
                  buttons: [],
                  error: null,
                }}
                status="complete"
                turnId={null}
                directory={{ people: [], agents: [] }}
                callerUserId={null}
              >
                <p className="text-sm">The timeline is ready for review.</p>
              </LiveReplyCard>
            </div>
          </div>
        </main>
      </div>
    </LocaleProvider>
  );
}
