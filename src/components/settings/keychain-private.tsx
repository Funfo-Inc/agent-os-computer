"use client";

import { Check, ExternalLink, Loader2, MessageSquare, Pencil, Trash2 } from "lucide-react";
import * as React from "react";

import {
  DetailRow,
  KeyProviderIcon,
} from "@/components/settings/runtime-secrets";
import { chatAudienceLabel } from "@/components/settings/keychain-shared-access";
import { SettingsSelect } from "@/components/settings/settings-page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { channelPlatformLabel } from "@/lib/chat/channel-platform";
import {
  OWN_KEY_PROVIDERS,
  type ChatAudience,
  type OwnKeyLane,
} from "@/lib/connections/shared-key-catalog";
import { useT } from "@/lib/i18n";

/**
 * Keychain → Private: what belongs to one agent you own, beyond website sign-ins
 * (those keep their own components in workspace-keychain.tsx). Like sign-ins, the
 * server only ever lists the caller's own agents.
 */

export type KeychainAgentKey = {
  lane: OwnKeyLane;
  provider: string;
  agentSlug: string;
  agentName: string | null;
  hint: string;
  updatedAt: string | null;
};

export type KeychainChannel = {
  platform: string;
  label: string | null;
  status: string;
  agentSlug: string;
  agentName: string | null;
  updatedAt: string | null;
};

type Field = { name: string; label: string; secret: boolean; optional?: boolean };

/** What each lane's connect route takes (src/lib/connections/handlers.ts). */
function laneFields(lane: OwnKeyLane, t: ReturnType<typeof useT>): Field[] {
  switch (lane) {
    case "aws":
      return [
        { name: "accessKeyId", label: t("Access key ID"), secret: false },
        { name: "secretAccessKey", label: t("Secret access key"), secret: true },
        { name: "region", label: t("Default region (optional, e.g. us-east-1)"), secret: false, optional: true },
      ];
    case "salesforce":
      return [{ name: "authUrl", label: t("Auth URL (force://…)"), secret: true }];
    case "exa":
      return [{ name: "apiKey", label: t("API key"), secret: true }];
    case "supabase":
    case "vercel":
    case "cloudflare":
      return [{ name: "token", label: t("Token"), secret: true }];
  }
}

function secretKeyForLane(lane: OwnKeyLane): string {
  return OWN_KEY_PROVIDERS.find((entry) => entry.lane === lane)?.secretKey ?? "";
}

/** Who sees this and who can use it. Private means private to the agent, not the person. */
function PrivacyRows({
  agentName,
  audience,
  ownerName,
}: {
  agentName: string;
  audience: ChatAudience | null;
  ownerName: string;
}) {
  const t = useT();
  return (
    <dl className="space-y-3 rounded-lg border bg-muted/20 p-3">
      <DetailRow label={t("Who sees it")}>
        <span className="text-xs">
          {audience?.kind === "everyone"
            ? t("Here, only you. Anyone on this agent computer can see it's connected on its page, and owners and admins can replace it.")
            : audience?.kind === "some"
              ? t("Here, only you. The people this agent is shared with can see it's connected on its page.")
              : t("Only you. Owners and admins can't.")}
        </span>
      </DetailRow>
      <DetailRow label={t("Who can use it")}>
        <span className="text-xs">
          {audience
            ? t("Anyone who can chat with {agent}: {audience}", {
                agent: agentName,
                audience: chatAudienceLabel(audience, ownerName, t),
              })
            : t("Anyone who can chat with {agent}", { agent: agentName })}
        </span>
      </DetailRow>
    </dl>
  );
}

export function AgentKeyDetail({
  item,
  audience,
  busy,
  error,
  onEdit,
  onRemove,
}: {
  item: KeychainAgentKey;
  audience: ChatAudience | null;
  busy: boolean;
  error: string | null;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const t = useT();
  const agentName = item.agentName ?? item.agentSlug;
  const server = item.lane === "exa";
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <KeyProviderIcon secretKey={secretKeyForLane(item.lane)} />
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold tracking-tight">{item.provider}</h2>
            <p className="text-[11px] text-muted-foreground">{t("Private to {name}", { name: agentName })}</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={onEdit} disabled={busy}>
            <Pencil className="size-3" />
            {t("Update")}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className="h-7 gap-1 text-xs text-muted-foreground hover:text-rose-600 dark:hover:text-rose-400"
            onClick={onRemove}
            disabled={busy}
          >
            {busy ? <Loader2 className="size-3 animate-spin" /> : <Trash2 className="size-3" />}
            {t("Remove")}
          </Button>
        </div>
      </div>

      <dl className="space-y-3 rounded-lg border bg-muted/20 p-3">
        <DetailRow label={item.lane === "aws" ? t("Access key ID") : t("Key")}>
          <span className="font-mono text-xs text-muted-foreground">{item.hint || "••••••••"}</span>
        </DetailRow>
        <DetailRow label={t("Updated")}>
          <span className="text-xs text-muted-foreground">
            {item.updatedAt ? new Date(item.updatedAt).toLocaleString() : "—"}
          </span>
        </DetailRow>
      </dl>
      <PrivacyRows agentName={agentName} audience={audience} ownerName={t("You")} />
      <p className="text-[11px] leading-4 text-muted-foreground">
        {server
          ? t("{agent} uses this instead of any shared {provider} key. Its commands never see it.", { agent: agentName, provider: item.provider })
          : t("{agent} uses this instead of any shared {provider} key. Its commands can read it, so anyone who can chat with {agent} could get it.", { agent: agentName, provider: item.provider })}
      </p>
      {error ? <p role="alert" className="text-[11px] text-rose-700 dark:text-rose-300">{error}</p> : null}
    </div>
  );
}

