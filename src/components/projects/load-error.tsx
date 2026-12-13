"use client";

import * as React from "react";
import { AlertTriangle, Lock } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n";

/**
 * Shared "runtime-backed content failed to load" pane. Distinguishes a real
 * fetch failure from an empty state — before this, a failed tree read rendered
 * "No pages or tables yet." and a failed rows read "This table has no rows
 * yet.", which lies to the user. Keeps the technical message small (it's a
 * proxied runtime error, useful for support) with a Retry that refetches.
 */
export function LoadErrorPane({
  message,
  onRetry,
  className,
}: {
  message?: string | null;
  onRetry: () => void;
  className?: string;
}): React.ReactElement {
  const t = useT();
  return (
    <div className={className ?? "flex flex-col items-start gap-2 p-6"}>
      <div className="flex items-center gap-2 text-sm font-medium">
        <AlertTriangle className="size-4 text-destructive" />
        {t("Couldn't load this content.")}
      </div>
      {message && <p className="max-w-md text-xs text-muted-foreground">{message}</p>}
      <Button size="sm" variant="outline" onClick={onRetry}>
        {t("Retry")}
      </Button>
    </div>
  );
}

/**
 * The closed door for a Project the caller isn't a member of (§5). Reached by
 * deep link — the listings no longer offer one — so it explains what to do
 * rather than reading as a failure, and says nothing about the Project beyond
 * the fact that this URL isn't theirs.
 */
export function ProjectAccessDeniedPane({
  onBack,
}: {
  onBack?: () => void;
}): React.ReactElement {
  const t = useT();
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-10 text-center">
      <span className="flex size-10 items-center justify-center rounded-full bg-muted">
        <Lock className="size-5 text-muted-foreground" />
      </span>
      <div className="space-y-1">
        <p className="text-sm font-medium">{t("You don't have access to this project.")}</p>
        <p className="max-w-sm text-xs text-muted-foreground">
          {t("Ask a project owner to add you as a member.")}
        </p>
      </div>
      {onBack && (
        <Button size="sm" variant="outline" onClick={onBack}>
          {t("All projects")}
        </Button>
      )}
    </div>
  );
}
