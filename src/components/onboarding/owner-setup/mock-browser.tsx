"use client";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowDown, Check, Copy, Globe } from "lucide-react";
import * as React from "react";

import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type Phase = "signin" | "callback" | "copied";
const ORDER: Phase[] = ["signin", "callback", "copied"];

const ADDRESS: Record<Phase, { host: string; query?: string }> = {
  signin: { host: "auth.openai.com/authorize" },
  callback: { host: "localhost:1455/auth/callback", query: "?code=B7f2x9…" },
  copied: { host: "localhost:1455/auth/callback", query: "?code=B7f2x9…" },
};

/**
 * Decorative, animated "browser" that teaches the ChatGPT (Codex) connect
 * copy-URL flow: sign in → land on a localhost page that won't load → copy the
 * URL → paste it back. Purely illustrative — it issues no requests.
 *
 * `autoplay` cycles through the phases as a looping demo. Pass a fixed `phase`
 * to freeze it (e.g. on the callback step while the user pastes for real).
 */
export function MockBrowser({
  autoplay = false,
  phase,
  className,
}: {
  autoplay?: boolean;
  phase?: Phase;
  className?: string;
}) {
  const t = useT();
  const reduce = useReducedMotion();
  const [auto, setAuto] = React.useState<Phase>("signin");

  React.useEffect(() => {
    if (!autoplay || reduce) return;
    const id = setInterval(() => {
      setAuto((prev) => ORDER[(ORDER.indexOf(prev) + 1) % ORDER.length]!);
    }, 1900);
    return () => clearInterval(id);
  }, [autoplay, reduce]);

  const active: Phase = phase ?? (reduce ? "callback" : auto);
  const addr = ADDRESS[active];

  return (
    <div
      className={cn(
        "overflow-hidden rounded-lg border bg-muted/30 shadow-sm",
        className,
      )}
    >
      {/* Chrome: traffic lights + address bar */}
      <div className="flex items-center gap-2 border-b bg-background/70 px-2.5 py-1.5">
        <div className="flex gap-1" aria-hidden>
          <span className="size-2 rounded-full bg-rose-400/70" />
          <span className="size-2 rounded-full bg-amber-400/70" />
          <span className="size-2 rounded-full bg-emerald-400/70" />
        </div>
        <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md border bg-muted/50 px-2 py-1">
          <Globe className="size-3 shrink-0 text-muted-foreground" />
          <div className="min-w-0 truncate font-mono text-[10px] leading-none">
            {addr.query ? (
              // Highlight the WHOLE address — users must copy the entire URL,
              // not just the ?code= part (the backend validates state too).
              <span className="rounded-sm bg-primary/15 px-0.5 text-primary">
                {`http://${addr.host}${addr.query}`}
              </span>
            ) : (
              <span className="text-muted-foreground">{addr.host}</span>
            )}
          </div>
          {active !== "signin" ? (
            <motion.span
              key={active}
              initial={reduce ? false : { scale: 0.6, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              className={cn(
                "ml-auto inline-flex shrink-0 items-center gap-0.5 rounded px-1 py-0.5 text-[9px] font-medium",
                active === "copied"
                  ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                  : "bg-muted text-muted-foreground",
              )}
            >
              {active === "copied" ? (
                <>
                  <Check className="size-2.5" />
                  {t("Copied!")}
                </>
              ) : (
                <>
                  <Copy className="size-2.5" />
                  {t("Copy")}
                </>
              )}
            </motion.span>
          ) : null}
        </div>
      </div>

      {/* Body */}
      <div className="relative flex h-28 items-center justify-center px-4 text-center">
        <AnimatePresence mode="wait">
          <motion.div
            key={active}
            initial={reduce ? false : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduce ? undefined : { opacity: 0, y: -6 }}
            transition={{ duration: 0.25 }}
            className="flex flex-col items-center gap-2"
          >
            {active === "signin" ? (
              <>
                <div className="flex size-8 items-center justify-center rounded-full bg-foreground text-background text-xs font-bold">
                  ⌬
                </div>
                <div className="text-xs font-medium">{t("Sign in to ChatGPT")}</div>
                <div className="rounded-full bg-foreground px-3 py-1 text-[10px] font-medium text-background">
                  {t("Continue")}
                </div>
              </>
            ) : null}

            {active === "callback" ? (
              // Mirror the runtime's real Chromium error page so users recognise
              // it as "expected". The browser strings (Connection Failed /
              // ERR_CONNECTION_REFUSED / Show Details / Restart Browser) render in
              // English in the actual browser regardless of locale, so they are
              // intentionally NOT translated — only our own reassurance caption is.
              <div className="flex flex-col items-center gap-1">
                <Globe className="size-6 text-muted-foreground" strokeWidth={1.5} />
                <div className="text-xs font-medium">Connection Failed</div>
                <div className="font-mono text-[9px] text-muted-foreground">
                  ERR_CONNECTION_REFUSED ·{" "}
                  <span className="underline">Show Details</span>
                </div>
                <span className="rounded-md border px-2 py-0.5 text-[9px] font-medium text-foreground/80">
                  Restart Browser
                </span>
                <div className="mt-0.5 text-[10px] text-muted-foreground">
                  {t("That's expected — copy the whole address above.")}
                </div>
              </div>
            ) : null}

            {active === "copied" ? (
              <>
                <motion.div
                  initial={reduce ? false : { scale: 0.7 }}
                  animate={{ scale: 1 }}
                  className="flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400"
                >
                  <Check className="size-3" />
                  {t("URL copied")}
                </motion.div>
                <ArrowDown className="size-4 text-muted-foreground" />
                <div className="text-[10px] text-muted-foreground">{t("Paste it below")}</div>
              </>
            ) : null}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}
