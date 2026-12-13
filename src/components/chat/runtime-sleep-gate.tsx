"use client";

import { Loader2, Moon } from "lucide-react";
import * as React from "react";

import { useRuntimeSleeping } from "@/components/chat/runtime-sleep-context";
import { Button } from "@/components/ui/button";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";

/**
 * Non-blocking "your runtime is asleep" notice for the workspace, rendered
 * INLINE in the shell's breadcrumb header row (a dedicated banner bar cost a
 * full row of vertical space): moon icon, a truncating one-line explanation,
 * and the Wake button. While asleep the shell hides the breadcrumb and search
 * box (HiddenWhileAsleep), so this notice owns the whole row and the message
 * shows at every breakpoint. The workspace stays usable while asleep —
 * browsing works, and sending a message wakes the runtime on its own. No-op
 * when scale-to-zero is disabled or the runtime is already awake.
 */
export function RuntimeSleepGate() {
  const t = useT();
  // Route through the workspace-scoped proxy (/api/w/<slug>/...) so the server
  // resolves the runtime from the workspace in the URL — the one the user is
  // actually viewing — instead of the ambient `active_workspace_id` cookie,
  // which can lag the URL and wake/poll the WRONG tenant's runtime.
  const apiFetch = useWorkspaceApi();
  // Sleep state comes from the shared poll (RuntimeSleepProvider) so the banner
  // and the sidebar agent list stay in sync off a single /api/runtime/status read.
  const { sleeping, starting, watchWake } = useRuntimeSleeping();
  const [waking, setWaking] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const wake = React.useCallback(async () => {
    setWaking(true);
    setError(null);
    watchWake();
    try {
      const res = await apiFetch("/api/runtime/wake", { method: "POST", cache: "no-store" });
      const data = (await res.json().catch(() => ({}))) as { ready?: boolean; error?: string };
      if (res.ok && data.ready) {
        // The chat/agent hooks, the query cache, and the CopilotKit stream were
        // initialized (and failed) while the runtime was asleep — flipping the
        // banner off alone leaves them stale. Reload to re-initialize everything
        // against the awake runtime. Keep the spinner up until navigation takes over.
        window.location.reload();
        return;
      }
      setError(data.error ?? t("Could not wake the agent computer. Please try again."));
      setWaking(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setWaking(false);
    }
  }, [apiFetch, t, watchWake]);

  // Mid-wake boot window (a wake started here, from chat, or from another
  // tab): show quiet progress instead of vanishing — the runtime isn't
  // serving yet, and there's nothing to click.
  if (!sleeping && starting) {
    return (
      <div className="ml-auto flex min-w-0 shrink items-center gap-2 pl-2">
        <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" />
        <p className="hidden min-w-0 truncate text-xs text-muted-foreground lg:block">
          {t("Agent computer starting…")}
        </p>
      </div>
    );
  }

  if (!sleeping) return null;

  const message = t(
    "This agent computer auto-sleeps after 30 minutes of inactivity. Wake it to use your agents — this takes about a minute.",
  );

  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      <Moon className="size-3.5 shrink-0 text-muted-foreground" />
      <p
        className="line-clamp-2 min-w-0 flex-1 text-xs leading-4 text-muted-foreground"
        title={error ?? message}
      >
        {error ? <span className="text-destructive">{error}</span> : message}
      </p>
      <Button
        size="sm"
        variant="outline"
        onClick={() => void wake()}
        disabled={waking}
        className="h-7 shrink-0 gap-1.5"
      >
        {waking ? <Loader2 className="size-3.5 animate-spin" /> : null}
        {waking ? t("Waking…") : t("Wake agent computer")}
      </Button>
    </div>
  );
}
