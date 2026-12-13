"use client";

import { ArrowRight, KeyRound, Phone, Plus, X } from "lucide-react";
import * as React from "react";

import { useRuntimeSecretStatus } from "@/components/settings/use-runtime-secret-status";
import { openKeySettings } from "@/components/settings/open-key-settings";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import type { ChannelConnection } from "./use-agent-channels";

/**
 * Both voice lanes — the phone number and the in-browser call — run on the
 * workspace's `OPENAI_API_KEY` runtime secret. Without it the runtime refuses
 * the realtime socket, so the card must say what's missing BEFORE someone
 * connects a number or starts a call that dies a second in.
 *
 * Fails closed like MissingKeysNotice: warns only once the key status is
 * positively known (never while loading, never on an asleep runtime).
 */
export function VoiceApiKeyNotice() {
  const t = useT();
  const workspaceSlug = useWorkspaceSlug();
  const { keys, ready } = useRuntimeSecretStatus();
  if (!ready || !keys || keys.has("OPENAI_API_KEY")) return null;
  return (
    <div className="flex flex-wrap items-start gap-2.5 rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
      <KeyRound className="mt-0.5 size-4 shrink-0 text-amber-700 dark:text-amber-300" />
      <div className="min-w-0 flex-1">
        <p className="text-xs font-medium text-amber-800 dark:text-amber-200">
          {t("Voice calls need an OpenAI API key")}
        </p>
        <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">
          {t(
            "Phone and browser calls use OpenAI's realtime voice. Add an OpenAI API key in Settings → Providers to enable them.",
          )}
        </p>
      </div>
      <Button
        size="sm"
        variant="outline"
        className="gap-1.5 border-amber-500/40"
        onClick={() => openKeySettings(workspaceSlug, "OPENAI_API_KEY")}
      >
        {t("Add keys")}
        <ArrowRight className="size-3.5" />
      </Button>
    </div>
  );
}

export type VoiceCredentials = {
  accountSid: string;
  authToken: string;
  phoneNumber: string;
};

/** E.164 — what Twilio stores and what the register call requires. */
const E164 = /^\+[1-9]\d{6,14}$/;

/**
 * Inline connect form for the phone channel. Same shape as LINE's: the operator
 * pastes credentials, and registration is synchronous — a successful submit
 * means the runtime validated them against Twilio and repointed the number.
 *
 * We set the number's voice webhook ourselves, so the checklist is short: the
 * only thing the operator must do by hand is own a voice-capable number.
 */
