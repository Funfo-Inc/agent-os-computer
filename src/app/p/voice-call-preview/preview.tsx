"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { VoiceCallPanel } from "@/components/voice/voice-call-panel";
import { LocaleProvider, type Locale } from "@/lib/i18n";
import type { VoiceStatus } from "@/lib/voice/voice-client";

export function VoiceCallPreview() {
  const [open, setOpen] = React.useState(true);
  const [locale, setLocale] = React.useState<Locale>("ja");
  const [status, setStatus] = React.useState<VoiceStatus>("listening");
  const [muted, setMuted] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [level, setLevel] = React.useState(0.5);

  React.useEffect(() => {
    const interval = window.setInterval(() => setLevel(0.2 + Math.abs(Math.sin(Date.now() / 600)) * 0.7), 100);
    return () => window.clearInterval(interval);
  }, []);

  function show(next: VoiceStatus, failed = false) {
    setStatus(next);
    setMuted(false);
    setError(failed ? "Microphone access was blocked. Allow it in your browser's site settings and try again." : null);
    setOpen(true);
  }

  return <main className="min-h-screen bg-muted/30 p-8 text-foreground">
    <div className="mx-auto max-w-3xl space-y-5">
      <p className="text-xs text-muted-foreground">Agent OS · Design preview</p>
      <h1 className="text-2xl font-semibold">Voice call</h1>
      <p className="text-sm text-muted-foreground">UI preview with simulated audio. No microphone or live call.</p>
      <div className="flex flex-wrap gap-2">
        <select className="rounded-md border bg-background px-3 text-sm" aria-label="Preview language" value={locale} onChange={(event) => setLocale(event.target.value as Locale)}>
          <option value="ja">日本語</option><option value="en">English</option><option value="zh-CN">简体中文</option>
        </select>
        <Button variant="outline" onClick={() => show("listening")}>Connected</Button>
        <Button variant="outline" onClick={() => show("connecting")}>Connecting</Button>
        <Button variant="outline" onClick={() => show("closed")}>Ended</Button>
        <Button variant="outline" onClick={() => show("idle", true)}>Error</Button>
      </div>
    </div>
    <LocaleProvider key={locale} initialLocale={locale}>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="w-[calc(100%-1.5rem)] max-w-[440px] rounded-3xl max-md:max-w-[440px]">
          <VoiceCallPanel agentId="daily-sales-1a2b3c4d" agentName="Hana の 日次報告チェック"
            status={status} muted={muted} audioLevel={level} elapsedSeconds={status === "listening" || status === "closed" ? 42 : 0}
            lines={status === "listening" || status === "closed" ? [
              { role: "user", text: "今日の日次売上を確認して。" },
              { role: "assistant", text: "はい、日計と証跡を照合します。確認したい店舗を教えてください。" },
            ] : []}
            hasWithheldTools={status === "listening" || status === "closed"} error={error}
            onToggleMute={() => setMuted((value) => !value)} onEnd={() => setStatus("closed")} onRetry={() => show("listening")} />
        </DialogContent>
      </Dialog>
    </LocaleProvider>
  </main>;
}
