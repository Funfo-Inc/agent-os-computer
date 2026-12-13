"use client";

import { useQuery } from "@tanstack/react-query";
import * as React from "react";

import { useT } from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";
import {
  memoryText,
  programKey,
  programLabel,
  programsByChat,
  runningFor,
  type PreviewProgram,
} from "@/lib/local/preview-programs";

import { runningForText } from "./browser/chat-running-servers";
import { LOCAL_PREVIEW_KEY, readLocalPreview } from "./browser/local-preview-query";

/** Slower than the Browser tab's look: the list only marks which chats have one. */
const LIST_LOOK_MS = 15_000;
/** How often the running time in a mark's hover text is worked out again. */
const CLOCK_MS = 30_000;
/** More than this in one chat is "+N". */
const SHOWN = 2;
const NONE: ReadonlyMap<string, PreviewProgram[]> = new Map();

/**
 * The dev servers running now, by the chat they belong to (`programChat`):
 * a server a chat's work left going is marked on that chat in the list, so
 * it is found without opening each chat's Browser tab. The Mac app only;
 * the same answer the Browser tab reads (local-preview-query.ts).
 */
export function useChatServers(): ReadonlyMap<string, PreviewProgram[]> {
  const { data } = useQuery({
    queryKey: LOCAL_PREVIEW_KEY,
    enabled: isLocalEdition(),
    queryFn: ({ signal }) => readLocalPreview(signal),
    refetchInterval: (query) => (query.state.data?.supported === false ? false : LIST_LOOK_MS),
    retry: false,
  });
  return React.useMemo(() => (data?.supported ? programsByChat(data.programs) : NONE), [data]);
}

/**
 * A chat's running servers in its row of the list: a green dot and the
 * address, with the tool and how long it has run on hover. Open and Stop
 * stay in the chat's Browser tab.
 */
export function ChatThreadServers({ servers }: { servers: PreviewProgram[] }) {
  const t = useT();
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    const clock = window.setInterval(() => setNow(Date.now()), CLOCK_MS);
    return () => window.clearInterval(clock);
  }, []);
  const rest = servers.slice(SHOWN);
  const describe = (program: PreviewProgram) => {
    const memory = memoryText(program.memoryBytes);
    return [
      t("Dev server"),
      programLabel(program),
      runningForText(runningFor(program.startedAt, now), t),
      memory ? t("{size} memory", { size: memory }) : null,
      `localhost:${program.port}`,
    ]
      .filter(Boolean)
      .join(" · ");
  };
  return (
    <>
      {servers.slice(0, SHOWN).map((program) => (
        <span
          key={programKey(program)}
          data-server-port={program.port}
          className="inline-flex min-w-0 shrink-0 items-center gap-1 tabular-nums"
          title={describe(program)}
        >
          <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-emerald-500" />
          <span className="sr-only">{t("Dev server")} </span>
          localhost:{program.port}
        </span>
      ))}
      {rest.length > 0 ? (
        <span className="shrink-0 tabular-nums" title={rest.map(describe).join("\n")}>
          +{rest.length}
        </span>
      ) : null}
    </>
  );
}
