"use client";

import { Check, ChevronRight, ExternalLink, Link2, Loader2, Unlink, UserPlus } from "lucide-react";
import * as React from "react";

import { QrCard } from "@/components/chat/qr-card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { hasPublicExposure, type PublicExposure } from "@/lib/channels/public-exposure";
import { useLocale, useT } from "@/lib/i18n";
import type { ChannelSettingsPatch } from "./channel-settings-patch";
import { ChoiceCards } from "./choice-cards";
import { useSavedMark } from "./saved-mark";
import type { ChannelConnection } from "./use-agent-channels";
import { PublicExposureWarning } from "./public-exposure-warning";
import { VisitorCommandsSetting } from "./visitor-commands";

export type ImessageCredentials = { projectId: string; projectSecret: string };
export type ImessageDmPolicy = "paired" | "open";

/**
 * The calling code assumed for a number typed without one (`090-…`), from the
 * person's language. The API normalizes; this only spares Japanese and Chinese
 * users from typing +81 / +86.
 */
function useDefaultCallingCode(): string {
  const { locale } = useLocale();
  return locale === "ja" ? "81" : locale === "zh-CN" ? "86" : "1";
}

/**
 * Where a person signs up or finds their project. The address lands on Photon's
 * sign-in page, which links to sign-up, or on the app when already signed in.
 */
function PhotonLink() {
  const t = useT();
  return (
    <a
      href="https://app.photon.codes"
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-0.5 underline underline-offset-2 hover:text-foreground"
    >
      {t("Open Photon")}
      <ExternalLink className="size-3" />
    </a>
  );
}

/**
 * Who may text the agent. Shared by the connect form and the connected panel
 * so both describe the two policies with the same words, each beside its
 * answer.
 *
 * `openExtra` is what only exists while the line is open to anyone (the
 * commands switch). `saved` is for the connected line, where the choice saves
 * on the click.
 */
function DmPolicyPicker({
  value,
  disabled,
  onChange,
  openExtra,
  saved,
}: {
  value: ImessageDmPolicy;
  disabled?: boolean;
  onChange: (next: ImessageDmPolicy) => void;
  openExtra?: React.ReactNode;
  saved?: boolean;
}) {
  const t = useT();
  return (
    <ChoiceCards
      label={t("Who can chat?")}
      options={[
        {
          value: "paired",
          title: t("Linked members only"),
          description: t(
            "Reply only to team members who linked their phone.",
          ),
        },
        {
          value: "open",
          title: t("Anyone"),
          description: t(
            "Reply to everyone who can reach this number, including customers.",
          ),
          extra: openExtra,
        },
      ]}
      value={value}
      disabled={disabled}
      onChange={onChange}
      saved={saved}
    />
  );
}

/**
 * Inline connect form for iMessage. Apple has no public iMessage API, so the
 * numbers come from Photon (BYO project): the operator pastes the project ID
 * and secret, and the agent computer registers its own webhook with Photon —
 * nothing to paste back, unlike LINE.
 */
