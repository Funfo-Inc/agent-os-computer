"use client";

import { useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import { DiscussionComposerPreview } from "./discussion-preview";
import {
  AgentOsComposerHost,
  useAgentOsComposer,
} from "@/components/chat/agent-os-composer";
import {
  ChatConversationsContext,
  type ChatConversationsContextValue,
} from "@/components/chat/context";
import { ComposerUploadContext } from "@/components/chat/use-composer-attachments";
import {
  AttachmentPreviewDialog,
  type AttachmentPreview,
} from "@/components/chat/attachment-preview-dialog";
import type { uploadAttachmentDirect } from "@/components/chat/attachment-upload";
import { GeneratedImageTile } from "@/components/chat/generated-image-tile";
import {
  ComposerQueueProvider,
  ComposerQueueRows,
} from "@/components/chat/composer-queue-row";
import { queuedAhead, withoutSteer, type QueuedComposerMessage } from "@/lib/chat/composer-queue";
import { composerDraftKey } from "@/lib/chat/composer-drafts";
import { WorkspaceFetchProvider } from "@/lib/api/workspace-fetch-context";
import { LocaleProvider, type Locale } from "@/lib/i18n";
import { agentsKeys } from "@/lib/query/keys";
import { ComposerSkillInstructionsContext } from "@/components/chat/composer-reference-label";
import { MeetingRecorderProvider } from "@/components/chat/meeting-recorder/meeting-recorder-provider";
import { MeetingRecordingPill } from "@/components/chat/meeting-recorder/meeting-recorder-ui";

const PREVIEW_WORKSPACE = "attachment-preview";

/**
 * Stand-ins for the "Coding agent" surface: the Mac app's window, which keeps
 * the folders a coding agent may work in and opens the Finder dialog
 * (docs/mac-coding-folder.md), and the agent's GitHub repositories. Nothing
 * here reaches a Mac or GitHub: "choosing" takes the next made-up folder.
 */
const PREVIEW_MAC_FOLDERS = [
  "/Users/sam/Dev/storefront",
  "/Users/sam/Dev/client work/Acme Website (2026)",
  "/Users/sam/Documents/GitHub/mobile-app",
];
const PREVIEW_REPOSITORIES = ["acme/storefront", "acme/mobile-app", "acme/docs", "sam/dotfiles"];

type PreviewWindow = Window & { webkit?: { messageHandlers?: Record<string, unknown> } };

function installPreviewCoding(mac: boolean): () => void {
  const root = document.documentElement;
  const view = window as PreviewWindow;
  const realFetch = window.fetch;
  window.fetch = (input, init) =>
    String(input instanceof Request ? input.url : input).includes("/github-repositories")
      ? Promise.resolve(Response.json({ repositories: PREVIEW_REPOSITORIES, next: null }))
      : realFetch(input, init);
  const before = view.webkit;
  if (mac) {
    const agents: Record<string, string[]> = {};
    let picked = 0;
    const tell = (chosen?: { agent: string; folder: string }) =>
      window.setTimeout(() => window.dispatchEvent(
        new CustomEvent("agent-os:mac-coding-folders", { detail: { agents: structuredClone(agents), ...(chosen && { chosen }) } }),
      ), 150);
    view.webkit = {
      messageHandlers: {
        agentOSWindow: {
          postMessage(message: { codingFolders?: { do: string; agent?: string; path?: string } }) {
            const asked = message.codingFolders;
            if (!asked) return;
            const agent = asked.agent ?? "";
            if (asked.do === "choose") {
              const folder = PREVIEW_MAC_FOLDERS[picked++ % PREVIEW_MAC_FOLDERS.length]!;
              agents[agent] = [folder, ...(agents[agent] ?? []).filter((path) => path !== folder)];
              tell({ agent, folder });
            } else {
              if (asked.do === "remove") agents[agent] = (agents[agent] ?? []).filter((path) => path !== asked.path);
              tell();
            }
          },
        },
      },
    };
    root.setAttribute("data-mac-coding-folders", "");
  }
  return () => {
    window.fetch = realFetch;
    view.webkit = before;
    root.removeAttribute("data-mac-coding-folders");
  };
}

/** What the skill library's index would say about the preview agent's skills. */
const PREVIEW_SKILL_INDEX = {
  meta: {
    "agent-profile": { description: "Write a clear agent profile: what it does, who it helps, and when to ask it." },
    docx: { description: "Write and edit Word documents: reports, letters, contracts." },
    "project-management": {
      description: "Plan a Project: break the goal into Project tasks, owners and dates.",
    },
    xlsx: { description: "Read, build and fix spreadsheets, with formulas and charts." },
    "sales-summary": { description: "Summarize the team's weekly sales and outstanding actions.", source: "chat", isDefault: false },
    "lark-calendar": { description: "Find events and manage your calendar.", source: "import", isDefault: false },
  },
};

async function previewSkillInstructions(id: string) {
  const meta = PREVIEW_SKILL_INDEX.meta[id as keyof typeof PREVIEW_SKILL_INDEX.meta];
  return `# ${id}\n\n${meta?.description ?? "Summarize progress, outstanding work, and the plan for next week."}\n\nThis is a sample instruction file for the composer preview. No agent is contacted.`;
}

const context: ChatConversationsContextValue = {
  conversations: [],
  setConversations: () => {},
  runtimeAgents: [
    {
      id: "project-manager",
      slug: "project-manager",
      name: "Project Manager",
      status: "active",
      tool_names: ["project_create", "project_task_create"],
      // `weekly-review` has no library entry: its row shows the id alone.
      skill_names: ["xlsx", "docx", "agent-profile", "project-management", "weekly-review", "sales-summary", "lark-calendar"],
    },
    {
      id: "researcher",
      slug: "researcher",
      name: "Researcher",
      description: "Find reliable sources, compare evidence, and summarize what matters.",
      status: "active",
    },
    { id: "analyst", slug: "analyst", name: "Analyst", description: "Explore data, build reports, and explain trends.", status: "active" },
    {
      // Holds `transcribe_meeting`, so its + menu offers "Record a meeting".
      id: "meeting-minutes",
      slug: "meeting-minutes",
      name: "Meeting Minutes Emma",
      status: "active",
      tool_names: ["transcribe_meeting", "transcribe_audio"],
      skill_names: ["meeting-minutes", "docx"],
    },
  ],
  runtimeReadySlugs: ["project-manager", "researcher", "analyst", "meeting-minutes"],
  runtimeAgentsLoading: false,
  streamingConversationIds: new Set(),
  registerStream: () => {},
  unregisterStream: () => {},
  cancelStream: () => false,
  sessionsOlderCursor: null,
  sessionsInitialLoading: false,
};

export function AttachmentComposerPreview() {
  const [surface, setSurface] = React.useState<"agent" | "coding" | "meeting" | "group" | "project">(
    "agent",
  );
  const [locale, setLocale] = React.useState<Locale>("en");
  const [narrow, setNarrow] = React.useState(false);
  const [generation, setGeneration] = React.useState(0);
  // Seeded, so the composer's read of the skill index never leaves the page.
  const queryClient = useQueryClient();
  React.useState(() => {
    queryClient.setQueryData(
      agentsKeys.workspaceSkills(PREVIEW_WORKSPACE),
      PREVIEW_SKILL_INDEX,
    );
    // `weekly-review` is missing above, which asks for the filled index.
    queryClient.setQueryData(
      agentsKeys.workspaceSkillsReconciled(PREVIEW_WORKSPACE),
      PREVIEW_SKILL_INDEX,
    );
  });
  return (
    <main className="min-h-screen bg-background px-4 py-10 text-foreground sm:px-8">
      <div className="mx-auto max-w-4xl">
        <p className="text-xs text-muted-foreground">
          Agent OS · Development preview
        </p>
        <h1 className="mt-2 text-xl font-medium">Composer preview</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Try files, paste, drag and drop, previews, undo, mentions, skills,
          commands, and the send queue. Uploads and sends stay in this preview.
        </p>
        <div className="my-5 flex flex-wrap gap-2 text-xs">
          <select
            aria-label="Composer surface"
            className="rounded-md border bg-background px-3 py-2"
            value={surface}
            onChange={(event) =>
              setSurface(event.target.value as typeof surface)
            }
          >
            <option value="agent">Agent chat</option>
            <option value="coding">Agent chat: Claude Code Cody (folder on this Mac, repository)</option>
            <option value="meeting">Agent chat: Meeting Minutes Emma (Record a meeting)</option>
            <option value="group">Group chat</option>
            <option value="project">Project discussion</option>
          </select>
          <select
            aria-label="Preview language"
            className="rounded-md border bg-background px-3 py-2"
            value={locale}
            onChange={(event) => setLocale(event.target.value as Locale)}
          >
            <option value="en">English</option>
            <option value="ja">日本語</option>
            <option value="zh-CN">简体中文</option>
          </select>
          <button
            className="rounded-md border px-3 py-2"
            onClick={() => setNarrow(!narrow)}
          >
            {narrow ? "Desktop view" : "Narrow view"}
          </button>
          <button
            className="rounded-md border px-3 py-2"
            onClick={() => setGeneration(generation + 1)}
          >
            Reset
          </button>
        </div>
        <div className={narrow ? "mx-auto max-w-[360px]" : ""}>
          <LocaleProvider key={locale} initialLocale={locale}>
            <ChatConversationsContext.Provider value={context}>
              <WorkspaceFetchProvider
                value={{ workspaceSlug: PREVIEW_WORKSPACE }}
              >
                <ComposerSkillInstructionsContext.Provider value={previewSkillInstructions}>
                  <MeetingRecorderProvider>
                    {surface === "meeting" ? <PreviewRecordingPill /> : null}
                    <PreviewSession key={generation} surface={surface} />
                  </MeetingRecorderProvider>
                </ComposerSkillInstructionsContext.Provider>
              </WorkspaceFetchProvider>
            </ChatConversationsContext.Provider>
          </LocaleProvider>
        </div>
      </div>
    </main>
  );
}

/** The app header's pill, shown here only; clicking it would navigate the app. */
function PreviewRecordingPill() {
  return (
    <div
      className="mb-4 flex min-h-8 items-center justify-end gap-2 text-xs text-muted-foreground"
      onClickCapture={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
    >
      <span>Header while recording:</span>
      <MeetingRecordingPill />
    </div>
  );
}

function PreviewSession({
  surface,
}: {
  surface: "agent" | "coding" | "meeting" | "group" | "project";
}) {
  const container = React.useRef<HTMLDivElement>(null);
  const [failUploads, setFailUploads] = React.useState(false);
  // The coding surface: in the Mac app or a browser, with GitHub or without.
  const [macApp, setMacApp] = React.useState(true);
  const [github, setGithub] = React.useState(true);
  const [codingReady, setCodingReady] = React.useState<string | null>(null);
  React.useEffect(() => {
    if (surface !== "coding") return;
    const remove = installPreviewCoding(macApp);
    setCodingReady(`${macApp}`);
    return () => {
      remove();
      setCodingReady(null);
    };
  }, [surface, macApp]);
  // Remounts the composer the way leaving the page and coming back does, so
  // its saved draft (text and uploaded files) can be watched coming back.
  const [visit, setVisit] = React.useState(0);
  const attempted = React.useRef(new WeakSet<File>());
  const urls = React.useRef(new Set<string>());
  React.useEffect(
    () => () => {
      for (const url of urls.current) URL.revokeObjectURL(url);
    },
    [],
  );
  const upload = React.useCallback<typeof uploadAttachmentDirect>(
    async (_fetch, file, options) => {
      for (let i = 1; i <= 8; i++) {
        options?.signal?.throwIfAborted();
        await new Promise((resolve) => setTimeout(resolve, 200));
        options?.signal?.throwIfAborted();
        options?.onProgress?.(i / 9);
      }
      if (
        failUploads ||
        (file.name === "retry-demo.csv" && !attempted.current.has(file))
      ) {
        attempted.current.add(file);
        throw new Error("Simulated connection failure. Retry this upload.");
      }
      const downloadUrl = URL.createObjectURL(file);
      urls.current.add(downloadUrl);
      return {
        driveObjectId: crypto.randomUUID(),
        filename: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        downloadUrl,
      };
    },
    [failUploads],
  );
  const paste = (text: string) => {
    const editor = container.current?.querySelector<HTMLElement>(
      '[role="textbox"]',
    );
    if (!editor) return;
    editor.focus();
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", text);
    editor.dispatchEvent(
      new ClipboardEvent("paste", {
        clipboardData,
        bubbles: true,
        cancelable: true,
      }),
    );
  };
  return (
    <ComposerUploadContext.Provider value={upload}>
      <div ref={container}>
        <div className="mb-4 flex flex-wrap items-center gap-2 text-xs">
          <button
            className="rounded-md border px-3 py-2"
            onClick={() => paste("Long pasted text. ".repeat(300))}
          >
            Paste long text
          </button>
          <button
            className="rounded-md border px-3 py-2"
            onClick={() =>
              paste(
                Array.from({ length: 100 }, (_, i) => `Log line ${i + 1}`).join("\n"),
              )
            }
          >
            Paste 100 lines
          </button>
          <label className="flex items-center gap-2 px-2">
            <input
              type="checkbox"
              checked={failUploads}
              onChange={(event) => setFailUploads(event.target.checked)}
            />
            Simulate upload failures
          </label>
          {surface === "agent" || surface === "meeting" || surface === "coding" ? (
            <button
              className="rounded-md border px-3 py-2"
              onClick={() => setVisit((n) => n + 1)}
            >
              Leave and come back
            </button>
          ) : null}
          {surface === "coding" ? (
            <>
              <label className="flex items-center gap-2 px-2">
                <input type="checkbox" checked={macApp} onChange={(event) => setMacApp(event.target.checked)} />
                In the Mac app
              </label>
              <label className="flex items-center gap-2 px-2">
                <input type="checkbox" checked={github} onChange={(event) => setGithub(event.target.checked)} />
                Agent has GitHub
              </label>
            </>
          ) : null}
        </div>
        {surface === "agent" ? (
          <PreviewComposer key={visit} />
        ) : surface === "coding" ? (
          // Drawn once the stand-in window is there: the composer asks for it as it mounts.
          codingReady === `${macApp}` ? (
            <PreviewComposer
              key={`${visit}:${macApp}:${github}`}
              agent={{ slug: "claude-code-cody", name: "Claude Code Cody" }}
              coding={{ github }}
            />
          ) : null
        ) : surface === "meeting" ? (
          <PreviewComposer key={visit} agent={{ slug: "meeting-minutes", name: "Meeting Minutes Emma" }} />
        ) : (
          <DiscussionComposerPreview
            key={surface}
            surface={surface}
            upload={(file, options) => upload(fetch, file, options)}
          />
        )}
      </div>
    </ComposerUploadContext.Provider>
  );
}

/**
 * A stand-in for a generated picture, drawn here so the preview needs no
 * image file and no storage: three fruit on a table, enough to circle one.
 */
function useSamplePicture(): { url: string; file: File } | null {
  const [sample, setSample] = React.useState<{ url: string; file: File } | null>(null);
  React.useEffect(() => {
    let url: string | null = null;
    let cancelled = false;
    const canvas = document.createElement("canvas");
    canvas.width = 1200;
    canvas.height = 800;
    const context = canvas.getContext("2d");
    if (!context) return;
    const wall = context.createLinearGradient(0, 0, 0, 520);
    wall.addColorStop(0, "#e9eef5");
    wall.addColorStop(1, "#cfd8e6");
    context.fillStyle = wall;
    context.fillRect(0, 0, 1200, 520);
    context.fillStyle = "#b98a5e";
    context.fillRect(0, 520, 1200, 280);
    context.fillStyle = "#a47850";
    context.fillRect(0, 520, 1200, 14);
    const fruit = (x: number, y: number, radius: number, light: string, dark: string) => {
      context.fillStyle = "rgba(0, 0, 0, 0.18)";
      context.beginPath();
      context.ellipse(x + 12, y + radius - 6, radius * 0.95, radius * 0.22, 0, 0, Math.PI * 2);
      context.fill();
      const body = context.createRadialGradient(x - radius / 3, y - radius / 3, radius / 8, x, y, radius);
      body.addColorStop(0, light);
      body.addColorStop(1, dark);
      context.fillStyle = body;
      context.beginPath();
      context.arc(x, y, radius, 0, Math.PI * 2);
      context.fill();
      context.strokeStyle = "#5b4630";
      context.lineWidth = 7;
      context.lineCap = "round";
      context.beginPath();
      context.moveTo(x, y - radius + 6);
      context.quadraticCurveTo(x + 10, y - radius - 22, x + 26, y - radius - 34);
      context.stroke();
    };
    fruit(330, 470, 120, "#ff8f84", "#c8281e");
    fruit(620, 500, 95, "#ffc56b", "#e07b12");
    fruit(880, 480, 110, "#cdea7c", "#6f9d1f");
    canvas.toBlob((blob) => {
      if (!blob || cancelled) return;
      url = URL.createObjectURL(blob);
      setSample({ url, file: new File([blob], "fruit-table.png", { type: "image/png" }) });
    }, "image/png");
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, []);
  return sample;
}

function PreviewComposer({
  agent = { slug: "project-manager", name: "Project Manager" },
  coding,
}: {
  agent?: { slug: string; name: string };
  /** A coding agent: the composer offers what it works on. */
  coding?: { github: boolean };
} = {}) {
  const sample = useSamplePicture();
  const [running, setRunning] = React.useState(false);
  // An agent computer from before steering: Steer stops the reply and sends.
  const [olderComputer, setOlderComputer] = React.useState(false);
  const [preview, setPreview] = React.useState<AttachmentPreview | null>(null);
  const [sent, setSent] = React.useState<
    { text: string; filenames: string[] }[]
  >([]);
  const [queue, setQueue] = React.useState<QueuedComposerMessage[]>([]);
  const composer = useAgentOsComposer({
    agentSlug: agent.slug,
    ...(coding && { repositoryAgentSlug: agent.slug, repositoryGithub: coding.github, repositoryUserId: "preview-user" }),
    placeholder: `Message ${agent.name}…`,
    draftStorageKey: composerDraftKey(PREVIEW_WORKSPACE, "agent", agent.slug),
    isRunning: running,
    canScheduleTasks: true,
    onStop: () => setRunning(false),
    onPreviewAttachment: (file) =>
      setPreview({ ...file, previewUrl: file.downloadUrl }),
    onSubmit: (typed) => {
      const files = composer.consumeReadyAttachments();
      if (files === null) return;
      const message = {
        text: composer.composeMessage(typed, files),
        filenames: files.map((file) => file.filename),
      };
      setSent((all) => [...all, message]);
      composer.setDraft("");
      composer.clearAttachedCommand();
    },
    onQueue: (typed) => {
      const attachments = composer.consumeReadyAttachments();
      if (attachments === null) return;
      const entry = {
        id: crypto.randomUUID(),
        typed,
        content: composer.composeMessage(typed, attachments),
        attachments,
        commandId: composer.attachedCommandId,
        queuedAt: 0,
      };
      setQueue((all) => [...all, entry]);
      composer.setDraft("");
      composer.clearAttachedCommand();
    },
    // The steer keys (the send shortcut plus one more key): the message joins
    // the reply in progress without queuing first. Here it waits as "Steering"
    // until "Agent reads steered messages" (or the reply finishing) takes it.
    canSteer: running && !olderComputer,
    onSteer: (typed) => {
      const attachments = composer.consumeReadyAttachments();
      if (attachments === null) return;
      const entry = {
        id: crypto.randomUUID(),
        typed,
        content: composer.composeMessage(typed, attachments),
        attachments,
        commandId: composer.attachedCommandId,
        queuedAt: 0,
        steer: { runId: "preview-run", signalId: crypto.randomUUID() },
      };
      setQueue((all) => [...all, entry]);
      composer.setDraft("");
      composer.clearAttachedCommand();
    },
  });
  /** The agent's next step: every steered message is read, in order. */
  const readSteered = () => {
    setSent((all) => [
      ...all,
      ...queue
        .filter((item) => item.steer)
        .map((item) => ({ text: `(read mid-reply) ${item.content}`, filenames: [] })),
    ]);
    setQueue((all) => all.filter((item) => !item.steer));
  };
  const buttonClass = "rounded-md border px-3 py-2 text-xs hover:bg-muted";
  return (
    <>
      <div className="mb-4 flex flex-wrap gap-2">
        <button
          className={buttonClass}
          onClick={() =>
            composer.attachmentsApi.addFiles([
              new File(["month,revenue\nOctober,120\n"], "sales.csv", {
                type: "text/csv",
              }),
              new File(["month,revenue\nSeptember,100\n"], "sales.csv", {
                type: "text/csv",
              }),
              new File(
                [
                  '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="160"><rect width="240" height="160" rx="12" fill="#e4e8ef"/><rect x="16" y="16" width="48" height="128" rx="4" fill="#b4bdca"/><rect x="80" y="16" width="144" height="24" rx="4" fill="#fff"/><rect x="80" y="56" width="144" height="88" rx="4" fill="#6c83ad"/></svg>',
                ],
                "dashboard.svg",
                { type: "image/svg+xml" },
              ),
            ])
          }
        >
          Add sample files
        </button>
        <button
          className={buttonClass}
          onClick={() =>
            composer.attachmentsApi.addFiles([
              new File(["item,total\nDemo,42"], "retry-demo.csv", {
                type: "text/csv",
              }),
            ])
          }
        >
          Try failed upload
        </button>
        <button
          className={buttonClass}
          disabled={!sample}
          onClick={() => sample && composer.attachmentsApi.addFiles([sample.file])}
        >
          Add sample picture
        </button>
        <button
          className={buttonClass}
          onClick={() => {
            // A reply that ends gives unread steers back: they queue.
            if (running) setQueue((all) => all.map(withoutSteer));
            setRunning(!running);
          }}
        >
          {running ? "Finish reply" : "Simulate replying"}
        </button>
        <button
          className={buttonClass}
          disabled={!queue.some((item) => item.steer)}
          onClick={readSteered}
        >
          Agent reads steered messages
        </button>
        <button
          className={buttonClass}
          aria-pressed={olderComputer}
          onClick={() => setOlderComputer(!olderComputer)}
        >
          {olderComputer ? "Older agent computer: on" : "Older agent computer: off"}
        </button>
        <button className={buttonClass} onClick={() => {
          composer.host.slashCommands.find((command) => command.id === "self-introduction")?.run?.();
          composer.setDraft("$agent-profile @Researcher $xlsx ");
        }}>
          Try /, @ and $
        </button>
      </div>
      <section className="rounded-xl border pt-6" aria-label="Composer preview">
        <p className="px-6 pb-6 text-sm text-muted-foreground">
          {running ? "Agent is replying…" : "Ready for your next message."}
        </p>
        <ComposerQueueProvider
          value={{
            entries: queue,
            ahead: queuedAhead({ isRunning: running, canStop: true, canSteer: !olderComputer }),
            onEdit: (id) => {
              const entry = queue.find((item) => item.id === id);
              if (!entry) return;
              if (!composer.attachmentsApi.canStage(entry.attachments)) return;
              composer.setDraft(entry.typed);
              if (entry.commandId) composer.attachCommand(entry.commandId);
              entry.attachments.forEach(composer.stageAttachment);
              setQueue((all) => all.filter((item) => item.id !== id));
            },
            onRemove: (id) =>
              setQueue((all) => all.filter((item) => item.id !== id)),
            onSendNow: (id) => {
              const entry = queue.find((item) => item.id === id);
              if (!entry) return;
              // Words only can join the reply in progress; files, or an
              // older agent computer, stop it and send.
              if (running && !olderComputer && entry.attachments.length === 0) {
                setQueue((all) =>
                  all.map((item) =>
                    item.id === id
                      ? { ...item, steer: { runId: "preview-run", signalId: crypto.randomUUID() } }
                      : item,
                  ),
                );
                return;
              }
              setSent((all) => [
                ...all,
                {
                  text: entry.content,
                  filenames: entry.attachments.map((file) => file.filename),
                },
              ]);
              setQueue((all) => all.filter((item) => item.id !== id));
              setRunning(false);
            },
          }}
        >
          <ComposerQueueRows />
          <AgentOsComposerHost composer={composer} standalone>
            {sample ? (
              <div className="max-w-md px-6 pb-4">
                <p className="pb-2 text-xs text-muted-foreground">
                  A picture the agent made. Choose Mark up to draw on it.
                </p>
                <GeneratedImageTile
                  src={sample.url}
                  workspacePath="users/preview/workspace/thread/images/fruit-table.png"
                />
              </div>
            ) : null}
          </AgentOsComposerHost>
        </ComposerQueueProvider>
      </section>
      {sent.length ? (
        <div className="mt-5 space-y-3" aria-label="Sent preview messages">
          {sent.map((message, i) => (
            <div key={i} className="rounded-lg border p-4 text-sm">
              <p className="pb-1 text-xs text-muted-foreground">
                What the agent receives
              </p>
              <p className="whitespace-pre-wrap">
                {message.text || "Files only"}
              </p>
              <p className="mt-2 text-xs text-muted-foreground">
                Files: {message.filenames.join(", ") || "none"}
              </p>
            </div>
          ))}
        </div>
      ) : null}
      <AttachmentPreviewDialog
        preview={preview}
        onOpenChange={(open) => {
          if (!open) setPreview(null);
        }}
        onMarkUp={(file) => {
          setPreview(null);
          composer.imageMarkup.api.open({ kind: "attachment", ...file });
        }}
      />
    </>
  );
}
