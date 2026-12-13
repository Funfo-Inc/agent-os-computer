"use client";

import * as React from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  HardDrive,
  LayoutGrid,
  Loader2,
  LockKeyhole,
  Maximize2,
  MessageCircle,
  RotateCcw,
  Table2,
  Users,
} from "lucide-react";

import { AgentAvatar, BrandMark } from "@/components/agent-art/agent-avatar";
import {
  GroupChatIcon,
  HqIcon,
  ProjectsIcon,
  DriveIcon,
} from "@/components/icons/emblems";
import {
  BudgetAppPreview,
  BudgetTablePreview,
  IntroPagePreview,
} from "@/components/onboarding/member-preview/resource-previews";
import type {
  BudgetRow,
  PreviewLocale,
} from "@/components/onboarding/member-preview/workbook";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FileViewerCore } from "@/components/workspace-preview/file-viewer-core";
import { LocaleProvider, useLocale } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import { COPY } from "./copy";

type Scene = "group" | "talent" | "project" | "drive" | "dm";
type Resource = "page" | "table" | "app" | "file";
type Speaker = "am" | "pm" | "office";
type Post = {
  id: number;
  text: string;
  scene: "group" | "dm";
  thread?: Speaker;
  speaker: Speaker | "you";
};
type Workbook = {
  url: string;
  name: string;
  size: number;
  source: string;
  createdAt: Date;
};
const XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const SLUGS: Record<Speaker, string> = {
  am: "agent-manager-preview",
  pm: "project-manager-preview",
  office: "office-preview",
};

export function MemberOnboardingPreview() {
  return (
    <LocaleProvider initialLocale="ja">
      <Preview />
    </LocaleProvider>
  );
}

