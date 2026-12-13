"use client";

import Image from "next/image";
import { CircleAlert, CircleCheck, ExternalLink, Info, Loader2, Send } from "lucide-react";
import * as React from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";
import { TiktokPostingForm, type TiktokPostingAction } from "./tiktok-posting-form";

type PostingPageProps = {
  id: string;
  args: { video: string; caption: string; aiGenerated: boolean };
  initialStatus: string;
  inline?: boolean;
};

const fetchForm = (url: string, init?: RequestInit) => fetch(url, init);

/** The member reviews and submits this form independently of the agent turn. */
export function TiktokPostingPage({ id, args, initialStatus, inline = false }: PostingPageProps) {
  const t = useT();
  const [gate, setGate] = React.useState<TiktokPostingAction | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [status, setStatus] = React.useState(initialStatus);
  const [error, setError] = React.useState<string | null>(null);
  const [videoFailed, setVideoFailed] = React.useState(false);
  const [attempt, setAttempt] = React.useState(0);

  async function submit() {
    if (!gate?.canSubmit || busy) return;
    setBusy(true);
    try {
      await gate.submit();
      setStatus("complete");
    } catch (e) {
      setError(e instanceof Error ? e.message : t("Posting failed"));
      setStatus("failed");
    } finally {
      setBusy(false);
    }
  }

  const Container = inline ? "section" : "main";
  const Heading = inline ? "h2" : "h1";
  const StatusIcon = error || status === "unavailable" ? CircleAlert : status === "complete" ? CircleCheck : Info;

  return (
    <Container aria-label={t("Post to TikTok")} className={cn("mx-auto w-full min-w-0 max-w-4xl", inline ? "my-3" : "px-3 py-4 sm:px-6 sm:py-8")}>
      <div className="rounded-2xl border bg-card p-4 text-card-foreground shadow-xs sm:p-6">
        <header className="mb-5 flex items-center gap-3 border-b pb-4">
          <Image src="/logo/tiktok.svg" alt="" width={40} height={40} unoptimized className="size-10 shrink-0 rounded-xl" />
          <div className="min-w-0">
            {!inline && <p className="text-xs font-medium text-muted-foreground">Agent OS</p>}
            <Heading className={cn("font-semibold tracking-tight", inline ? "text-lg" : "text-xl sm:text-2xl")}>{t("Post to TikTok")}</Heading>
          </div>
          {inline && (
            <a href={`/app/tiktok/posts/${id}`} target="_blank" rel="noreferrer" aria-label={t("Open in new tab")} title={t("Open in new tab")}
              className="ml-auto inline-flex size-11 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
              <ExternalLink aria-hidden="true" className="size-4" />
            </a>
          )}
        </header>
        {status === "ready" ? (
          <TiktokPostingForm
            formId={id} args={args} apiFetch={fetchForm} onGate={setGate} onStatus={setStatus}
            videoPreview={videoFailed ? (
              <div className="flex min-h-40 flex-col items-center justify-center gap-3 rounded-xl bg-muted p-4">
                <p role="status" className="text-sm">{t("Video preview unavailable")}</p>
                <Button variant="outline" onClick={() => { setAttempt(n => n + 1); setVideoFailed(false); }}>{t("Retry")}</Button>
              </div>
            ) : (
              <video key={attempt} controls playsInline preload="metadata" aria-label={t("Watch the video")}
                className="block aspect-[auto_4/5] max-h-64 w-full rounded-xl bg-zinc-950 object-contain @[540px]:max-h-80"
                src={`/api/tiktok/posts/${id}/video#t=0.001`} onError={() => setVideoFailed(true)} />
            )}
            postButton={
              <Button className="min-h-11 w-full @[540px]:w-auto @[540px]:px-5" disabled={!gate?.canSubmit || busy || videoFailed} onClick={submit}>
                {busy ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : <Send aria-hidden="true" className="size-4" />}
                {busy ? t("Posting…") : t("Post to TikTok")}
              </Button>
            }
          />
        ) : (
          <p role={error ? "alert" : "status"} className={cn("flex items-start gap-3 rounded-xl bg-muted/50 p-4 text-sm leading-6", error && "text-destructive")}>
            <StatusIcon aria-hidden="true" className="mt-1 size-4 shrink-0" />
            {error || t(status === "unavailable" ? "This posting form is unavailable. Ask the agent to prepare a new one." : status === "complete" ? "Sent to TikTok. Check your profile while it finishes processing." : "This form was already submitted. Check the TikTok account before posting again.")}
          </p>
        )}
      </div>
    </Container>
  );
}
