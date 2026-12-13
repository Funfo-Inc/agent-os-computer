"use client";

import * as React from "react";
import Link from "next/link";
import { Clock, Download, Globe, Lock, Users, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PRODUCT_NAME } from "@/lib/branding";
import { useT } from "@/lib/i18n";
import { FileViewerCore, FileViewerErrorPanel, FileViewerLoading } from "./file-viewer-core";
import { pickRenderer } from "./dispatch";
import { FileLinkSharingButton, type FileLinkVisibility } from "./file-link-sharing";
import { ChannelHtmlView } from "./channel-html-view";
import { ReportSharedFileButton } from "./report-shared-file";
import type { GoogleMapsConfig } from "@/lib/maps/channel-places";
import styles from "./public-file-view.module.css";

/**
 * A public snapshot (`/p/files/<id>`). `kind` "account" is a file shared free
 * from a linked Mac by someone who may have no agent computer: the header
 * says it comes from a person, not from Agent OS, and its HTML is shown only
 * in this page's frame (`publicFileHeaders`).
 */
export function PublicFileView({ publicId, name, size, contentType, updatedAt, publisherName, kind = "member" }: {
  publicId: string; name: string; size: number; contentType: string; updatedAt: string; publisherName: string | null;
  kind?: "member" | "account";
}) {
  const t = useT();
  const attribution = publisherName ? t("Shared by {name}", { name: publisherName })
    : kind === "account" ? t("Shared by an Agent OS user") : t("Public snapshot");
  return (
    <SharedFileView
      url={`/api/public/files/${encodeURIComponent(publicId)}`}
      name={name} size={size} contentType={contentType} updatedAt={updatedAt}
      audience="public"
      attribution={attribution}
      notice={kind === "account" ? t("Shared by a person using Agent OS. Agent OS didn't make or check this file: don't enter passwords or payment details in it.") : undefined}
      sharing={<ReportSharedFileButton publicId={publicId} />}
      strictFrame={kind === "account"}
    />
  );
}

/**
 * A page or file an agent linked (docs/channels/file-links.md): the same
 * viewer as a public snapshot, with the audience in the header so nobody
 * mistakes a members-only link for a public one. Members also get the sharing
 * control, and a file link shows its expiry.
 */
export function FileLinkView({ linkId, name, title, size, contentType, createdAt, expiresAt = null, agentName, computerName, visibility, member, madePublicByAgent, contentUrl, mapsConfig = null }: {
  linkId: string; name: string; title: string | null; size: number; contentType: string; createdAt: string;
  /** When a downloadable file's link stops working; null for a page. */
  expiresAt?: string | null;
  agentName: string | null; computerName: string | null;
  visibility: FileLinkVisibility;
  /** The viewer belongs to the agent computer: they see its name and may change who can open the page. */
  member: boolean;
  madePublicByAgent: boolean;
  /** Design previews only (`/p/file-link-preview`): sample bytes instead of the content route. */
  contentUrl?: string;
  mapsConfig?: GoogleMapsConfig | null;
}) {
  const t = useT();
  const [current, setCurrent] = React.useState(visibility);
  const audience = !member
    ? t("Public snapshot")
    : current === "public"
      ? t("Anyone with the link")
      : computerName ? t("Members of {name}", { name: computerName }) : t("Agent computer members");
  const from = agentName ? (member ? t("From {name}", { name: agentName }) : t("Shared by {name}", { name: agentName })) : null;
  return (
    <SharedFileView
      url={contentUrl ?? `/api/file-links/${encodeURIComponent(linkId)}`}
      name={name} heading={title ?? name} size={size} contentType={contentType} updatedAt={createdAt}
      expiresAt={expiresAt}
      audience={current === "public" ? "public" : "members"}
      channelPlaces mapsConfig={mapsConfig}
      attribution={from && member ? `${from} · ${audience}` : from ?? audience}
      sharing={member ? (
        <FileLinkSharingButton linkId={linkId} visibility={current} computerName={computerName} isFile={Boolean(expiresAt)}
          madePublicByAgent={madePublicByAgent} onChange={setCurrent} className={styles.download} />
      ) : null}
    />
  );
}

/** Why a signed-in person can't open a member link. Names nothing: they are not a member. */
export function MemberFileLinkNoAccess() {
  const t = useT();
  return (
    <FileLinkNotice
      icon={Lock}
      title={t("You don't have access to this page")}
      body={t("Only members of the agent computer that made it can open it. Ask a member to invite you, or sign in with the account you use there.")}
    />
  );
}

/** A file link past its 30 days. Names nothing: the file is gone, and the visitor may be an outsider. */
export function FileLinkExpired() {
  const t = useT();
  return (
    <FileLinkNotice
      icon={Clock}
      title={t("This link has expired")}
      body={t("File links work for 30 days. Ask whoever sent it for a new one.")}
    />
  );
}