export function ImessageConnectForm({
  busy,
  exposure,
  onSubmit,
  onCancel,
}: {
  busy: boolean;
  /** What a stranger would reach on this agent, said under "Anyone". */
  exposure?: PublicExposure | null;
  onSubmit: (credentials: ImessageCredentials, dmPolicy: ImessageDmPolicy) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [projectId, setProjectId] = React.useState("");
  const [projectSecret, setProjectSecret] = React.useState("");
  const [dmPolicy, setDmPolicy] = React.useState<ImessageDmPolicy>("paired");
  const canSubmit = projectId.trim().length > 0 && projectSecret.trim().length > 0;

  return (
    <div className="space-y-3 rounded-md border bg-muted/30 p-3">
      <ol className="list-decimal space-y-1 pl-4 text-[11px] leading-4 text-muted-foreground">
        <li>
          {t(
            "Create a Photon account if you don't have one, then create a project and turn on iMessage. Photon hosts the numbers and delivers the agent's messages.",
          )}{" "}
          <PhotonLink />
        </li>
        <li>{t("Copy the project ID and project secret from the project's settings and paste them below.")}</li>
        <li>
          {t(
            "Agent OS registers this agent with Photon for you. Use a separate Photon project for each agent: every agent on a project would answer every text.",
          )}
        </li>
      </ol>
      <div className="grid gap-2">
        <Input
          autoComplete="off"
          spellCheck={false}
          placeholder={t("Photon project ID")}
          value={projectId}
          onChange={(event) => setProjectId(event.target.value)}
        />
        <Input
          type="password"
          autoComplete="off"
          placeholder={t("Photon project secret")}
          value={projectSecret}
          onChange={(event) => setProjectSecret(event.target.value)}
        />
      </div>
      <DmPolicyPicker
        value={dmPolicy}
        onChange={setDmPolicy}
        openExtra={exposure && hasPublicExposure(exposure) ? <PublicExposureWarning exposure={exposure} /> : undefined}
      />
      <p className="text-[11px] leading-4 text-muted-foreground">
        {t("With Photon shared numbers, only people you add here can reach the agent.")}
      </p>
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={!canSubmit || busy}
          onClick={() =>
            onSubmit({ projectId: projectId.trim(), projectSecret: projectSecret.trim() }, dmPolicy)
          }
        >
          {busy ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : null}
          {t("Connect iMessage")}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
          {t("Cancel")}
        </Button>
      </div>
    </div>
  );
}

/**
 * Connected-state panel for an iMessage channel: the line, the DM-policy
 * toggle, adding a person, and the signed-in member's own pairing block.
 */
export function ImessageConnectedPanel({
  agentId,
  conn,
  exposure,
  onSaved,
  onError,
}: {
  agentId: string;
  conn: ChannelConnection;
  /** What a stranger reaches on this agent, said where the number opens to them. */
  exposure?: PublicExposure | null;
  /** A setting was saved: keep the cached listing in step with it. */
  onSaved: (patch: ChannelSettingsPatch) => void;
  onError: (message: string) => void;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const base = `/api/agents/${encodeURIComponent(agentId)}/channels`;
  const [policy, setPolicy] = React.useState<ImessageDmPolicy>(
    conn.dmPolicy === "open" ? "open" : "paired",
  );
  const [policyBusy, setPolicyBusy] = React.useState(false);
  const { saved: policySaved, show: showPolicySaved, clear: clearPolicySaved } = useSavedMark();
  // Only means something while the line is open to anyone.
  const [visitorCommands, setVisitorCommands] = React.useState(
    conn.dmPolicy === "open" && conn.visitorCommands === true,
  );
  const shared = conn.lineType !== "dedicated";
  const line = shared ? null : (conn.externalAppId ?? null);

  const setDmPolicy = React.useCallback(
    async (next: ImessageDmPolicy) => {
      if (next === policy || policyBusy) return;
      setPolicyBusy(true);
      clearPolicySaved();
      const previous = policy;
      setPolicy(next);
      try {
        const res = await apiFetch(base, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ platform: "imessage", dmPolicy: next }),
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
      <DmPolicyPicker
        value={policy}
        disabled={policyBusy}
        onChange={(next) => void setDmPolicy(next)}
        saved={policySaved}
        openExtra={
          <div className="space-y-3">
            <PublicExposureWarning exposure={exposure} />
            <VisitorCommandsSetting
              agentId={agentId}
              platform="imessage"
              value={visitorCommands}
              onChange={setVisitorCommands}
              onSaved={(next) => onSaved({ visitorCommands: next })}
              onError={onError}
            />
          </div>
        }
      />

      {shared ? (
        <p className="text-[11px] leading-4 text-muted-foreground">
          {t("With Photon shared numbers, only people you add here can reach the agent.")}
        </p>
      ) : null}
      {shared ? <ImessageAddPerson agentId={agentId} onError={onError} /> : null}

      <ImessagePairing agentId={agentId} line={line} shared={shared} onError={onError} />

      <details className="group border-t pt-3 text-[11px] leading-4 text-muted-foreground">
        <summary className="flex w-fit cursor-pointer list-none items-center gap-1 text-xs font-medium hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
          <ChevronRight aria-hidden className="size-3.5 transition-transform group-open:rotate-90" />
          {t("Connection details")}
        </summary>
        <div className="mt-3 space-y-1.5">
          <PhotonLink />
          {conn.connectedBy ? (
            <p className="break-words">{t("Connected by {name}", { name: conn.connectedBy })}</p>
          ) : null}
        </div>
      </details>
    </div>
  );
}

type AddedPerson = { phoneNumber: string; textNumber: string; smsUrl: string; name: string | null };

/**
 * Shared pool: register someone so they can text the agent, then hand them
 * the number they text (QR opens Messages on it). Editors only (the API
 * enforces it): every person takes one of the Photon plan's slots.
 */
function ImessageAddPerson({ agentId, onError }: { agentId: string; onError: (message: string) => void }) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const defaultCallingCode = useDefaultCallingCode();
  const [open, setOpen] = React.useState(false);
  const [phoneNumber, setPhoneNumber] = React.useState("");
  const [name, setName] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [added, setAdded] = React.useState<AddedPerson | null>(null);

  const submit = React.useCallback(async () => {
    setBusy(true);
    try {
      const res = await apiFetch(`/api/agents/${encodeURIComponent(agentId)}/channels/imessage/contacts`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phoneNumber, firstName: name.trim() || undefined, defaultCallingCode }),
      });
      const body = (await res.json().catch(() => null)) as
        | { phoneNumber?: string; textNumber?: string; smsUrl?: string; error?: string }
        | null;
      if (!res.ok || !body?.textNumber || !body.smsUrl || !body.phoneNumber) {
        throw new Error(body?.error ?? `adding the number failed ${res.status}`);
      }
      setAdded({
        phoneNumber: body.phoneNumber,
        textNumber: body.textNumber,
        smsUrl: body.smsUrl,
        name: name.trim() || null,
      });
      setPhoneNumber("");
      setName("");
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [agentId, apiFetch, defaultCallingCode, name, onError, phoneNumber]);

  if (!open) {
    return (
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <UserPlus className="mr-1 size-3.5" />
        {t("Add someone to iMessage")}
      </Button>
    );
  }

  return (
    <div className="space-y-2 rounded-md border px-2 py-1.5">
      <p className="text-[11px] leading-4 text-muted-foreground">
        {t("Add someone's phone number so they can text this agent. Each person uses one of your Photon plan's slots.")}
      </p>
      <div className="grid gap-2">
        <Input
          type="tel"
          autoComplete="off"
          placeholder={t("Their phone number, e.g. +81 90 1234 5678")}
          value={phoneNumber}
          onChange={(event) => setPhoneNumber(event.target.value)}
        />
        <Input
          autoComplete="off"
          placeholder={t("Their name (optional)")}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </div>
      <div className="flex gap-2">
        <Button size="sm" disabled={busy || !phoneNumber.trim()} onClick={() => void submit()}>
          {busy ? <Loader2 className="mr-1 size-3.5 animate-spin" /> : null}
          {t("Add")}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => { setOpen(false); setAdded(null); }}>
          {t("Close")}
        </Button>
      </div>
      {added ? (
        <div className="space-y-2 border-t pt-2">
          <QrCard
            url={added.smsUrl}
            caption={t("{person} texts {number} to reach this agent", {
              person: added.name ?? added.phoneNumber,
              number: added.textNumber,
            })}
          />
        </div>
      ) : null}
    </div>
  );
}