function Preview() {
  const { locale, setLocale } = useLocale();
  const c = COPY[locale];
  const [narrow, setNarrow] = React.useState(false);
  const [scene, setScene] = React.useState<Scene>("group");
  const [started, setStarted] = React.useState(false);
  const [hired, setHired] = React.useState(false);
  const [projectOpened, setProjectOpened] = React.useState(false);
  const [dmOpened, setDmOpened] = React.useState(false);
  const [dismissed, setDismissed] = React.useState(false);
  const [finished, setFinished] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState(false);
  const [recipient, setRecipient] = React.useState<Speaker>("am");
  const [draft, setDraft] = React.useState("");
  const [posts, setPosts] = React.useState<Post[]>([]);
  const [expanded, setExpanded] = React.useState<Resource | null>(null);
  const [openCards, setOpenCards] = React.useState<Resource[]>(["table"]);
  const [workbook, setWorkbook] = React.useState<Workbook | null>(null);
  const [rows, setRows] = React.useState<BudgetRow[]>(() => sampleRows(locale));
  const composer = React.useRef<HTMLTextAreaElement>(null);
  const scroll = React.useRef<HTMLDivElement>(null);
  const generation = React.useRef(0);
  const generationBusy = React.useRef(false);
  const fileUrls = React.useRef<string[]>([]);

  React.useEffect(
    () => () => {
      generation.current += 1;
      fileUrls.current.forEach((url) => URL.revokeObjectURL(url));
    },
    [],
  );

  React.useEffect(() => {
    if (started || posts.length || workbook)
      scroll.current?.scrollTo({
        top: scroll.current.scrollHeight,
        behavior: "smooth",
      });
  }, [started, hired, posts.length, workbook, scene]);

  const changed = !!workbook && workbook.source !== JSON.stringify(rows);
  const isChat = scene === "group" || scene === "dm";
  const done = [hired, projectOpened, !!workbook, dmOpened];
  const progress = done.filter(Boolean).length;

  function reset() {
    generation.current += 1;
    generationBusy.current = false;
    fileUrls.current.forEach((url) => URL.revokeObjectURL(url));
    fileUrls.current = [];
    setScene("group");
    setStarted(false);
    setHired(false);
    setProjectOpened(false);
    setDmOpened(false);
    setDismissed(false);
    setFinished(false);
    setBusy(false);
    setError(false);
    setRecipient("am");
    setDraft("");
    setPosts([]);
    setExpanded(null);
    setOpenCards(["table"]);
    setWorkbook(null);
    setRows(sampleRows(locale));
    scroll.current?.scrollTo({ top: 0 });
  }

  function start() {
    setStarted(true);
    setDismissed(false);
    setScene("group");
  }
  function hire() {
    setHired(true);
    setStarted(true);
    setProjectOpened(true);
    setScene("group");
  }
  function openDm(speaker: Speaker = "office", withPrompt = false) {
    setRecipient(speaker);
    setScene("dm");
    if (speaker === "office") setDmOpened(true);
    setDraft(withPrompt ? c.dmPrompt : "");
    requestAnimationFrame(() => composer.current?.focus());
  }

  async function generate() {
    if (generationBusy.current) return;
    if (rows.some((row) => !row.item.trim())) {
      setError(true);
      return;
    }
    generationBusy.current = true;
    const id = ++generation.current;
    const snapshot = rows.map((row) => ({ ...row }));
    setBusy(true);
    setError(false);
    try {
      const { createBudgetWorkbook } = await import(
        "@/components/onboarding/member-preview/workbook"
      );
      const createdAt = new Date();
      const result = createBudgetWorkbook(snapshot, locale, createdAt);
      if (generation.current !== id) return;
      const url = URL.createObjectURL(
        new Blob([result.bytes], { type: XLSX_MIME }),
      );
      // Retain previous exports until reset/unmount so an already-started download stays valid.
      fileUrls.current.push(url);
      setWorkbook({
        url,
        name: result.filename,
        size: result.bytes.byteLength,
        source: JSON.stringify(snapshot),
        createdAt,
      });
      setOpenCards((current) => [
        ...current.filter((kind) => kind !== "file"),
        "file",
      ]);
    } catch {
      if (generation.current === id) setError(true);
    } finally {
      if (generation.current === id) {
        setBusy(false);
        generationBusy.current = false;
      }
    }
  }

  function send() {
    const text = draft.trim();
    if (!text || !isChat) return;
    const chatScene = scene;
    const thread = scene === "dm" ? recipient : undefined;
    setPosts((current) => [
      ...current,
      { id: current.length, text, scene: chatScene, thread, speaker: "you" },
      {
        id: current.length + 1,
        text: c.sampleReply,
        scene: chatScene,
        thread,
        speaker: scene === "dm" ? recipient : "am",
      },
    ]);
    setDraft("");
  }

  function resourceContent(kind: Resource) {
    if (kind === "page") return <IntroPagePreview locale={locale} />;
    if (kind === "table")
      return (
        <BudgetTablePreview locale={locale} rows={rows} onChange={setRows} />
      );
    if (kind === "app") return <BudgetAppPreview locale={locale} rows={rows} />;
    return workbook ? (
      <div className="min-h-64 overflow-hidden">
        <FileViewerCore
          key={workbook.url}
          name={workbook.name}
          path={workbook.name}
          contentType={XLSX_MIME}
          content={null}
          binary
          size={workbook.size}
          inlineUrl={workbook.url}
          downloadUrl={workbook.url}
        />
      </div>
    ) : null;
  }

  function resourceCard(kind: Resource) {
    const cardOpen = openCards.includes(kind);
    const Icon =
      kind === "page"
        ? FileText
        : kind === "table"
          ? Table2
          : kind === "app"
            ? LayoutGrid
            : FileSpreadsheet;
    const title = kind === "file" ? (workbook?.name ?? c.fileType) : c[kind];
    const subtitle =
      kind === "page"
        ? c.pageHint
        : kind === "table"
          ? c.tableHint
          : kind === "app"
            ? c.appHint
            : c.generatedLocal;
    return (
      <section
        key={kind}
        className="min-w-0 overflow-hidden rounded-xl border bg-background"
      >
        <div className="flex items-center gap-2.5 px-3.5 py-3">
          <span
            className={cn(
              "flex size-9 shrink-0 items-center justify-center rounded-lg",
              kind === "file"
                ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                : "bg-muted text-muted-foreground",
            )}
          >
            <Icon className="size-4.5" />
          </span>
          <button
            type="button"
            aria-expanded={cardOpen}
            onClick={() =>
              setOpenCards((current) =>
                cardOpen
                  ? current.filter((k) => k !== kind)
                  : [...current, kind],
              )
            }
            className="min-w-0 flex-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"
          >
            <span className="block truncate text-sm font-medium">{title}</span>
            <span className="block truncate text-xs text-muted-foreground">
              {subtitle}
            </span>
          </button>
          {kind === "app" && (
            <span className="hidden items-center gap-1 text-[10px] text-emerald-700 sm:inline-flex">
              <span className="size-1.5 rounded-full bg-emerald-500" />
              {c.live}
            </span>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() => setExpanded(kind)}
            aria-label={`${c.expand}: ${title}`}
          >
            <Maximize2 className="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={() =>
              setOpenCards((current) =>
                cardOpen
                  ? current.filter((k) => k !== kind)
                  : [...current, kind],
              )
            }
            aria-label={`${cardOpen ? c.collapse : c.open}: ${title}`}
            aria-expanded={cardOpen}
          >
            {cardOpen ? <ChevronDown /> : <ChevronRight />}
          </Button>
        </div>
        {cardOpen && <div className="border-t">{resourceContent(kind)}</div>}
        {kind === "file" && workbook && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t px-3.5 py-2.5">
            <span className="text-[11px] text-muted-foreground">
              {c.exportLabel} ·{" "}
              {workbook.createdAt.toLocaleTimeString(locale, {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </span>
            <a
              className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
              href={workbook.url}
              download={workbook.name}
            >
              <Download className="size-3.5" />
              {c.download}
            </a>
          </div>
        )}
      </section>
    );
  }

  function officeCard() {
    return (
      <div className="max-w-xl overflow-hidden rounded-xl border bg-background">
        <div className="flex items-start gap-4 p-5">
          <AgentAvatar
            slug="office"
            templateId="office"
            name={c.office}
            px={64}
            className="size-16 shrink-0"
          />
          <div className="min-w-0 pt-1">
            <h3 className="text-lg font-semibold tracking-tight">{c.office}</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {c.officeRole}
            </p>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
              {c.officeDescription}
            </p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {[c.skillXlsx, c.skillDocs, c.skillSlides].map((label) => (
                <span
                  key={label}
                  className="rounded-md bg-muted px-2 py-1 text-[11px]"
                >
                  {label}
                </span>
              ))}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t bg-muted/20 px-5 py-3">
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <CheckCircle2 className="size-3.5 text-emerald-600" />
            {c.noConnection}
          </span>
          <Button onClick={hired ? () => openDm() : hire} size="sm">
            {hired ? c.dm : c.add}
            <ArrowRight className="size-3.5" />
          </Button>
        </div>
      </div>
    );
  }

  const sceneTitle =
    scene === "group"
      ? c.group
      : scene === "dm"
        ? c[recipient]
        : scene === "project"
          ? c.project
          : scene === "drive"
            ? c.drive
            : c.talent;
  const chatPosts = posts.filter(
    (post) =>
      post.scene === scene && (scene !== "dm" || post.thread === recipient),
  );

  return (
    <main className="flex h-dvh min-h-0 flex-col overflow-hidden bg-muted/25 text-foreground">
      <div className="flex min-h-10 shrink-0 flex-wrap items-center justify-between gap-2 border-b bg-background px-4 py-2 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <span className="size-1.5 shrink-0 rounded-full bg-amber-500" />
          <span className="font-medium">{c.preview}</span>
          <span className="hidden text-muted-foreground md:inline">
            {c.sample}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <select
            aria-label={c.language}
            className="h-6 rounded-md border bg-background px-1.5 text-xs"
            value={locale}
            onChange={(e) => setLocale(e.target.value as PreviewLocale)}
          >
            <option value="ja">日本語</option>
            <option value="en">English</option>
            <option value="zh-CN">简体中文</option>
          </select>
          <button
            type="button"
            className="hidden rounded px-2 py-1 hover:bg-muted sm:block"
            onClick={() => setNarrow((value) => !value)}
            aria-pressed={narrow}
          >
            {narrow ? c.desktop : c.narrow}
          </button>
          <button
            type="button"
            className="flex items-center gap-1.5 rounded px-2 py-1 hover:bg-muted"
            onClick={reset}
          >
            <RotateCcw className="size-3" />
            {c.reset}
          </button>
        </div>
      </div>
      <div
        className={cn(
          "mx-auto flex min-h-0 w-full flex-1 overflow-hidden bg-background",
          narrow && "max-w-[430px] border-x shadow-sm",
        )}
      >
        <nav
          className={cn(
            "hidden w-14 shrink-0 flex-col items-center gap-3 border-r bg-muted/20 py-4 md:flex",
            narrow && "md:hidden",
          )}
          aria-label={c.computer}
        >
          <BrandMark className="mb-5 size-8" />
          {(
            [
              ["group", HqIcon, c.groups],
              ["talent", Users, c.talent],
              ["project", ProjectsIcon, c.projects],
              ["drive", DriveIcon, c.drive],
            ] as const
          ).map(([destination, Icon, label]) => (
            <button
              key={destination}
              type="button"
              title={label}
              aria-label={label}
              aria-current={scene === destination ? "page" : undefined}
              onClick={() => {
                if (destination === "project") setProjectOpened(true);
                setScene(destination);
              }}
              className={cn(
                "flex size-9 items-center justify-center rounded-xl text-muted-foreground hover:bg-muted",
                scene === destination && "bg-muted text-foreground",
              )}
            >
              <Icon className="size-5" />
            </button>
          ))}
          <div className="mt-auto flex size-8 items-center justify-center rounded-full bg-muted text-xs font-medium">
            W
          </div>
        </nav>
        <aside
          className={cn(
            "hidden w-56 shrink-0 flex-col border-r bg-muted/15 lg:flex",
            narrow && "lg:hidden",
          )}
        >
          <div className="flex h-16 items-center gap-2 border-b px-4 text-sm font-semibold">
            <span className="truncate">{c.computer}</span>
          </div>
          <div className="space-y-7 px-3 py-5">
            <div>
              <p className="mb-2 px-2 text-xs font-medium text-muted-foreground">
                {c.groups}
              </p>
              <button
                type="button"
                onClick={() => setScene("group")}
                className={cn(
                  "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-sm",
                  scene === "group" && "bg-muted font-medium",
                )}
              >
                <GroupChatIcon className="size-4" />
                <span>{c.group}</span>
                <LockKeyhole className="ml-auto size-3 text-muted-foreground" />
              </button>
            </div>
            <div>
              <p className="mb-2 px-2 text-xs font-medium text-muted-foreground">
                {c.agents}
              </p>
              {(["am", "pm", ...(hired ? ["office"] : [])] as Speaker[]).map(
                (speaker) => (
                  <button
                    key={speaker}
                    type="button"
                    onClick={() => openDm(speaker)}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-muted",
                      scene === "dm" && recipient === speaker && "bg-muted",
                    )}
                  >
                    <AgentAvatar
                      slug={SLUGS[speaker]}
                      templateId={speaker === "office" ? "office" : undefined}
                      name={c[speaker]}
                      className="size-6 shrink-0"
                    />
                    <span className="truncate">{c[speaker]}</span>
                  </button>
                ),
              )}
            </div>
            {hired && (
              <div>
                <p className="mb-2 px-2 text-xs font-medium text-muted-foreground">
                  {c.projects}
                </p>
                <button
                  type="button"
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-muted"
                  onClick={() => {
                    setProjectOpened(true);
                    setScene("project");
                  }}
                >
                  <FolderOpen className="size-4 shrink-0 text-muted-foreground" />
                  <span className="truncate">{c.project}</span>
                </button>
              </div>
            )}
          </div>
          <div className="mt-auto border-t p-4 text-xs leading-relaxed text-muted-foreground">
            {c.sample}
          </div>
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="flex min-h-16 shrink-0 items-center gap-3 border-b px-4 sm:px-6">
            {scene !== "group" ? (
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => setScene("group")}
                aria-label={c.backGroup}
              >
                <ArrowLeft />
              </Button>
            ) : (
              <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-muted">
                <GroupChatIcon className="size-5 text-muted-foreground" />
              </span>
            )}
            <div className="min-w-0 flex-1">
              <h1 className="truncate text-sm font-semibold">{sceneTitle}</h1>
              <p className="truncate text-xs text-muted-foreground">
                {scene === "group"
                  ? c.private
                  : scene === "dm"
                    ? c.dmDescription
                    : c.sampleBadge}
              </p>
            </div>
            {scene === "group" && (
              <div className="hidden items-center gap-2 sm:flex">
                <div
                  className="flex -space-x-1.5"
                  aria-label={`${c.participants}: ${c.you}, ${c.am}, ${c.pm}`}
                >
                  <span className="flex size-7 items-center justify-center rounded-full border-2 border-background bg-muted text-[10px]">
                    W
                  </span>
                  {(["am", "pm"] as const).map((speaker) => (
                    <span
                      key={speaker}
                      className="rounded-full border-2 border-background bg-background"
                    >
                      <AgentAvatar
                        slug={SLUGS[speaker]}
                        name={c[speaker]}
                        className="size-6"
                      />
                    </span>
                  ))}
                </div>
                <span className="text-xs text-muted-foreground">3</span>
              </div>
            )}
            <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
              <LockKeyhole className="size-3" />
              <span className="hidden sm:inline">{c.privateBadge}</span>
            </span>
          </header>
          <div className="flex min-h-0 flex-1">
            <div className="flex min-w-0 flex-1 flex-col">
              <div
                ref={scroll}
                className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
              >
                <div className="mx-auto max-w-[850px] space-y-7 px-4 py-6 sm:px-7 sm:py-8">
                  {scene === "group" && (
                    <>
                      {!started && (
                        <div className="pb-2 pt-4 sm:pt-10">
                          <span className="mb-5 flex size-14 items-center justify-center rounded-2xl bg-muted/80">
                            <GroupChatIcon className="size-8 text-muted-foreground" />
                          </span>
                          <h2 className="text-2xl font-semibold tracking-tight sm:text-3xl">
                            {c.welcome}
                          </h2>
                          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                            {c.welcomeBody}
                          </p>
                        </div>
                      )}
                      <Message speaker="am" locale={locale}>
                        <p>{c.intro}</p>
                        <p>{c.mission}</p>
                        {!started && (
                          <div className="flex flex-wrap items-center gap-2 pt-2">
                            <Button onClick={start} size="lg">
                              {dismissed ? c.resume : c.start}
                            </Button>
                            <Button
                              variant="ghost"
                              onClick={() => setDismissed(true)}
                            >
                              {c.skip}
                            </Button>
                          </div>
                        )}
                      </Message>
                      {dismissed && !started && (
                        <p className="rounded-lg bg-muted/60 p-3 text-xs text-muted-foreground">
                          {c.progressHint}
                        </p>
                      )}
                      {started && (
                        <Message speaker="am" locale={locale}>
                          <p>{c.introduce}</p>
                          {officeCard()}
                          <p className="text-xs text-muted-foreground">
                            {c.teamHint}
                          </p>
                        </Message>
                      )}
                      {hired && (
                        <Message speaker="pm" locale={locale}>
                          <p>{c.projectIntro}</p>
                          <div className="space-y-3">
                            {resourceCard("page")}
                            {resourceCard("table")}
                            {resourceCard("app")}
                          </div>
                          <div className="space-y-2 pt-2">
                            <Button
                              size="lg"
                              onClick={generate}
                              disabled={busy}
                              className="max-w-full whitespace-normal"
                            >
                              {busy ? (
                                <Loader2 className="size-4 animate-spin" />
                              ) : (
                                <FileSpreadsheet className="size-4" />
                              )}
                              {busy
                                ? c.generating
                                : workbook
                                  ? c.generateAgain
                                  : c.generate}
                            </Button>
                            <p className="text-[11px] text-muted-foreground">
                              {c.generationHint}
                            </p>
                          </div>
                          {error && (
                            <p
                              role="alert"
                              className="text-sm text-destructive"
                            >
                              {rows.some((row) => !row.item.trim())
                                ? c.itemRequired
                                : c.error}
                            </p>
                          )}
                        </Message>
                      )}
                      {workbook && (
                        <Message speaker="pm" locale={locale}>
                          <p>{c.generated}</p>
                          {resourceCard("file")}
                          {changed && (
                            <p className="text-xs text-amber-700 dark:text-amber-400">
                              {c.changed}
                            </p>
                          )}
                          <p className="text-[11px] leading-relaxed text-muted-foreground">
                            {c.simulated}
                          </p>
                          <div className="flex flex-wrap gap-2">
                            <Button
                              variant="outline"
                              onClick={() => openDm("office", true)}
                            >
                              <MessageCircle className="size-4" />
                              {c.dm}
                            </Button>
                            <Button
                              variant="ghost"
                              onClick={() => setFinished(true)}
                            >
                              {c.finish}
                              <Check className="size-4" />
                            </Button>
                          </div>
                        </Message>
                      )}
                      {finished && (
                        <div className="rounded-xl border bg-muted/30 p-5">
                          <CheckCircle2 className="mb-3 size-6 text-emerald-600" />
                          <h2 className="text-lg font-semibold">
                            {c.finished}
                          </h2>
                          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                            {c.finishedBody}
                          </p>
                        </div>
                      )}
                    </>
                  )}
                  {scene === "talent" && (
                    <>
                      <div>
                        <p className="mb-2 text-xs text-muted-foreground">
                          {c.talent}
                        </p>
                        <h2 className="text-2xl font-semibold tracking-tight">
                          {c.profile}
                        </h2>
                        <p className="mt-2 text-sm text-muted-foreground">
                          {c.introduce}
                        </p>
                      </div>
                      {officeCard()}
                      <p className="text-xs text-muted-foreground">
                        {c.teamHint}
                      </p>
                    </>
                  )}
                  {scene === "project" && (
                    <>
                      <div className="flex items-center gap-3">
                        <FolderOpen className="size-8 text-muted-foreground" />
                        <div>
                          <h2 className="text-xl font-semibold">{c.project}</h2>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {c.privateBadge} · {c.sampleBadge}
                          </p>
                        </div>
                      </div>
                      {resourceCard("page")}
                      {resourceCard("table")}
                      {resourceCard("app")}
                      {workbook && resourceCard("file")}
                      <Button
                        onClick={() => {
                          setStarted(true);
                          setScene("group");
                        }}
                      >
                        {c.backGroup}
                        <ArrowRight className="size-4" />
                      </Button>
                    </>
                  )}
                  {scene === "drive" && (
                    <>
                      <div>
                        <h2 className="text-xl font-semibold">{c.drive}</h2>
                        <p className="mt-2 text-sm text-muted-foreground">
                          {c.filesBody}
                        </p>
                      </div>
                      {workbook ? (
                        resourceCard("file")
                      ) : (
                        <div className="rounded-xl border border-dashed px-5 py-14 text-center">
                          <HardDrive className="mx-auto mb-4 size-8 text-muted-foreground" />
                          <h3 className="text-sm font-medium">
                            {c.emptyDrive}
                          </h3>
                          <p className="mt-2 text-xs text-muted-foreground">
                            {c.emptyDriveBody}
                          </p>
                          <Button className="mt-5" onClick={start}>
                            {c.start}
                          </Button>
                        </div>
                      )}
                      <p className="text-xs leading-relaxed text-muted-foreground">
                        {c.simulated}
                      </p>
                    </>
                  )}
                  {scene === "dm" && (
                    <>
                      <div className="pt-3">
                        <AgentAvatar
                          slug={SLUGS[recipient]}
                          templateId={
                            recipient === "office" ? "office" : undefined
                          }
                          name={c[recipient]}
                          px={56}
                          className="mb-4 size-14"
                        />
                        <h2 className="text-xl font-semibold">
                          {c[recipient]}
                        </h2>
                        <p className="mt-2 text-xs text-muted-foreground">
                          {c.dmHint}
                        </p>
                      </div>
                      <Message speaker={recipient} locale={locale}>
                        <p>
                          {recipient === "office"
                            ? c.dmIntro
                            : recipient === "pm"
                              ? c.pmIntro
                              : c.intro}
                        </p>
                      </Message>
                      {workbook && recipient === "office" && (
                        <div className="space-y-3">
                          {resourceCard("file")}
                          <details className="rounded-lg border px-4 py-3">
                            <summary className="cursor-pointer text-sm font-medium">
                              {c.files}
                            </summary>
                            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
                              {c.filesBody}
                            </p>
                          </details>
                        </div>
                      )}
                    </>
                  )}
                  {chatPosts.map((post) => (
                    <Message
                      key={`${post.scene}-${post.id}`}
                      speaker={post.speaker}
                      locale={locale}
                    >
                      <p className="whitespace-pre-wrap break-words">
                        {post.text}
                      </p>
                    </Message>
                  ))}
                </div>
              </div>
              {isChat && (
                <div className="shrink-0 px-4 pb-3 pt-2 sm:px-7">
                  <div className="mx-auto max-w-[850px]">
                    <div className="rounded-2xl border bg-background p-3 shadow-xs">
                      <div className="mb-2 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                        <span>{c.recipient}</span>
                        <span className="rounded bg-muted px-1.5 py-0.5 text-foreground">
                          {scene === "group" ? c.am : c[recipient]}
                        </span>
                        <span className="ml-auto">{c.sampleBadge}</span>
                      </div>
                      <textarea
                        ref={composer}
                        aria-label={
                          scene === "group"
                            ? c.groupPlaceholder
                            : `${c.recipient}: ${c[recipient]}`
                        }
                        value={draft}
                        onChange={(e) => setDraft(e.target.value)}
                        onKeyDown={(event) => {
                          if (
                            event.key === "Enter" &&
                            !event.shiftKey &&
                            !event.nativeEvent.isComposing &&
                            event.nativeEvent.keyCode !== 229
                          ) {
                            event.preventDefault();
                            send();
                          }
                        }}
                        maxLength={4000}
                        rows={2}
                        placeholder={
                          scene === "group"
                            ? c.groupPlaceholder
                            : `${c[recipient]}…`
                        }
                        className="block max-h-32 min-h-12 w-full resize-none border-0 bg-transparent text-sm leading-relaxed outline-none placeholder:text-muted-foreground/70"
                      />
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] text-muted-foreground">
                          {c.composerHint}
                        </span>
                        <Button
                          size="icon-sm"
                          onClick={send}
                          disabled={!draft.trim()}
                          aria-label={c.send}
                        >
                          <ArrowUp className="size-4" />
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
            <aside
              className={cn(
                "hidden w-60 shrink-0 border-l bg-muted/10 px-5 py-7 2xl:block",
                narrow && "2xl:hidden",
              )}
            >
              <p className="text-sm font-medium">{c.progress}</p>
              <p className="mt-1 text-xs text-muted-foreground">
                {c.progressSub}
              </p>
              <div className="mb-6 mt-4 h-1 overflow-hidden rounded-full bg-muted">
                <div
                  className="agent-os-progress-fill h-full rounded-full transition-[width]"
                  style={{ width: `${progress * 25}%` }}
                />
              </div>
              {[c.stepAgent, c.stepProject, c.stepExcel, c.stepDm].map(
                (label, index) => (
                  <button
                    key={label}
                    type="button"
                    disabled={
                      (index === 2 && !hired) || (index === 3 && !hired)
                    }
                    className="mb-5 flex w-full items-start gap-2.5 text-left text-xs disabled:opacity-40"
                    onClick={() => {
                      if (index === 0) {
                        setStarted(true);
                        setScene("talent");
                      } else if (index === 1) {
                        setProjectOpened(true);
                        setScene("project");
                      } else if (index === 2) setScene("group");
                      else openDm();
                    }}
                  >
                    <span
                      className={cn(
                        "mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border",
                        done[index] &&
                          "border-foreground bg-foreground text-background",
                      )}
                    >
                      {done[index] ? (
                        <Check className="size-2.5" />
                      ) : (
                        <span className="text-[9px]">{index + 1}</span>
                      )}
                    </span>
                    <span className="pt-0.5 leading-relaxed">{label}</span>
                  </button>
                ),
              )}
              <p className="mt-8 text-[11px] leading-relaxed text-muted-foreground">
                {c.progressHint}
              </p>
            </aside>
          </div>
          <nav
            className={cn(
              "flex shrink-0 justify-around border-t bg-background px-2 py-1.5 md:hidden",
              narrow && "md:flex",
            )}
            aria-label={c.previewTitle}
          >
            {(
              [
                ["group", MessageCircle, c.group],
                ["talent", Users, c.talent],
                ["project", FolderOpen, c.projects],
                ["drive", HardDrive, c.drive],
              ] as const
            ).map(([destination, Icon, label]) => (
              <button
                key={destination}
                type="button"
                onClick={() => {
                  if (destination === "project") setProjectOpened(true);
                  setScene(destination);
                }}
                aria-current={scene === destination ? "page" : undefined}
                className={cn(
                  "flex flex-1 flex-col items-center gap-1 rounded-lg px-1 py-1 text-[9px] text-muted-foreground",
                  scene === destination && "bg-muted text-foreground",
                )}
              >
                <Icon className="size-4" />
                <span>{label}</span>
              </button>
            ))}
          </nav>
        </div>
      </div>
      <Dialog
        open={expanded !== null}
        onOpenChange={(open) => {
          if (!open) setExpanded(null);
        }}
      >
        <DialogContent className="w-[min(100%-2rem,960px)] max-w-[960px] overflow-hidden">
          <DialogHeader>
            <DialogTitle>
              {expanded === "file"
                ? workbook?.name
                : expanded
                  ? c[expanded]
                  : ""}
            </DialogTitle>
            <DialogDescription>
              {expanded === "file" ? c.readOnly : c.project}
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[72dvh] overflow-y-auto p-4">
            {expanded && resourceContent(expanded)}
          </div>
        </DialogContent>
      </Dialog>
    </main>
  );
}

