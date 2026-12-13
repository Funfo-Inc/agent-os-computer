"use client";

import { ExternalLink, Lock } from "lucide-react";

import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * The `reply_buttons` tool call as it appears in a channel conversation the
 * web app mirrors: the same link buttons the agent put under its reply in
 * Lark/Slack/Teams, drawn from the call's arguments.
 *
 * A private call (a link only the sender should see, sent to their DM) shows
 * that it was sent and nothing else — the people reading the mirrored thread
 * here are not that sender.
 */
export function ReplyButtonsCard({ parameters, className }: { parameters: unknown; className?: string }) {
  const t = useT();
  const params = parameters && typeof parameters === "object" ? (parameters as Record<string, unknown>) : {};
  const buttons = (Array.isArray(params.buttons) ? params.buttons : []).flatMap((raw) => {
    const b = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
    const label = typeof b.label === "string" ? b.label.trim() : "";
    const url = safeHttpUrl(b.url);
    return label && url ? [{ label, url }] : [];
  });
  if (buttons.length === 0) return null;
  if (params.private === true) {
    return (
      <p className={cn("my-2 inline-flex items-center gap-1.5 text-xs text-muted-foreground", className)}>
        <Lock className="size-3.5" />
        {t("Links sent privately to the sender")}
      </p>
    );
  }
  return (
    <div className={cn("my-2 flex flex-wrap items-center gap-2", className)}>
      {buttons.map((b, i) => (
        <a
          key={`${i}:${b.url}`}
          href={b.url}
          target="_blank"
          rel="noreferrer noopener"
          title={b.url}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
            i === 0
              ? "agent-os-primary-button"
              : "border bg-background text-foreground hover:bg-muted",
          )}
        >
          <ExternalLink className="size-3.5" />
          {b.label}
        </a>
      ))}
    </div>
  );
}

/** Stored tool args are untrusted: only plain http(s) links become anchors. */
function safeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}