export function VoiceConnectForm({
  busy,
  onSubmit,
  onCancel,
}: {
  busy: boolean;
  onSubmit: (credentials: VoiceCredentials) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [accountSid, setAccountSid] = React.useState("");
  const [authToken, setAuthToken] = React.useState("");
  const [phoneNumber, setPhoneNumber] = React.useState("");

  const trimmedNumber = phoneNumber.trim();
  const numberLooksValid = E164.test(trimmedNumber);
  const canSubmit =
    accountSid.trim().length > 0 && authToken.trim().length > 0 && numberLooksValid;

  return (
    <div className="space-y-3 rounded-md border bg-muted/30 p-3">
      <ol className="list-decimal space-y-1 pl-4 text-[11px] leading-4 text-muted-foreground">
        <li>
          {t(
            "Buy a voice-capable phone number in the Twilio console (a US number needs no extra paperwork; a Japanese number requires an approved regulatory bundle first).",
          )}
        </li>
        <li>
          {t(
            "Copy the Account SID and Auth Token from the Twilio console dashboard, then paste them below with the number in +E.164 form.",
          )}
        </li>
        <li>
          {t(
            "Connecting points that number's voice webhook at this agent — you don't need to configure anything else in Twilio.",
          )}
        </li>
      </ol>
      <div className="grid gap-2">
        <Input
          autoComplete="off"
          placeholder={t("Account SID (starts with AC)")}
          value={accountSid}
          onChange={(event) => setAccountSid(event.target.value)}
        />
        <Input
          type="password"
          autoComplete="off"
          placeholder={t("Auth token")}
          value={authToken}
          onChange={(event) => setAuthToken(event.target.value)}
        />
        <Input
          autoComplete="off"
          placeholder={t("Phone number, e.g. +15551234567")}
          value={phoneNumber}
          onChange={(event) => setPhoneNumber(event.target.value)}
        />
        {trimmedNumber && !numberLooksValid ? (
          <p className="text-[11px] leading-4 text-amber-600 dark:text-amber-500">
            {t("Use the international form, starting with + and the country code.")}
          </p>
        ) : null}
      </div>
      <p className="text-[11px] leading-4 text-muted-foreground">
        {t(
          "On a phone call the agent can only end the call, transfer it to the people you list, take a message, and hand work off to do after the call. Anything else waits until the call is over, because the caller could be anyone.",
        )}
      </p>
      <div className="flex gap-2">
        <Button size="sm" disabled={busy || !canSubmit} onClick={() => onSubmit({ accountSid: accountSid.trim(), authToken: authToken.trim(), phoneNumber: trimmedNumber })}>
          <Phone className="mr-1 size-3.5" />
          {t("Connect")}
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
          {t("Cancel")}
        </Button>
      </div>
    </div>
  );
}

type VoiceSettings = {
  voice: string | null;
  defaultVoice: string;
  voices: readonly string[];
  /** Absent when the runtime image predates the model picker. */
  model?: string | null;
  defaultModel?: string;
  models?: readonly string[];
  /** Absent when the runtime image predates call transfers. */
  transferTargets?: TransferTarget[];
  maxTransferTargets?: number;
};

type TransferTarget = { name: string; number: string };

/** "marin" → "Marin" — the ids are lowercase; the menu shows them as names. */
function voiceLabel(voice: string): string {
  return voice.charAt(0).toUpperCase() + voice.slice(1);
}

/**
 * "gpt-realtime-2.1" → "GPT Realtime 2.1", "gpt-realtime-2.1-mini" →
 * "GPT Realtime 2.1 Mini". Word-by-word so a future id needs no new mapping.
 */
function modelLabel(model: string): string {
  return model
    .split("-")
    .map((word) => (word === "gpt" ? "GPT" : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(" ");
}

/**
 * Pick which OpenAI realtime voice and model this agent's calls use — phone
 * and browser alike. The option lists come from the runtime (source of truth
 * for what its image supports); the GET falls back to a static voice list when
 * the runtime is asleep, so the voice picker always renders. The model row
 * renders only when the runtime reported model support — a save naming a field
 * an old image doesn't know would clobber the other setting. Saving is a
 * single PUT per row — no confirm step, since the change is instantly
 * reversible.
 */
export function VoiceSettingsPanel({ agentId }: { agentId: string }) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const [settings, setSettings] = React.useState<VoiceSettings | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await apiFetch(`/api/agents/${encodeURIComponent(agentId)}/voice/settings`);
        const body = (await res.json().catch(() => null)) as VoiceSettings | null;
        if (!cancelled && res.ok && body && Array.isArray(body.voices) && body.voices.length > 0) {
          setSettings(body);
        }
      } catch {
        // Leave settings null — the card simply shows no picker rather than a
        // broken one.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [agentId, apiFetch]);

  const save = React.useCallback(
    async (patch: { voice?: string; model?: string }) => {
      if (!settings) return;
      const previous = settings;
      setBusy(true);
      setError(null);
      setSettings({ ...settings, ...patch });
      try {
        const res = await apiFetch(`/api/agents/${encodeURIComponent(agentId)}/voice/settings`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(patch),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ?? `could not save the setting (${res.status})`);
        }
      } catch (err) {
        setSettings(previous);
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setBusy(false);
      }
    },
    [agentId, apiFetch, settings],
  );

  if (!settings) return null;
  const currentVoice = settings.voice ?? settings.defaultVoice;
  const models = settings.models ?? [];
  const currentModel = settings.model ?? settings.defaultModel;
  return (
    <div className="grid gap-3">
      <label className="flex min-w-0 flex-col gap-1.5">
        <span className="text-[11px] text-muted-foreground">
          {t("Voice on phone and browser calls")}
        </span>
        <select
          value={currentVoice}
          disabled={busy}
          onChange={(event) => void save({ voice: event.target.value })}
          className="h-9 w-full min-w-0 rounded-md border bg-background px-2 text-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {settings.voices.map((voice) => (
            <option key={voice} value={voice}>
              {voice === settings.defaultVoice
                ? `${voiceLabel(voice)} — ${t("default")}`
                : voiceLabel(voice)}
            </option>
          ))}
        </select>
      </label>
      {models.length > 0 ? (
        <label className="flex min-w-0 flex-col gap-1.5">
          <span className="text-[11px] text-muted-foreground">
            {t("Model on phone and browser calls")}
          </span>
          <select
            value={currentModel}
            disabled={busy}
            onChange={(event) => void save({ model: event.target.value })}
            className="h-9 w-full min-w-0 rounded-md border bg-background px-2 text-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {models.map((model) => (
              <option key={model} value={model}>
                {model === settings.defaultModel
                  ? `${modelLabel(model)} — ${t("default")}`
                  : modelLabel(model)}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {error ? (
        <p className="col-span-full text-[11px] leading-4 text-amber-600 dark:text-amber-500">{error}</p>
      ) : null}
      {settings.transferTargets ? (
        <TransferTargetsEditor
          agentId={agentId}
          initial={settings.transferTargets}
          max={settings.maxTransferTargets ?? 10}
        />
      ) : null}
    </div>
  );
}

