"use client";

import { Check, ChevronRight, Copy, Link2, Loader2, Unlink } from "lucide-react";
import * as React from "react";

import { QrCard } from "@/components/chat/qr-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { hasPublicExposure, type PublicExposure } from "@/lib/channels/public-exposure";
import { useT } from "@/lib/i18n";
import type { ChannelSettingsPatch } from "./channel-settings-patch";
import { ChoiceCards, type ChoiceOption } from "./choice-cards";
import { useSavedMark } from "./saved-mark";
import { LineGroupRepliesSetting } from "./line-group-replies";
import type { ChannelConnection } from "./use-agent-channels";
import { PublicExposureWarning } from "./public-exposure-warning";
import { VisitorCommandsSetting } from "./visitor-commands";

export type LineCredentials = { channelSecret: string; channelAccessToken: string };
export type LineDmPolicy = "paired" | "open";

/**
 * The two answers to "who can chat with this agent on LINE", in the same words
 * on the connect form and on the connected card. `openExtra` is what only
 * exists while the account is open to anyone (the commands switch).
 */
function lineAudienceOptions(
  t: ReturnType<typeof useT>,
  openExtra?: React.ReactNode,
): ChoiceOption<LineDmPolicy>[] {
  return [
    {
      value: "paired",
      title: t("Linked members only"),
      description: t(
        "Reply only to team members who linked their LINE account.",
      ),
    },
    {
      value: "open",
      title: t("Anyone"),
      description: t(
        "Reply to everyone, including customers outside your team.",
      ),
      extra: openExtra,
    },
  ];
}

/**
 * Inline connect form for LINE — the third connect flow beside Slack's OAuth
 * window and Lark's QR scan. LINE has no app-mint API, so the operator creates
 * a LINE Official Account, turns on its Messaging API in the Official Account
 * Manager (since 2024-09-04 the Developers Console can't create Messaging API
 * channels), and pastes the channel's credentials from the Developers Console
 * here; the checklist walks them through the console switches we can't flip
 * via API (webhook use ON, redelivery ON, auto-reply OFF).
 */