function FileLinkNotice({ icon: Icon, title, body }: { icon: LucideIcon; title: string; body: string }) {
  const t = useT();
  return (
    <main className="flex h-dvh items-center justify-center bg-background p-6">
      <div className="max-w-sm text-center">
        <Icon aria-hidden className="mx-auto size-8 text-muted-foreground" />
        <h1 className="mt-4 text-base font-semibold">{title}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{body}</p>
        <Button variant="outline" className="mt-6" nativeButton={false} render={<Link href="/app" prefetch={false} />}>
          {t("Go to {name}", { name: PRODUCT_NAME })}
        </Button>
      </div>
    </main>
  );
}

function SharedFileView({ url, name, heading, size, contentType, updatedAt, expiresAt = null, audience, attribution, notice, sharing, channelPlaces, mapsConfig = null, strictFrame = false }: {
  url: string; name: string; heading?: string; size: number; contentType: string; updatedAt: string;
  expiresAt?: string | null;
  audience: "public" | "members"; attribution: string;
  /** A line under the header: who made the file, when that isn't Agent OS. */
  notice?: string;
  /** A control beside Download (agent file links: who can open the page). */
  sharing?: React.ReactNode;
  channelPlaces?: boolean;
  mapsConfig?: GoogleMapsConfig | null;
  /** HTML framed with scripts only: a free share from a Mac. */
  strictFrame?: boolean;
}) {
  const t = useT();
  const AudienceIcon = audience === "public" ? Globe : Users;
  const kind = pickRenderer({ name, path: name, contentType });
  const needsText = kind === "markdown" || kind === "code";
  const [text, setText] = React.useState<string | null>(null);
  const [error, setError] = React.useState(false);
  React.useEffect(() => {
    if (!needsText || size > 1024 * 1024) return;
    const controller = new AbortController();
    setText(null); setError(false);
    void fetch(url, { cache: "no-store", signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error("unavailable");
      setText(await response.text());
    }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [url, needsText, size]);
  return (
    <main className="flex h-dvh flex-col bg-background">
      <header className={`${styles.header} shrink-0 px-2 py-2 sm:px-4 sm:py-3`}>
        <div className={`${styles.bar} flex items-center gap-3 px-3 py-2.5 sm:gap-5 sm:px-5`}>
          <Link
            href="/"
            prefetch={false}
            aria-label={PRODUCT_NAME}
            className="flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2.5 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4"
          >
            {/* Reuse the same generated SVG as the sign-in page. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/images/agent-os-mark.svg" alt="" width={36} height={36} className="size-9" />
            <span className="hidden text-sm font-semibold tracking-tight sm:inline">{PRODUCT_NAME}</span>
          </Link>
          <div aria-hidden className="hidden h-8 w-px shrink-0 bg-foreground/10 sm:block" />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-sm font-semibold" title={heading ?? name}>{heading ?? name}</h1>
            <p className="mt-1 flex items-center gap-1.5 truncate text-xs text-muted-foreground">
              <AudienceIcon aria-hidden className="size-3 shrink-0" />
              <span className="truncate" title={attribution}>{attribution}</span>
              <span aria-hidden className={expiresAt ? undefined : "hidden sm:inline"}>·</span>
              {expiresAt ? (
                <time dateTime={expiresAt} suppressHydrationWarning className="shrink-0">
                  {t("Expires {date}", { date: new Date(expiresAt).toLocaleDateString() })}
                </time>
              ) : (
                <time dateTime={updatedAt} suppressHydrationWarning className="hidden shrink-0 sm:inline">{new Date(updatedAt).toLocaleDateString()}</time>
              )}
            </p>
          </div>
          {sharing}
          <Button
            variant="outline"
            className={`${styles.download} size-11 rounded-full sm:w-auto sm:gap-2 sm:px-4`}
            nativeButton={false}
            render={<a href={`${url}?download=1`} />}
          >
            <Download aria-hidden className="size-4" />
            <span className="sr-only sm:not-sr-only">{t("Download")}</span>
          </Button>
        </div>
      </header>
      {notice && <p role="note" className="shrink-0 px-4 pb-2 text-center text-xs text-muted-foreground text-balance">{notice}</p>}
      <div className="min-h-0 flex-1">
        {error ? <FileViewerErrorPanel name={name} reason={audience === "public" ? t("This shared file is no longer available.") : t("This page is no longer available.")} downloadUrl={`${url}?download=1`} />
          : needsText && size <= 1024 * 1024 && text === null ? <FileViewerLoading />
          : channelPlaces && kind === "html" ? (
            <ChannelHtmlView key={url} url={url} size={size} config={mapsConfig}>
              {/* Keep the byte URL: it carries the strict HTTP CSP. Never pass
                  fetched HTML as content, which would switch to srcDoc. */}
              <FileViewerCore name={name} path={name} size={size} contentType={contentType} content={null} inlineUrl={url} downloadUrl={`${url}?download=1`} />
            </ChannelHtmlView>
          ) : <FileViewerCore name={name} path={name} size={size} contentType={contentType} content={text} inlineUrl={url} downloadUrl={`${url}?download=1`} strictFrame={strictFrame} />}
      </div>
    </main>
  );
}
