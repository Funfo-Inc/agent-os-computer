"use client";

import { ExternalLink, Loader2, Mail } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { PublicExposure } from "@/lib/channels/public-exposure";
import { useT } from "@/lib/i18n";
import { PublicExposureWarning } from "./public-exposure-warning";
import type { ChannelConnection } from "./use-agent-channels";

export type EmailCredentials = { apiKey: string; inbox: string };

/**
 * Inline connect form for email. The inbox comes from AgentMail (BYO account):
 * the operator pastes an API key and the inbox address, and the agent computer
 * registers its own webhook, so there's nothing to paste back.
 */
export function EmailConnectForm({
  busy,
  exposure,
  onSubmit,
  onCancel,
}: {
  busy: boolean;
  /** What a stranger would reach on this agent, named under the general caution. */
  exposure?: PublicExposure | null;
  onSubmit: (credentials: EmailCredentials) => void;
  onCancel: () => void;
}) {
  const t = useT();
  const [apiKey, setApiKey] = React.useState("");
  const [inbox, setInbox] = React.useState("");
  const canSubmit = apiKey.trim().length > 0 && inbox.trim().length > 0;

  return (
    <div className="space-y-3 rounded-md border bg-muted/30 p-3">
      <ol className="list-decimal space-y-1 pl-4 text-[11px] leading-4 text-muted-foreground">
        <li>
          {t("Create an AgentMail account, then create an inbox for this agent. AgentMail hosts the address and delivers its mail.")}{" "}
          <a
            href="https://console.agentmail.to"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-0.5 underline underline-offset-2 hover:text-foreground"
          >
            {t("Open AgentMail")}
            <ExternalLink className="size-3" />
          </a>
        </li>
        <li>{t("Paste an API key and the inbox address below. Agent OS registers this agent with AgentMail for you.")}</li>
      </ol>
      <div className="space-y-1.5">
        <label htmlFor="email-api-key" className="text-[11px] font-medium">{t("AgentMail API key")}</label>
        <Input
          id="email-api-key"
          type="password"
          autoComplete="off"
          value={apiKey}
          onChange={(event) => setApiKey(event.target.value)}
          placeholder="am_…"
        />
      </div>
      <div className="space-y-1.5">
        <label htmlFor="email-inbox" className="text-[11px] font-medium">{t("Inbox address")}</label>
        <Input
          id="email-inbox"
          type="email"
          autoComplete="off"
          value={inbox}
          onChange={(event) => setInbox(event.target.value)}
          placeholder="agent@example.com"
        />
      </div>
      <p className="text-[11px] leading-4 text-muted-foreground">
        {t("Anyone who has this address can write to this agent, and it answers them. Connect it to an agent built for that, not one with access to your team's work.")}
      </p>
      <PublicExposureWarning exposure={exposure} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={busy || !canSubmit} onClick={() => onSubmit({ apiKey: apiKey.trim(), inbox: inbox.trim() })}>
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
          {t("Connect")}
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onCancel}>
          {t("Cancel")}
        </Button>
      </div>
    </div>
  );
}

/** The connected card: the address, and what it does and doesn't do. */
export function EmailConnectedPanel({ conn, exposure }: { conn: ChannelConnection; exposure?: PublicExposure | null }) {
  const t = useT();
  return (
    <div className="space-y-1.5 rounded-md border bg-muted/30 p-3 text-xs">
      <p className="flex items-center gap-1.5 font-medium">
        <Mail className="size-3.5" aria-hidden="true" />
        {conn.externalAppId}
      </p>
      <p className="text-[11px] leading-4 text-muted-foreground">
        {t("Anyone can write to this address. The agent only replies to whoever wrote, and it doesn't answer automated mail, out-of-office messages or obvious junk. One person can draw about 10 replies an hour, and fewer if their address can't be verified.")}
      </p>
      <PublicExposureWarning exposure={exposure} />
    </div>
  );
}
