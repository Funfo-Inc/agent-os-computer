import { notFound } from "next/navigation";

import { ChatActivityPreview } from "./preview";

export const metadata = { title: "Chat activity preview" };

export default async function ChatActivityPreviewPage({ searchParams }: { searchParams: Promise<{ scenario?: string }> }) {
  if (process.env.NODE_ENV !== "development") notFound();
  const { scenario } = await searchParams;
  // `?scenario=codex-live` or `claude-live`: a coding run replayed in the card chat uses.
  // `claude-expired`: that run finished, and its live steps are gone.
  const expired = scenario === "claude-expired";
  const live = scenario === "claude-live" || expired ? "claude" : scenario === "codex-live" ? "codex" : null;
  return <ChatActivityPreview initialWait={scenario === "waiting" || Boolean(live)} finished={scenario === "finished" || expired} live={live} expired={expired} />;
}
