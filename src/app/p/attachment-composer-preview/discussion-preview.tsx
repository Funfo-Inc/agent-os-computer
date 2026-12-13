"use client";

import * as React from "react";
import { DiscussionComposer } from "@/components/discussion/composer";
import dockStyles from "@/components/discussion/dock-conversation.module.css";
import type { MentionDirectory } from "@/components/shell/types";
import { fileTokensToPlainText } from "@/lib/discussion/file-tokens";
import { mentionsToPlainText } from "@/lib/projects/mentions";
import type { SelectionQuote } from "@/lib/discussion/selection-quotes";

const directory: MentionDirectory = {
  people: [
    {
      userId: "12345678-1234-4234-8234-123456789abc",
      name: "Alex",
      email: "alex@example.test",
      avatarUrl: null,
      role: "member",
    },
  ],
  agents: [
    {
      agentId: "project-manager",
      slug: "project-manager",
      name: "Project Manager",
      description: null,
      role: "member",
    },
    {
      agentId: "analyst",
      slug: "analyst",
      name: "Analyst",
      description: null,
      role: "member",
    },
  ],
  canBroadcast: true,
};

export function DiscussionComposerPreview({
  surface,
  upload,
}: {
  surface: "group" | "project";
  upload: NonNullable<
    React.ComponentProps<typeof DiscussionComposer>["uploadAttachment"]
  >;
}) {
  const container = React.useRef<HTMLDivElement>(null);
  const [generation, setGeneration] = React.useState(0);
  const [prompt, setPrompt] = React.useState(false);
  const [quote, setQuote] = React.useState<SelectionQuote | null>(null);
  const [failSend, setFailSend] = React.useState(false);
  const [sent, setSent] = React.useState<{ body: string; clientId?: string }[]>(
    [],
  );
  const key = `agent-os:attachment-preview:${surface}`;
  const addSamples = () => {
    const input =
      container.current?.querySelector<HTMLInputElement>('input[type="file"]');
    if (!input) return;
    const files = new DataTransfer();
    files.items.add(
      new File(["month,revenue\nOctober,120\n"], "sales.csv", {
        type: "text/csv",
      }),
    );
    files.items.add(
      new File(
        [
          '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#7186b0"/></svg>',
        ],
        "chart.svg",
        { type: "image/svg+xml" },
      ),
    );
    input.files = files.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  };
  const buttonClass = "rounded-md border px-3 py-2 text-xs hover:bg-muted";
  return (
    <div
      ref={container}
      data-attachment-drop-zone
      className={surface === "project" ? dockStyles.panel : undefined}
    >
      <div className="mb-4 flex flex-wrap gap-2">
        <button className={buttonClass} onClick={addSamples}>
          Add discussion sample files
        </button>
        <button
          className={buttonClass}
          onClick={() => {
            setPrompt(true);
            setGeneration((value) => value + 1);
          }}
        >
          Pin starter prompt
        </button>
        <button
          className={buttonClass}
          onClick={() =>
            setQuote({
              id: crypto.randomUUID(),
              text: "Review the quarterly results.",
              title: "Quarterly report",
              path: "reports/quarterly.md",
              position: { kind: "section", heading: "Revenue" },
            })
          }
        >
          Quote selection
        </button>
        <button
          className={buttonClass}
          aria-pressed={failSend}
          onClick={() => setFailSend(!failSend)}
        >
          Fail next send
        </button>
        <button
          className={buttonClass}
          onClick={() => {
            localStorage.removeItem(key);
            setGeneration((value) => value + 1);
            setSent([]);
            setPrompt(false);
            setQuote(null);
          }}
        >
          Clear saved draft
        </button>
      </div>
      <DiscussionComposer
        key={generation}
        directory={directory}
        placeholder={
          surface === "group" ? "Message the group…" : "Discuss this project…"
        }
        retryFailedSend={surface === "group"}
        attachmentContext={surface === "group" ? "feed" : "chat"}
        preferInlineAgent={surface === "group"}
        draftStorageKey={key}
        recipientStorageKey={`${key}:recipient`}
        seedKey={String(generation)}
        promptPreview={
          prompt
            ? {
                title: "Create a project page",
                summary: "Plan a page together with Project Manager.",
                prompt:
                  "Help me create a project page. Ask about any missing details before creating it.",
              }
            : null
        }
        seedSelection={quote}
        uploadAttachment={upload}
        onSend={async (body, clientId) => {
          if (failSend) {
            setFailSend(false);
            throw new Error("Simulated delivery failure");
          }
          setSent((current) => [...current, { body, clientId }]);
        }}
      />
      {sent.length > 0 && (
        <div aria-label="Sent discussion messages" className="mt-5 space-y-3">
          {sent.map((message, index) => (
            <p
              key={index}
              data-preview-body={message.body}
              data-client-id={message.clientId}
              className="whitespace-pre-wrap rounded-lg border p-4 text-sm"
            >
              {fileTokensToPlainText(mentionsToPlainText(message.body))}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