export function LineConnectForm({
  busy,
  onSubmit,
  onCancel,
  framed = true,
  submitLabel,
  exposure,
}: {
  busy: boolean;
  /** What a stranger would reach on this agent, said under "Anyone". */
  exposure?: PublicExposure | null;
  onSubmit: (credentials: LineCredentials, dmPolicy: LineDmPolicy) => void;
  /** Omitted where there is nothing to cancel back to (the connection card). */
  onCancel?: () => void;
  /** `false` inside a card that already draws its own frame. */
  framed?: boolean;
  submitLabel?: string;
}) {
  const t = useT();
  const [channelSecret, setChannelSecret] = React.useState("");
  const [channelAccessToken, setChannelAccessToken] = React.useState("");
  const [dmPolicy, setDmPolicy] = React.useState<LineDmPolicy>("paired");
  const canSubmit = channelSecret.trim().length > 0 && channelAccessToken.trim().length > 0;

  return (
    <div className={framed ? "space-y-3 rounded-md border bg-muted/30 p-3" : "space-y-3"}>
      <ol className="list-decimal space-y-1 pl-4 text-[11px] leading-4 text-muted-foreground">
        <li>
          {t(
            "Create a LINE Official Account in the LINE Official Account Manager, then open Settings → Messaging API, turn on the Messaging API and pick a provider. This creates the Messaging API channel.",
          )}
        </li>
        <li>
          {t(
            "Open that channel in the LINE Developers Console: copy the Channel secret (Basic settings) and issue a Channel access token (Messaging API tab), then paste both below.",
          )}
        </li>
        <li>
          {t(
            "In the Messaging API tab: turn ON \"Use webhook\" and \"Webhook redelivery\", and turn OFF auto-reply messages.",
          )}
        </li>
      </ol>
      <p className="flex flex-wrap gap-x-4 gap-y-1 pl-4 text-[11px] leading-4">
        <a
          href="https://manager.line.biz/"
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-2 hover:text-foreground"
        >
          {t("LINE Official Account Manager")}
        </a>
        <a
          href="https://developers.line.biz/console/"
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-2 hover:text-foreground"
        >
          {t("LINE Developers Console")}
        </a>
      </p>
      <div className="grid gap-2">
        <Input
          type="password"
          autoComplete="off"
          placeholder={t("Channel secret")}
          value={channelSecret}
          onChange={(event) => setChannelSecret(event.target.value)}
        />
        <Input
          type="password"
          autoComplete="off"
          placeholder={t("Channel access token")}
          value={channelAccessToken}
          onChange={(event) => setChannelAccessToken(event.target.value)}
        />
      </div>
      <ChoiceCards
        label={t("Who can chat?")}
        options={lineAudienceOptions(
          t,
          exposure && hasPublicExposure(exposure) ? <PublicExposureWarning exposure={exposure} /> : undefined,
        )}
        value={dmPolicy}
        onChange={setDmPolicy}
      />
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={!canSubmit || busy}
          onClick={() =>
            onSubmit(
              {
                channelSecret: channelSecret.trim(),
                channelAccessToken: channelAccessToken.trim(),
              },
              dmPolicy,
            )
          }
        >
          {busy ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : null}
          {submitLabel ?? t("Connect LINE")}
        </Button>
        {onCancel ? (
          <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
            {t("Cancel")}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

function CopyableUrl({ url }: { url: string }) {
  const t = useT();
  const [copied, setCopied] = React.useState(false);
  return (
    <div className="flex items-center gap-1.5">
      <code className="min-w-0 flex-1 truncate rounded bg-muted px-1.5 py-1 font-mono text-[10px]">
        {url}
      </code>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="h-6 shrink-0 px-1.5"
        onClick={() => {
          void navigator.clipboard.writeText(url).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1_500);
          });
        }}
      >
        {copied ? <Check className="size-3" /> : <Copy className="size-3" />}
        <span className="sr-only">{t("Copy webhook URL")}</span>
      </Button>
    </div>
  );
}

/**
 * Connected-state panel for a LINE channel, in the order an owner needs it:
 * who can chat (with the commands switch inside the
 * "anyone" answer, the only place it applies), the signed-in member's own
 * link, and last the webhook URL, which is only for manual console setup when
 * the automatic PUT failed.
 */
export function LineConnectedPanel({
  agentId,
  conn,
  exposure,
  onSaved,
  onError,
}: {
  agentId: string;
  conn: ChannelConnection;
  /** What a stranger reaches on this agent, said where the account opens to them. */
  exposure?: PublicExposure | null;
  /** A setting was saved: keep the cached listing in step with it. */
  onSaved: (patch: ChannelSettingsPatch) => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const base = `/api/agents/${encodeURIComponent(agentId)}/channels`;
  const [policy, setPolicy] = React.useState<LineDmPolicy>(
    conn.dmPolicy === "open" ? "open" : "paired",
  );
  const [policyBusy, setPolicyBusy] = React.useState(false);
  const { saved: policySaved, show: showPolicySaved, clear: clearPolicySaved } = useSavedMark();
  // Only means something while the account is open to anyone.
  const [visitorCommands, setVisitorCommands] = React.useState(
    conn.dmPolicy === "open" && conn.visitorCommands === true,
  );
  // Groups are their own setting: the "who can chat" answer leaves them as they are.
  const [groups, setGroups] = React.useState(conn.groups === true);

  const setDmPolicy = React.useCallback(
    async (next: LineDmPolicy) => {
      if (next === policy || policyBusy) return;
      setPolicyBusy(true);
      clearPolicySaved();
      const previous = policy;
      setPolicy(next);
      try {
        const res = await apiFetch(base, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ platform: "line", dmPolicy: next }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ?? `dm policy update failed ${res.status}`);
        }
        // Either way the agent computer has commands off now: there are no
        // visitors with linked members only, and opening starts from off.
        setVisitorCommands(false);
        onSaved({ dmPolicy: next, visitorCommands: false });
        // It saves on the click, and there is no Save button to say so.
        showPolicySaved();
      } catch (err) {
        setPolicy(previous);
        onError(err instanceof Error ? err.message : String(err));
      } finally {
        setPolicyBusy(false);
      }
    },
    [apiFetch, base, clearPolicySaved, onError, onSaved, policy, policyBusy, showPolicySaved],
  );

  return (
    <div className="space-y-5">
      <ChoiceCards
        label={t("Who can chat?")}
        options={lineAudienceOptions(
          t,
          <div className="space-y-3">
            <PublicExposureWarning exposure={exposure} />
            <VisitorCommandsSetting
              agentId={agentId}
              platform="line"
              value={visitorCommands}
              onChange={setVisitorCommands}
              onSaved={(next) => onSaved({ visitorCommands: next })}
              onError={onError}
            />
          </div>,
        )}
        value={policy}
        disabled={policyBusy}
        onChange={(next) => void setDmPolicy(next)}
        saved={policySaved}
      />

      <LineGroupRepliesSetting
        agentId={agentId}
        dmPolicy={policy}
        value={groups}
        onChange={setGroups}
        onSaved={(next) => onSaved({ groups: next })}
        onError={onError}
      />
      {/* A group answers anyone in it, whoever may write 1-on-1. Under "Anyone" it is said above. */}
      {groups && policy !== "open" ? <PublicExposureWarning exposure={exposure} /> : null}

      <LinePairing agentId={agentId} basicId={conn.externalAppId} onError={onError} />

      {conn.webhookUrl || conn.connectedBy ? (
        <details className="group border-t pt-3">
          <summary className="flex w-fit cursor-pointer list-none items-center gap-1 text-xs font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
            <ChevronRight aria-hidden className="size-3.5 transition-transform group-open:rotate-90" />
            {t("Manual setup")}
          </summary>
          <div className="mt-3 space-y-1.5">
            {conn.webhookUrl ? (
              <>
                <p className="text-xs font-medium">{t("Webhook URL")}</p>
                <CopyableUrl url={conn.webhookUrl} />
                <p className="text-[11px] leading-4 text-muted-foreground">
                  {t(
                    "If the webhook wasn't set automatically, paste this URL into the channel's Messaging API settings in the LINE Developers Console.",
                  )}
                </p>
              </>
            ) : null}
            {conn.connectedBy ? (
              <p className="break-words text-[11px] text-muted-foreground">
                {t("Connected by {name}", { name: conn.connectedBy })}
              </p>
            ) : null}
          </div>
        </details>
      ) : null}
    </div>
  );
}

