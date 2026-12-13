"use client";

import { ChevronRight, Hand, Undo2 } from "lucide-react";
import * as React from "react";

import { BrowserTakeoverDialog } from "@/components/browser/browser-takeover-dialog";
import { ChatComposerContext } from "@/components/chat/chat-composer-context";
import { agentBrowserTabOnScreen, subscribeAgentBrowserTabs } from "@/components/chat/browser/agent-browsing";
import { isPlainObject } from "@/components/chat/stream-parsers";
import { Button } from "@/components/ui/button";
import type { TakeoverPageInfo } from "@/lib/browser/takeover-client";
import { composeTakeoverHandbackMessage } from "@/lib/connections/browser-takeover-message";
import { useT } from "@/lib/i18n";

/**
 * "Take control" card for the `browser_request_takeover` tool.
 *
 * The agent hit something only a person can finish — a bot check, an SMS
 * code, an authenticator code — and asked for hands. This card offers them: the button
 * opens the live view of the agent's own browser
 * (components/browser/browser-takeover-dialog.tsx), and "Hand back" there
 * sends the hand-back message as the user's next turn through the composer
 * (`composeTakeoverHandbackMessage` — the web bubble renders it back as a
 * chip), which is the "your next message tells you when" half of the tool's
 * two-turn contract.
 *
 * No server record: a takeover is a moment, not a state, and re-opening the
 * view later is always a legitimate thing to do, so after a reload the card
 * simply offers the button again.
 *
 * Where the agent's Browser tab can be seen beside the chat (the Files card
 * of a chat with this agent, in the cloud and on a person's own computer
 * alike) there is no card at all: the tab shows the agent's browser live and
 * takes the person's clicks at any time, it came to the front when the agent
 * asked (thread-activity-view.tsx, `takeoverRequestId`), and the agent's
 * reply says what to do there and to send a message when it is done. The
 * card is for where no tab can be seen: a phone, a narrow window, a group or
 * project discussion.
 */

type TakeoverRequestArgs = {
  reason: string | null;
  url: string | null;
};

function argsFromParameters(parameters: unknown): TakeoverRequestArgs | null {
  if (!isPlainObject(parameters)) return null;
  const reason = typeof parameters.reason === "string" ? parameters.reason.trim() : "";
  const url = typeof parameters.url === "string" ? parameters.url.trim() : "";
  return { reason: reason || null, url: url || null };
}

type TakeoverResult = { ok: boolean; agentSlug: string | null; url: string | null };

function resultMeta(result?: string): TakeoverResult | null {
  const text = result?.trim();
  if (!text || !text.startsWith("{")) return null;
  try {
    const parsed = JSON.parse(text) as { ok?: unknown; agent_slug?: unknown; url?: unknown };
    return {
      ok: parsed.ok === true,
      agentSlug: typeof parsed.agent_slug === "string" && parsed.agent_slug ? parsed.agent_slug : null,
      url: typeof parsed.url === "string" && parsed.url ? parsed.url : null,
    };
  } catch {
    return null;
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

export function CopilotBrowserTakeoverCard({
  parameters,
  result,
}: {
  parameters: unknown;
  result?: string;
}) {
  const t = useT();
  const sendUserMessage = React.useContext(ChatComposerContext);
  const args = React.useMemo(() => argsFromParameters(parameters), [parameters]);
  const meta = React.useMemo(() => resultMeta(result), [result]);
  const [open, setOpen] = React.useState(false);
  const [handedBack, setHandedBack] = React.useState<TakeoverPageInfo | null>(null);
  const [typeToContinue, setTypeToContinue] = React.useState(false);
  const agentSlug = meta?.agentSlug ?? null;
  const tabBeside = React.useSyncExternalStore(
    subscribeAgentBrowserTabs,
    () => (agentSlug ? agentBrowserTabOnScreen(agentSlug) : false),
    () => false,
  );

  if (!args || !meta?.ok || !agentSlug) {
    // Args still streaming/malformed, the tool not answered yet (which agent's
    // browser is not known until it is), or it refused (no chat surface) and
    // told the agent so: nothing to render.
    return null;
  }
  const site = args.url ?? meta.url ?? null;

  const onHandedBack = async (page: TakeoverPageInfo) => {
    setHandedBack(page);
    const message = composeTakeoverHandbackMessage({
      url: page.url || site || "",
      title: page.title || null,
    });
    if (sendUserMessage) {
      await sendUserMessage(message);
    } else {
      setTypeToContinue(true);
    }
  };

  // The Browser tab beside the chat is the agent's browser, shared: no card.
  // (A view already open stays, should the window grow wide under it.)
  if (tabBeside && !handedBack && !open) return null;

  if (handedBack) {
    const where = handedBack.url || site;
    return (
      <div
        data-tool-card="true"
        data-tool-name="browser_request_takeover"
        data-tool-status="handed-back"
        className="agent-os-tool-row"
      >
        <div className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-[11.5px] leading-none">
          <ChevronRight className="size-3 shrink-0 text-muted-foreground/70" />
          <Undo2 className="size-3 shrink-0 text-sky-600 dark:text-sky-400" />
          <span className="agent-os-tool-row-name shrink-0 font-medium text-foreground/80">
            {t("Browser handed back")}
          </span>
          {where ? (
            <span className="min-w-0 truncate font-mono text-[10.5px] text-muted-foreground" title={where}>
              {hostOf(where)}
            </span>
          ) : null}
          {typeToContinue ? (
            <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">
              {t("Handed back — send a message to continue.")}
            </span>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div
      data-tool-card="true"
      data-tool-name="browser_request_takeover"
      data-tool-status="pending"
      className="my-2 max-w-md overflow-hidden rounded-xl border border-sky-500/30 bg-sky-50/40 shadow-sm dark:bg-sky-500/5"
    >
      <div className="flex items-center gap-2 border-b border-sky-500/20 bg-sky-500/10 px-3 py-1.5">
        <Hand className="size-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
        <span className="shrink-0 text-xs font-medium text-sky-900 dark:text-sky-200">
          {t("The agent needs your hands on its browser")}
        </span>
        {site ? (
          <span className="min-w-0 truncate text-[10.5px] text-muted-foreground" title={site}>
            {hostOf(site)}
          </span>
        ) : null}
      </div>
      <div className="space-y-1.5 px-3 py-2.5">
        {args.reason ? <p className="text-xs leading-5">{args.reason}</p> : null}
        <p className="text-[11px] leading-4 text-muted-foreground">
          {t("You'll see the agent's live browser and can click and type in it. Finish the step, then hand it back.")}
        </p>
      </div>
      <div className="flex items-center gap-2 border-t border-sky-500/15 bg-background/40 px-3 py-1.5">
        <Button size="sm" className="h-7 gap-1.5 text-xs" onClick={() => setOpen(true)}>
          <Hand className="size-3.5" />
          {t("Take control")}
        </Button>
      </div>
      <BrowserTakeoverDialog
        agentSlug={agentSlug}
        reason={args.reason}
        startUrl={site}
        open={open}
        onOpenChange={setOpen}
        onHandedBack={(page) => void onHandedBack(page)}
      />
    </div>
  );
}