type PairingStatus = { linked: boolean; handle: string | null };

/**
 * Self-service pairing for the signed-in member: mint a 6-digit code and text
 * it to the agent — the QR opens Messages with the code prefilled — and the
 * panel flips to "linked" via polling. Needed under `paired` policy. On a
 * shared pool the member gives their number first: Photon only passes on
 * texts from registered numbers, and each person texts their own pool number.
 */
function ImessagePairing({
  agentId,
  line,
  shared,
  onError,
}: {
  agentId: string;
  line: string | null;
  shared: boolean;
  onError: (message: string) => void;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const defaultCallingCode = useDefaultCallingCode();
  const pairingBase = `/api/agents/${encodeURIComponent(agentId)}/channels/imessage/pairing`;

  const [status, setStatus] = React.useState<PairingStatus | null>(null);
  const [code, setCode] = React.useState<{ value: string; expiresAt: number; textNumber: string | null } | null>(null);
  const [phoneNumber, setPhoneNumber] = React.useState("");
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
      const res = await apiFetch(pairingBase, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(shared ? { phoneNumber, defaultCallingCode } : {}),
      });
      const body = (await res.json().catch(() => null)) as
        | { code?: string; expiresAt?: string; textNumber?: string | null; error?: string }
        | null;
      if (!res.ok || !body?.code) throw new Error(body?.error ?? `pairing failed ${res.status}`);
      setCode({
        value: body.code,
        expiresAt: Date.parse(body.expiresAt ?? "") || Date.now(),
        textNumber: body.textNumber ?? null,
      });
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [apiFetch, defaultCallingCode, onError, pairingBase, phoneNumber, shared]);

  const unlink = React.useCallback(async () => {
    setBusy(true);
    try {
      const res = await apiFetch(pairingBase, { method: "DELETE" });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error ?? `unlink failed ${res.status}`);
      }
      setStatus({ linked: false, handle: null });
    } catch (err) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [apiFetch, onError, pairingBase]);

  const secondsLeft = code ? Math.max(0, Math.ceil((code.expiresAt - now) / 1_000)) : 0;
  const codeExpired = code !== null && secondsLeft <= 0;
  const target = code?.textNumber ?? line;

  // About the person looking at the card, not about the agent: its own titled
  // section, below the agent's settings.
  return (
    <section className="space-y-2 border-t pt-3">
      <div className="space-y-0.5">
        <p className="text-xs font-semibold">{t("Chat from your phone")}</p>
        <p className="text-[11px] leading-4 text-muted-foreground">
          {t("Link your own phone to text this agent over iMessage.")}
        </p>
      </div>
      {status?.linked ? (
        <div className="flex items-center justify-between gap-2 rounded-md border px-2.5 py-1.5">
          <p className="flex min-w-0 items-center gap-1.5 text-[11px]">
            <Check aria-hidden className="size-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
            <span className="truncate">
              {status.handle
                ? t("Your number {number} is linked to this agent.", { number: status.handle })
                : t("Your number is linked to this agent.")}
            </span>
          </p>
          <Button
            size="sm"
            variant="ghost"
            className="h-6 shrink-0 px-1.5"
            disabled={busy}
            onClick={() => void unlink()}
          >
            <Unlink className="mr-1 size-3" />
            {t("Unlink")}
          </Button>
        </div>
      ) : code && !codeExpired ? (
        <div className="space-y-2 rounded-md border px-2.5 py-2">
          {target ? (
            // `sms:<number>?&body=` prefills the message on both iOS and
            // Android; scanning it from a laptop screen hands off to the phone.
            <QrCard
              url={`sms:${target}?&body=${encodeURIComponent(code.value)}`}
              caption={t("Scan with your phone to text the code to {number}", { number: target })}
            />
          ) : null}
          <p className="text-center text-[11px] text-muted-foreground">
            {t("Or text this code to the agent's number yourself:")}
          </p>
          <p className="text-center font-mono text-lg font-semibold tracking-[0.3em]">
            {code.value}
          </p>
          <p className="text-center text-[11px] text-muted-foreground">
            {t("Expires in {seconds}s", { seconds: String(secondsLeft) })}
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {shared ? (
            <Input
              type="tel"
              autoComplete="tel"
              placeholder={t("Your phone number, e.g. +81 90 1234 5678")}
              value={phoneNumber}
              onChange={(event) => setPhoneNumber(event.target.value)}
            />
          ) : null}
          <Button
            size="sm"
            variant="outline"
            disabled={busy || (shared && !phoneNumber.trim())}
            onClick={() => void mintCode()}
          >
            {busy ? (
              <Loader2 className="mr-1 size-3.5 animate-spin" />
            ) : (
              <Link2 className="mr-1 size-3.5" />
            )}
            {codeExpired ? t("Code expired — get a new one") : t("Link your phone")}
          </Button>
        </div>
      )}
    </section>
  );
}
