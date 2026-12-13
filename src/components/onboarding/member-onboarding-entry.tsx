"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { ArrowRight, Loader2, X } from "lucide-react";
import toast from "react-hot-toast";

import {
  buildFeedGroupUrl,
  updateShellUrl,
} from "@/components/shell/navigation";
import { Button } from "@/components/ui/button";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useLocale, useT } from "@/lib/i18n";

import { useMemberOnboarding } from "./member-onboarding-hooks";
import { MemberOnboardingSetupError } from "./member-onboarding-setup-error";

const COPY = {
  en: {
    preparing: "Preparing your welcome group…",
    ready: "Your welcome group is ready",
    open: "Open group",
    failed: "Could not prepare your welcome group. Please try again.",
  },
  ja: {
    preparing: "あなた専用のグループを準備中…",
    ready: "はじめの一歩のグループができました",
    open: "グループを開く",
    failed: "グループを準備できませんでした。再試行してください。",
  },
  "zh-CN": {
    preparing: "正在准备你的欢迎群组…",
    ready: "你的欢迎群组已准备好",
    open: "打开群组",
    failed: "无法准备欢迎群组，请重试。",
  },
};

/** Only a server-confirmed join enqueues setup. */
export function MemberOnboardingEntry({ active }: { active: boolean }) {
  const { locale } = useLocale();
  const t = useT();
  const c = COPY[locale];
  const slug = useWorkspaceSlug();
  const pathname = usePathname();
  const { onboarding, enabled, autoEnsure, ensure, pending } =
    useMemberOnboarding(active);
  const attempted = React.useRef<string | null>(null);
  const [waiting, setWaiting] = React.useState<string | null>(null);
  const [readyNotice, setReadyNotice] = React.useState(false);
  const autoNavigation = React.useRef(false);
  const currentPath = React.useRef(pathname);
  const currentSlug = React.useRef(slug);
  React.useLayoutEffect(() => {
    currentPath.current = pathname;
    currentSlug.current = slug;
  }, [pathname, slug]);

  React.useEffect(() => {
    setWaiting(null);
    setReadyNotice(false);
    autoNavigation.current = false;
  }, [slug]);

  const navigate = React.useCallback(
    (channelId: string) => {
      setWaiting(null);
      setReadyNotice(false);
      autoNavigation.current = false;
      updateShellUrl(buildFeedGroupUrl(slug, channelId));
    },
    [slug],
  );

  React.useEffect(() => {
    if (
      !active ||
      !enabled ||
      !autoEnsure ||
      !slug ||
      attempted.current === slug
    )
      return;
    attempted.current = slug;
    // A selected destination (including an invitation/project link) always wins.
    autoNavigation.current = [
      `/${slug}`,
      `/${slug}/hq`,
      `/${slug}/hq/groups`,
    ].includes(currentPath.current);
    setWaiting(slug);
    void ensure().catch(() => {
      // A transport outage must not take over an otherwise usable product entry.
      if (currentSlug.current === slug) setWaiting(null);
    });
  }, [active, autoEnsure, enabled, ensure, slug]);

  React.useEffect(() => {
    if (
      waiting !== slug ||
      onboarding?.setup_state !== "ready" ||
      !onboarding.channel_id ||
      pending === "ensure"
    )
      return;
    // A reserved id is not proof that the group exists. Setup must finish first,
    // including when another tab owns the lease and polling observes completion.
    if (
      autoNavigation.current &&
      [`/${slug}`, `/${slug}/hq`, `/${slug}/hq/groups`].includes(
        currentPath.current,
      )
    ) {
      navigate(onboarding.channel_id);
    } else {
      setWaiting(null);
      setReadyNotice(true);
      autoNavigation.current = false;
    }
  }, [
    navigate,
    onboarding?.channel_id,
    onboarding?.setup_state,
    pending,
    slug,
    waiting,
  ]);

  if (!active || (!readyNotice && waiting !== slug)) return null;
  if (onboarding?.setup_state === "error")
    return (
      <aside className="fixed bottom-5 right-5 z-40 w-[420px] max-w-[calc(100vw-2.5rem)] rounded-xl border bg-background p-4 pr-11 shadow-lg">
        <Button
          variant="ghost"
          size="icon-sm"
          className="absolute right-2 top-2"
          aria-label={t("Close")}
          onClick={() => {
            setReadyNotice(false);
            setWaiting(null);
            autoNavigation.current = false;
          }}
        >
          <X className="size-4" />
        </Button>
        <MemberOnboardingSetupError
          code={onboarding.error_code}
          busy={!!pending}
          onRetry={() => {
            setWaiting(slug);
            void ensure().catch(() => toast.error(c.failed));
          }}
        />
      </aside>
    );
  return (
    <div
      role="status"
      className="fixed bottom-5 right-5 z-40 flex max-w-[calc(100vw-2.5rem)] items-center gap-3 rounded-xl border bg-background p-3 shadow-lg"
    >
      {pending === "ensure" ||
      onboarding?.setup_state !== "ready" ||
      !onboarding.channel_id ? (
        <>
          <Loader2 className="size-4 shrink-0 animate-spin" />
          <span className="text-xs">{c.preparing}</span>
        </>
      ) : (
        <>
          <span className="text-xs">{c.ready}</span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => navigate(onboarding.channel_id!)}
          >
            {c.open}
            <ArrowRight className="size-3.5" />
          </Button>
        </>
      )}
    </div>
  );
}
