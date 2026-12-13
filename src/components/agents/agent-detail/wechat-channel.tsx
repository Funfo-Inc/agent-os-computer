"use client";

import { Loader2, MessageCircle } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import type { ChannelConnection } from "./use-agent-channels";

/**
 * The step WeChat sometimes adds after the scan: it shows a number on the
 * phone, and the connection only completes once that number is typed here.
 * Submitting hands it to the agent computer's live handshake; `onSubmitted`
 * (re)starts the card's polling, which picks up the result (connected, or
 * asked again when it was wrong) even when the scan outlasted the last poll.
 */
export function WechatVerifyCodeForm({
  agentId,
  rejected,
  onSubmitted,
  onError,
}: {
  agentId: string;
  rejected: boolean;
  onSubmitted: () => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const [code, setCode] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [sent, setSent] = React.useState(false);

  // A fresh "wrong number" verdict re-opens the form.
  React.useEffect(() => {
    if (rejected) setSent(false);
  }, [rejected]);

  const submit = React.useCallback(async () => {
    setBusy(true);
    try {
      const res = await apiFetch(
        `/api/agents/${encodeURIComponent(agentId)}/channels/wechat/verify-code`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code }),
        },
      );
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? `verification failed ${res.status}`);
      }
      setSent(true);
      setCode("");
      onSubmitted();
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [agentId, apiFetch, code, onError, onSubmitted]);

  return (
    <div className="space-y-2 rounded-md border bg-muted/30 p-3">
      <p className="text-[11px] leading-4 text-muted-foreground">
        {rejected && !sent
          ? t("That number didn't match. Enter the number WeChat shows on your phone again.")
          : t("WeChat is showing a number on your phone. Enter it here to finish connecting.")}
      </p>
      {sent ? (
        <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
          <Loader2 className="size-3 animate-spin" />
          {t("Checking the number…")}
        </p>
      ) : (
        <div className="flex gap-2">
          <Input
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder={t("Number shown in WeChat")}
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D+/g, ""))}
            className="max-w-48"
          />
          <Button size="sm" disabled={busy || code.length === 0} onClick={() => void submit()}>
            {busy ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : null}
            {t("Confirm")}
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * Connected-state panel: whose WeChat this is, and the two platform rules
 * people trip over — 1-on-1 only, and the agent answers rather than starts.
 */
export function WechatConnectedPanel({ conn }: { conn: ChannelConnection }) {
  const t = useT();
  return (
    <div className="flex items-start gap-2 rounded-md bg-muted/50 px-2 py-1.5">
      <div className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-muted">
        <MessageCircle className="size-3.5 text-muted-foreground" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs font-medium">
          {conn.connectedBy
            ? t("Connected to {name}'s WeChat", { name: conn.connectedBy })
            : t("Connected to WeChat")}
        </p>
        <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
          {t(
            "Chat with the agent in the ClawBot chat in WeChat. It answers your messages but can't start a conversation: WeChat only lets it reply within 24 hours of your last message.",
          )}
        </p>
      </div>
    </div>
  );
}