/**
 * Who a phone call may be handed to. The agent picks from these names and
 * never dials anything else, so this list is the whole of what a caller can
 * reach. Edited as a list and saved as one PUT — the runtime validates it
 * whole, and a half-saved list could point a call at a number nobody checked.
 */
function TransferTargetsEditor({
  agentId,
  initial,
  max,
}: {
  agentId: string;
  initial: TransferTarget[];
  max: number;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const [rows, setRows] = React.useState<TransferTarget[]>(initial);
  const [saved, setSaved] = React.useState<TransferTarget[]>(initial);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const dirty = JSON.stringify(rows) !== JSON.stringify(saved);

  const update = (index: number, patch: Partial<TransferTarget>) =>
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));

  const save = async () => {
    const targets = rows
      .map((row) => ({ name: row.name.trim(), number: row.number.trim() }))
      .filter((row) => row.name || row.number);
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch(`/api/agents/${encodeURIComponent(agentId)}/voice/settings`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ transferTargets: targets }),
      });
      const body = (await res.json().catch(() => null)) as
        | { error?: string; transferTargets?: TransferTarget[] }
        | null;
      if (!res.ok) throw new Error(body?.error ?? `could not save the transfer numbers (${res.status})`);
      const stored = body?.transferTargets ?? targets;
      setRows(stored);
      setSaved(stored);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <span className="text-[11px] text-muted-foreground">{t("Transfer calls to")}</span>
      <p className="text-[11px] leading-4 text-muted-foreground">
        {t("When a caller asks for a person, the agent can put them through to these numbers, and only these.")}
      </p>
      {rows.map((row, index) => (
        <div key={index} className="flex min-w-0 items-center gap-2">
          <Input
            value={row.name}
            disabled={busy}
            maxLength={40}
            placeholder={t("Name, e.g. Front desk")}
            aria-label={t("Name")}
            onChange={(event) => update(index, { name: event.target.value })}
            className="h-9 min-w-0 flex-1 text-xs"
          />
          <Input
            value={row.number}
            disabled={busy}
            inputMode="tel"
            placeholder="+81 3 1234 5678"
            aria-label={t("Phone number")}
            onChange={(event) => update(index, { number: event.target.value })}
            className="h-9 min-w-0 flex-1 text-xs"
          />
          <Button
            type="button"
            variant="ghost"
            size="icon"
            disabled={busy}
            aria-label={t("Remove")}
            onClick={() => setRows((current) => current.filter((_, i) => i !== index))}
          >
            <X className="size-4" />
          </Button>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        {rows.length < max ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => setRows((current) => [...current, { name: "", number: "" }])}
          >
            <Plus className="size-3.5" />
            {t("Add a person")}
          </Button>
        ) : null}
        {dirty ? (
          <Button type="button" size="sm" disabled={busy} onClick={() => void save()}>
            {t("Save transfer numbers")}
          </Button>
        ) : null}
      </div>
      {error ? (
        <p className="text-[11px] leading-4 text-amber-600 dark:text-amber-500">{error}</p>
      ) : null}
    </div>
  );
}

/** What the card shows once a number is answering. */
export function VoiceConnectedPanel({ conn }: { conn: ChannelConnection }) {
  const t = useT();
  // The connect handler stores the E.164 number as `externalAppId` — it is the
  // public identifier for this connection, and no credential is mirrored here.
  const number = conn.externalAppId;
  if (!number) return null;
  return (
    <div className="space-y-1">
      <p className="text-[11px] text-muted-foreground">{t("Callers reach this agent on")}</p>
      <p className="font-mono text-sm">{number}</p>
    </div>
  );
}
