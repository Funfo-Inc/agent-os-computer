"use client";

import * as React from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import type { LiveBrowserSurfaceHandle } from "@/components/browser/live-browser-surface";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { addressOnThisComputer, programsForAgent, type PreviewProgram } from "@/lib/local/preview-programs";
import { isLocalEdition } from "@/lib/local-edition";
import { cn } from "@/lib/utils";

import { AgentBrowserBody, AgentBrowserControls } from "./chat-agent-browser";
import { RunningServersButton } from "./chat-running-servers";
import { agentServersKey, LOCAL_PREVIEW_KEY, readAgentServers, readLocalPreview } from "./local-preview-query";
import { useAgentBrowser } from "./use-agent-browser";

/** Often enough that a server an agent just started is offered soon. */
const LOOK_MS = 4_000;
/**
 * In the cloud each look goes through the web app to the agent computer:
 * less often. A server shows within this long of starting.
 */
const CLOUD_LOOK_MS = 15_000;

/**
 * The Browser tab of a chat's Files card: the agent's own browser, live, and
 * shared.
 *
 * Every agent that browses drives a Chromium inside the agent computer, the
 * same way in the cloud and on a person's own computer. This tab shows that
 * browser while the agent works in this chat (use-agent-browser.ts): the page
 * it has open, as a picture the agent computer streams, sharp at the size the
 * card draws it. The person clicks, scrolls and types in it whenever they
 * like, for a sign-in, a step the agent cannot do, or just to look around,
 * and the agent goes on working: there is no button to take the browser and
 * none to give it back. The agent is told when the person touched the page.
 *
 * Beside the address, always in view while any runs, is a button with how
 * many servers are running now that this browser can open, and a menu of
 * them, each with a Stop (chat-running-servers.tsx). A server has no time
 * limit, so it must never be running unseen.
 *
 * It is the one browser of the tab on purpose. A page on the person's own
 * computer is a different thing (other sign-ins, nothing the agent sees), and
 * two browsers side by side in one tab asked people to know which was which.
 * For that page there is a button: it opens the address the agent is at in
 * the computer's own browser, where a server an agent runs answers too
 * (src/lib/local/preview-programs.ts).
 *
 * In the cloud too, for an agent that has a browser. There the view shows
 * the same browser, a little less sharp and a little slower (the picture
 * crosses the internet). The servers listed are the ones the agent's browser
 * opens in this chat (`/api/agents/<agent>/servers`), read only while the
 * live view is connected: that says the computer is up, so reading the list
 * costs no check of whether it sleeps. The button for a real page opens the
 * address the agent is at, when it is a public one, in the person's own
 * browser, with their own sign-ins: `localhost` there is the agent
 * computer's, which the person's computer cannot reach.
 */
export function ChatBrowserTab({
  active,
  hidden = false,
  agentSlug,
  threadId = null,
}: {
  active: boolean;
  hidden?: boolean;
  /** The agent this chat is with. */
  agentSlug: string;
  /** This chat: the agent has its own tabs for each. */
  threadId?: string | null;
}) {
  const surface = React.useRef<LiveBrowserSurfaceHandle | null>(null);
  const agent = useAgentBrowser({ agentSlug, threadId, enabled: active, surface });
  const queryClient = useQueryClient();
  const apiFetch = useWorkspaceApi();
  const local = isLocalEdition();
  // In the cloud: only while the live view is connected (see above), and only for a chat that has started.
  const cloudLooks = !local && agent.live && Boolean(threadId);
  const serversKey = local ? LOCAL_PREVIEW_KEY : agentServersKey(agentSlug, threadId);

  // The servers agents are running now: what the button beside the address
  // lists, and on the Mac, where each answers on this computer.
  const { data } = useQuery({
    queryKey: serversKey,
    enabled: active && (local || cloudLooks),
    queryFn: ({ signal }) =>
      local ? readLocalPreview(signal) : readAgentServers(apiFetch, agentSlug, threadId ?? "", signal),
    refetchInterval: (query) => (query.state.data?.supported === false ? false : local ? LOOK_MS : CLOUD_LOOK_MS),
    retry: false,
  });
  /** Stop on a row: on the Mac the app's own list, in the cloud this chat's. */
  const stopVia = React.useCallback(
    (program: PreviewProgram) =>
      local
        ? fetch("/api/local/preview/stop", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ port: program.port, agentSlug: program.agentSlug, onMac: program.onMac === true }),
          })
        : apiFetch(`/api/agents/${encodeURIComponent(agentSlug)}/servers/stop`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ port: program.port, thread: threadId, live: agent.live }),
          }),
    [local, apiFetch, agentSlug, threadId, agent.live],
  );
  const programs = React.useMemo(
    // In the cloud the list is already this chat's; asleep (no live view), nothing runs.
    () => (data?.supported && (local || agent.live) ? programsForAgent(data.programs, agentSlug) : []),
    [data, agentSlug, local, agent.live],
  );

  return (
    // Kept in the page while another tab shows, so the address being typed is still here on the way back.
    <div className={cn("min-h-0 flex-1 flex-col", hidden ? "hidden" : "flex")}>
      <div className="flex shrink-0 items-center gap-0.5 border-b px-1.5 py-1.5">
        <AgentBrowserControls
          agent={agent}
          surface={surface}
          outside={local ? addressOnThisComputer(agent.page.url, programs) : publicAddress(agent.page.url)}
          servers={
            <RunningServersButton
              programs={programs}
              agentSlug={agentSlug}
              threadId={threadId}
              pageUrl={agent.page.url}
              canOpen={agent.hands && (agent.phase === "live" || agent.phase === "closed")}
              onOpen={(address) => {
                agent.go(address);
                surface.current?.focus();
              }}
              stopVia={stopVia}
              onStopped={() => void queryClient.invalidateQueries({ queryKey: serversKey })}
            />
          }
        />
      </div>
      <AgentBrowserBody agent={agent} surface={surface} agentSlug={agentSlug} />
    </div>
  );
}

/**
 * The agent's address as the person's own browser can open it, from the
 * cloud: a public web page. `localhost` there is the agent computer's own,
 * which the person's computer cannot reach.
 */
export function publicAddress(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const host = parsed.hostname.replace(/^\[|\]$/g, "");
  if (host === "localhost" || host.endsWith(".localhost") || host === "::1" || host === "0.0.0.0" || /^127\./.test(host)) {
    return null;
  }
  return parsed.href;
}
