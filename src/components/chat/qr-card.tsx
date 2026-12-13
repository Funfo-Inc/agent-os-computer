"use client";

import { Check, Copy, ExternalLink } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import * as React from "react";

import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** Small icon button that copies `value` and flips to a check for ~1.5s. */
function CopyIconButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = React.useState(false);
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(
    () => () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    },
    [],
  );
  const copy = React.useCallback(async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 1500);
    } catch (error) {
      console.error("Failed to copy QR value:", error);
    }
  }, [value]);
  return (
    <button
      type="button"
      onClick={() => void copy()}
      aria-label={label}
      title={label}
      className="inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
    >
      {copied ? (
        <Check className="size-3.5 text-emerald-500" />
      ) : (
        <Copy className="size-3.5" />
      )}
    </button>
  );
}

/**
 * QR + verification code + open-link action for an authorization URL. Generated
 * entirely client-side — verification links carry a live `user_code`/`flow_id`,
 * so the URL must never be handed to an external QR-image service. Shared by the
 * Lark auth-setup card and the generic `show_qr` tool card.
 */
export function QrCard({
  url,
  caption,
  userCode,
  className,
}: {
  url: string;
  caption?: string | null;
  userCode?: string | null;
  className?: string;
}) {
  const t = useT();
  // Show the bare host below the action so the user can sanity-check the domain
  // (e.g. accounts.larksuite.com) without us dumping the long, wrapping URL.
  const host = React.useMemo(() => {
    try {
      return new URL(url).host;
    } catch {
      return null;
    }
  }, [url]);
  return (
    <div
      className={cn(
        "mx-auto flex w-full max-w-[280px] flex-col items-center gap-3 rounded-xl border bg-background p-4 text-center shadow-sm",
        className,
      )}
    >
      <p className="text-xs font-medium text-foreground">
        {caption?.trim() ? caption : t("Scan to authorize")}
      </p>
      {/* White plate keeps the QR scannable in dark mode (it needs a light quiet zone). */}
      <div className="rounded-lg bg-white p-3 ring-1 ring-black/5">
        <QRCodeSVG value={url} size={172} marginSize={2} level="M" />
      </div>
      {userCode ? (
        <div className="flex flex-col items-center gap-1">
          <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
            {t("Verification code")}
          </span>
          <div className="flex items-center gap-1 rounded-lg border bg-muted/40 py-1 pl-3 pr-1.5">
            <code className="font-mono text-base font-semibold tracking-[0.2em] text-foreground">
              {userCode}
            </code>
            <CopyIconButton value={userCode} label={t("Copy code")} />
          </div>
        </div>
      ) : null}
      <div className="flex flex-col items-center gap-1.5">
        <div className="flex items-center justify-center gap-1">
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            title={url}
            className="agent-os-primary-button inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-all"
          >
            <ExternalLink className="size-3.5" />
            {t("Open authorization page")}
          </a>
          <CopyIconButton value={url} label={t("Copy link")} />
        </div>
        {host ? (
          <span className="text-[10px] text-muted-foreground">{host}</span>
        ) : null}
      </div>
      {userCode ? (
        <p className="text-[10px] leading-snug text-muted-foreground">
          {t("Scan the QR or open the link, then confirm the code matches.")}
        </p>
      ) : null}
    </div>
  );
}
