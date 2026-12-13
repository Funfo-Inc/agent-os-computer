"use client";

import { CopilotChatInput } from "@copilotkit/react-core/v2";
import { ArrowUp, RotateCcw } from "lucide-react";
import * as React from "react";

import { ComposerQueueProvider, ComposerQueueRows } from "@/components/chat/composer-queue-row";
import { type QueuedComposerMessage } from "@/lib/chat/composer-queue";
import { LocaleProvider, type Locale } from "@/lib/i18n";

function sample(typed: string, id: string): QueuedComposerMessage {
  return { id, typed, content: typed, commandId: null, attachments: [], queuedAt: 0 };
}

export function MessageQueuePreview() {
  const [locale, setLocale] = React.useState<Locale>("ja");
  const [narrow, setNarrow] = React.useState(false);
  const [entries, setEntries] = React.useState(() => [sample("what about now", "first")]);
  const [draft, setDraft] = React.useState("");
  const [notice, setNotice] = React.useState("");
  const editor = React.useRef<HTMLDivElement>(null);
  const controls = "h-8 rounded-md border bg-background px-3 text-xs hover:bg-muted";

  function reset() {
    setEntries([sample("what about now", "first")]);
    setDraft("");
    setNotice("");
  }

  function sendNow(id: string) {
    const entry = entries.find((item) => item.id === id);
    if (!entry) return;
    setEntries((current) => current.filter((item) => item.id !== id));
    setNotice(`Current reply stopped. Sent “${entry.typed}”.`);
  }

  function enqueue() {
    if (!draft.trim()) return;
    setEntries((current) => [...current, sample(draft.trim(), crypto.randomUUID())]);
    setDraft("");
    setNotice("");
  }

  return (
    <main className="min-h-screen bg-background px-4 py-10 text-foreground sm:px-8">
      <div className="mx-auto max-w-4xl">
        <div className="mb-8 flex flex-wrap items-start justify-between gap-5">
          <div>
            <p className="mb-2 text-xs text-muted-foreground">Agent OS · Design preview</p>
            <h1 className="text-xl font-medium tracking-tight">Message queue</h1>
            <p className="mt-2 text-sm text-muted-foreground">Try sending, editing, or removing a sample message.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select aria-label="Preview language" value={locale} onChange={(e) => setLocale(e.target.value as Locale)} className={controls}>
              <option value="en">English</option>
              <option value="ja">日本語</option>
              <option value="zh-CN">简体中文</option>
            </select>
            <button type="button" className={controls} aria-pressed={narrow} onClick={() => setNarrow((value) => !value)}>{narrow ? "Desktop view" : "Narrow view"}</button>
            <button type="button" className={`${controls} inline-flex items-center gap-1.5`} onClick={reset}><RotateCcw className="size-3.5" />Reset</button>
          </div>
        </div>
        <div className={`mx-auto overflow-hidden rounded-2xl border bg-background ${narrow ? "max-w-[360px]" : "w-full"}`}>
          <div className="border-b px-6 py-4 text-sm font-medium">Project Manager</div>
          <div className="space-y-7 px-6 pt-7 pb-12 text-sm">
            <div className="flex justify-end"><p className="max-w-[85%] rounded-2xl bg-muted px-4 py-2.5">Can you summarize today’s updates?</p></div>
            <div className="space-y-3">
              <p>I’m putting together the highlights and next steps.</p>
              <p className="text-xs text-muted-foreground">Agent is replying…</p>
            </div>
          </div>
          <LocaleProvider key={locale} initialLocale={locale}>
            <ComposerQueueProvider value={{
              entries,
              // This page only stops and sends: Steer as it is where a reply cannot be joined.
              ahead: "restart",
              onSendNow: sendNow,
              onEdit: (id) => {
                const entry = entries.find((item) => item.id === id);
                if (!entry) return;
                setDraft((current) => current ? `${entry.typed}\n\n${current}` : entry.typed);
                setEntries((current) => current.filter((item) => item.id !== id));
                setNotice("Moved back to the composer.");
                requestAnimationFrame(() => editor.current?.querySelector("textarea")?.focus());
              },
              onRemove: (id) => {
                setEntries((current) => current.filter((item) => item.id !== id));
                setNotice("Removed from queue.");
              },
            }}>
              <div className="agent-os-composer-scope" ref={editor}>
                <ComposerQueueRows />
                <CopilotChatInput
                  className="agent-os-copilot-input-wrap"
                  value={draft}
                  onChange={setDraft}
                  onSubmitMessage={enqueue}
                  onStop={() => {
                    if (entries[0]) sendNow(entries[0].id);
                    else setNotice("Current reply stopped.");
                  }}
                  isRunning
                  showDisclaimer={false}
                  textArea={{ placeholder: locale === "ja" ? "メッセージを追加…" : locale === "zh-CN" ? "添加消息…" : "Add another message…" }}
                />
              </div>
            </ComposerQueueProvider>
          </LocaleProvider>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">Sample messages only. Actions stay in this preview.</p>
          <button type="button" className={`${controls} inline-flex items-center gap-1.5`} onClick={() => setEntries((current) => [...current, sample("Also include the next steps and who owns each one.", crypto.randomUUID())])}>
            <ArrowUp className="size-3.5" />Add queued message
          </button>
        </div>
        <p role="status" className="mt-3 min-h-5 text-sm text-muted-foreground">{notice}</p>
      </div>
    </main>
  );
}
