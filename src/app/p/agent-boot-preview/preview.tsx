"use client";

import * as React from "react";
import { ArrowUp, AtSign, Plus, SquareSlash } from "lucide-react";
import { AgentComputerStarting } from "@/components/chat/agent-computer-starting";
import { Button } from "@/components/ui/button";
import { LocaleProvider, type Locale } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** Inspect the real waiting state without restarting a live agent computer. */
export function AgentBootPreview() {
  const [locale, setLocale] = React.useState<Locale>("ja");
  const [narrow, setNarrow] = React.useState(false);
  const [dark, setDark] = React.useState(false);

  return (
    <main className={cn("min-h-dvh bg-background p-4 text-foreground sm:p-6", dark && "dark")}>
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3 pb-4">
        <span className="mr-auto text-sm text-muted-foreground">Agent OS · Startup preview</span>
        <select aria-label="Preview language" value={locale} onChange={(event) => setLocale(event.target.value as Locale)} className="h-9 rounded-md border bg-background px-3 text-sm">
          <option value="ja">日本語</option><option value="en">English</option><option value="zh-CN">简体中文</option>
        </select>
        <Button variant="outline" aria-pressed={narrow} onClick={() => setNarrow(!narrow)}>Narrow</Button>
        <Button variant="outline" aria-pressed={dark} onClick={() => setDark(!dark)}>Dark</Button>
      </div>
      <LocaleProvider key={locale} initialLocale={locale}>
        <section aria-label="Chat preview" className={cn("relative mx-auto h-[calc(100dvh-7rem)] min-h-96 overflow-hidden rounded-xl border bg-card", narrow ? "max-w-[375px]" : "max-w-6xl")}>
          <AgentComputerStarting className="pointer-events-none absolute inset-x-0 top-0 bottom-36" />
          <div className="absolute inset-x-4 bottom-4 rounded-2xl border bg-background p-4 shadow-sm">
            <textarea aria-label="Preview message" placeholder={locale === "ja" ? "メッセージを入力…" : locale === "zh-CN" ? "输入消息…" : "Write a message…"} className="h-10 w-full resize-none bg-transparent text-sm outline-none placeholder:text-muted-foreground" />
            <div aria-hidden="true" className="mt-2 flex items-center gap-4 text-muted-foreground">
              <Plus className="size-4" /><SquareSlash className="size-4" /><AtSign className="size-4" />
              <span className="agent-os-progress-fill ml-auto grid size-9 place-items-center rounded-full text-white"><ArrowUp className="size-4" /></span>
            </div>
          </div>
        </section>
      </LocaleProvider>
    </main>
  );
}