type PairingStatus = { linked: boolean; lineDisplayName: string | null };

/**
 * Self-service pairing for the signed-in member: mint a 6-digit code, add the
 * bot as a LINE friend (QR from its basic id), DM the code, and the panel
 * flips to "linked" via polling. Needed for `paired` DM policy and for
 * receiving agent-initiated LINE notifications either way.
 *
 * It is about the person looking at the card, not about the agent, so it has
 * its own titled section below the agent's settings. Untitled and in the same
 * column, it read as one more setting of the account.
 */
function LinePairing({
  agentId,
  basicId,
  onError,
}: {
  agentId: string;
  basicId: string | null;
  onError: (message: string) => void;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const pairingBase = `/api/agents/${encodeURIComponent(agentId)}/channels/line/pairing`;

  const [status, setStatus] = React.useState<PairingStatus | null>(null);
  const [code, setCode] = React.useState<{ value: string; expiresAt: number } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [now, setNow] = React.useState(() => Date.now());

  const loadStatus = React.useCallback(async () => {
    try {
      const res = await apiFetch(pairingBase, { cache: "no-store" });
      if (!res.ok) return;
      const body = (await res.json()) as PairingStatus;
      setStatus(body);
      if (body.linked) setCode(null);
    } catch {
      // Non-fatal — the block just keeps its last state.
    }
  }, [apiFetch, pairingBase]);

  React.useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  // While a code is live: tick the countdown and poll for the link landing.
  React.useEffect(() => {
    if (!code) return;
    const tick = window.setInterval(() => setNow(Date.now()), 1_000);
    const poll = window.setInterval(() => void loadStatus(), 3_000);
    return () => {
      window.clearInterval(tick);
      window.clearInterval(poll);
    };
  }, [code, loadStatus]);

  const mintCode = React.useCallback(async () => {
    setBusy(true);
    try {
      const res = await apiFetch(pairingBase, { method: "POST" });
      const body = (await res.json().catch(() => null)) as
        | { code?: string; expiresAt?: string; error?: string }
        | null;
      if (!res.ok || !body?.code) throw new Error(body?.error ?? `pairing failed ${res.status}`);
      setCode({ value: body.code, expiresAt: Date.parse(body.expiresAt ?? "") || Date.now() });
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [apiFetch, onError, pairingBase]);

  const unlink = React.useCallback(async () => {
    setBusy(true);
    try {
      const res = await apiFetch(pairingBase, { method: "DELETE" });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? `unlink failed ${res.status}`);
      }
      setStatus({ linked: false, lineDisplayName: null });
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [apiFetch, onError, pairingBase]);

  const secondsLeft = code ? Math.max(0, Math.ceil((code.expiresAt - now) / 1_000)) : 0;
  const codeExpired = code !== null && secondsLeft <= 0;

  return (
    <section className="space-y-2 border-t pt-3">
      <div className="space-y-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-xs font-semibold">{t("LINE notifications for you")}</p>
          <span className="text-[10px] text-muted-foreground">{t("Optional")}</span>
        </div>
        <p className="text-[11px] leading-4 text-muted-foreground">
          {t(
            "Receive notifications on your LINE. Linking also identifies you for members-only chat.",
          )}
        </p>
      </div>
      {status?.linked ? (
        <div className="flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5">
          <p className="flex min-w-0 items-center gap-1.5 text-[11px]">
            <Check aria-hidden className="size-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span className="truncate">
              {status.lineDisplayName
                ? t("Your LINE account {name} is linked to this agent.", {
                    name: status.lineDisplayName,
                  })
                : t("Your LINE account is linked to this agent.")}
            </span>
          </p>
          <Button size="sm" variant="ghost" className="h-6 shrink-0 px-1.5" disabled={busy} onClick={() => void unlink()}>
            <Unlink className="mr-1 size-3" />
            {t("Unlink")}
          </Button>
        </div>
      ) : code && !codeExpired ? (
        <div className="space-y-2 rounded-md border px-2.5 py-2">
          {basicId ? (
            <QrCard
              url={`https://line.me/R/ti/p/${encodeURIComponent(
                basicId.startsWith("@") ? basicId : `@${basicId}`,
              )}`}
              caption={t("1. Scan to add the agent's LINE Official Account as a friend")}
            />
          ) : null}
          <p className="text-center text-[11px] text-muted-foreground">
            {t("2. Send this code to the account in a LINE message:")}
          </p>
          <p className="text-center font-mono text-lg font-semibold tracking-[0.3em]">
            {code.value}
          </p>
          <p className="text-center text-[11px] text-muted-foreground">
            {t("Expires in {seconds}s", { seconds: String(secondsLeft) })}
          </p>
        </div>
      ) : (
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void mintCode()}>
          {busy ? (
            <Loader2 className="mr-1 size-3.5 animate-spin" />
          ) : (
            <Link2 className="mr-1 size-3.5" />
          )}
          {codeExpired ? t("Code expired — get a new one") : t("Link my LINE account")}
        </Button>
      )}
    </section>
  );
}