function sampleRows(locale: PreviewLocale): BudgetRow[] {
  const c = COPY[locale];
  return [
    { id: "room", item: c.rowRoom, quantity: 1, unitCost: 120 },
    { id: "lunch", item: c.rowLunch, quantity: 8, unitCost: 15 },
    { id: "supplies", item: c.rowSupplies, quantity: 1, unitCost: 40 },
  ];
}

function Message({
  speaker,
  locale,
  children,
}: {
  speaker: Speaker | "you";
  locale: PreviewLocale;
  children: React.ReactNode;
}) {
  const c = COPY[locale];
  return (
    <article className="flex min-w-0 gap-3">
      {speaker === "you" ? (
        <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-medium">
          W
        </span>
      ) : (
        <AgentAvatar
          slug={SLUGS[speaker]}
          templateId={speaker === "office" ? "office" : undefined}
          name={c[speaker]}
          className="mt-0.5 size-8 shrink-0"
        />
      )}
      <div className="min-w-0 flex-1">
        <div className="mb-2 flex items-center gap-2">
          <span className="text-[13px] font-semibold">{c[speaker]}</span>
          {speaker !== "you" && (
            <span className="rounded bg-muted px-1 py-0.5 text-[9px] text-muted-foreground">
              AI
            </span>
          )}
        </div>
        <div className="space-y-3 text-sm leading-relaxed">{children}</div>
      </div>
    </article>
  );
}