export function ChannelDetail({
  channel,
  audience,
  channelsHref,
}: {
  channel: KeychainChannel;
  audience: ChatAudience | null;
  channelsHref: string;
}) {
  const t = useT();
  const agentName = channel.agentName ?? channel.agentSlug;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border bg-background">
            <MessageSquare className="size-5 text-muted-foreground" />
          </div>
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold tracking-tight">{channelPlatformLabel(channel.platform)}</h2>
            <p className="text-[11px] text-muted-foreground">{t("Private to {name}", { name: agentName })}</p>
          </div>
        </div>
        <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" nativeButton={false} render={<a href={channelsHref} />}>
          {t("Open Channels tab")}
          <ExternalLink className="size-3" />
        </Button>
      </div>
      <dl className="space-y-3 rounded-lg border bg-muted/20 p-3">
        {channel.label ? (
          <DetailRow label={t("Connected as")}>
            <span className="break-all font-mono text-xs">{channel.label}</span>
          </DetailRow>
        ) : null}
        <DetailRow label={t("Updated")}>
          <span className="text-xs text-muted-foreground">
            {channel.updatedAt ? new Date(channel.updatedAt).toLocaleString() : "—"}
          </span>
        </DetailRow>
      </dl>
      <PrivacyRows agentName={agentName} audience={audience} ownerName={t("You")} />
      <p className="text-[11px] leading-4 text-muted-foreground">
        {t("Change this on the agent's Channels tab: connecting also sets up the link with the channel.")}
      </p>
    </div>
  );
}

/** Add or replace an agent's own key, through the same lane its page's card uses. */
export function AgentKeyForm({
  agents,
  editing,
  leading,
  busy,
  error,
  onCancel,
  onSave,
}: {
  agents: Array<{ slug: string; name: string }>;
  editing: KeychainAgentKey | null;
  /** Rendered under the heading: the add form's type chooser. */
  leading?: React.ReactNode;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onSave: (lane: OwnKeyLane, agentSlug: string, fields: Record<string, string>) => Promise<void>;
}) {
  const t = useT();
  const [agentSlug, setAgentSlug] = React.useState(editing?.agentSlug ?? agents[0]?.slug ?? "");
  const [lane, setLane] = React.useState<OwnKeyLane>(editing?.lane ?? OWN_KEY_PROVIDERS[0].lane);
  const [values, setValues] = React.useState<Record<string, string>>({});
  const fields = laneFields(lane, t);
  const ready =
    Boolean(agentSlug) && fields.every((field) => field.optional || values[field.name]?.trim());
  const agentName =
    agents.find((agent) => agent.slug === agentSlug)?.name ?? editing?.agentName ?? agentSlug;

  const submit = async () => {
    if (!ready) return;
    await onSave(lane, agentSlug, values);
    // Regardless of outcome, no live secret stays in the DOM.
    setValues({});
  };

  return (
    <div className="flex max-w-3xl flex-col gap-5">
      <h2 className="text-sm font-semibold tracking-tight">
        {editing ? t("Update {provider} key", { provider: editing.provider }) : t("Add something private")}
      </h2>
      <div className="grid gap-5 xl:grid-cols-2">
        {leading}
        {editing ? null : (
          <>
            <label className="block space-y-2">
              <span className="block text-sm font-medium">{t("Agent")}</span>
              <SettingsSelect
                id="keychain-key-agent"
                label={t("Agent")}
                value={agentSlug}
                className="@md/agent:w-full"
                onValueChange={setAgentSlug}
                options={agents.map((agent) => ({ value: agent.slug, label: agent.name }))}
              />
            </label>
            <label className="block space-y-2">
              <span className="block text-sm font-medium">{t("Provider")}</span>
              <SettingsSelect
                id="keychain-key-provider"
                label={t("Provider")}
                value={lane}
                className="@md/agent:w-full"
                onValueChange={(next) => {
                  setLane(next as OwnKeyLane);
                  setValues({});
                }}
                options={OWN_KEY_PROVIDERS.map((entry) => ({ value: entry.lane, label: entry.provider }))}
              />
            </label>
          </>
        )}
        {fields.map((field) => (
          <label key={field.name} className="block space-y-2">
            <span className="text-sm font-medium">{field.label}</span>
            <Input
              value={values[field.name] ?? ""}
              onChange={(e) => setValues((current) => ({ ...current, [field.name]: e.target.value }))}
              type={field.secret ? "password" : "text"}
              autoComplete={field.secret ? "new-password" : "off"}
              className="h-9 font-mono text-sm"
            />
          </label>
        ))}
      </div>
      {agentName ? (
        <p className="text-[11px] leading-4 text-muted-foreground">
          {t("Only {agent} can use this, and only you see it here. Anyone who can chat with {agent} can ask it to.", { agent: agentName })}
        </p>
      ) : null}
      {error ? <p role="alert" className="text-[11px] text-rose-700 dark:text-rose-300">{error}</p> : null}
      <div className="flex items-center gap-2">
        <Button size="sm" className="gap-1.5" disabled={busy || !ready} onClick={() => void submit()}>
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
          {busy ? t("Saving…") : t("Save")}
        </Button>
        <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy}>
          {t("Cancel")}
        </Button>
      </div>
    </div>
  );
}
