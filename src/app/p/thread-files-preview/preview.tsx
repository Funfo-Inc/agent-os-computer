"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Folder } from "lucide-react";
import * as React from "react";

import { WorkspaceTreePanel } from "@/components/chat/workspace-tree";
import type { WorkspaceEntry } from "@/components/shell/types";
import { WorkspaceFetchProvider } from "@/lib/api/workspace-fetch-context";
import { LocaleProvider, type Locale } from "@/lib/i18n";

/**
 * The chat Files card on made-up files, with no sign-in and no backend: the
 * listing and each file's bytes are answered here, at the widths the side
 * panel can take (240px by default, 520px at its widest, wider in wide mode).
 *
 * Nothing else may get through: this page has no agent computer in its
 * address, so the server would answer for whichever one the browser used last.
 */

const THREAD = "e479ac71-ccfb-4a92-93a0-62fe529149f2";

const INSPECT = `### 开发群
00:56 SYSTEM om_x100b7fdaace9b4a52c1d9c9d3276ffa
00:56 蘇炫羽 om_x100b7fd9cddb04192dfffe4d6adc667
00:59 喬恒越 om_x100b7fd9cddb04192dfffe4d6adc668
01:02 蘇炫羽 om_x100b7fd9cddb04192dfffe4d6adc669
01:04 SYSTEM om_x100b7fd9cddb04192dfffe4d6adc670
01:10 喬恒越 om_x100b7fd9cddb04192dfffe4d6adc671`;

const MESSAGES = `[
  {
    "chat": {
      "avatar": "https://s16-imfile-sg.feishucdn.com/static-resource/v1/v3_00a1",
      "chat_app_link": "https://applink.larksuite.com/client/chat/open",
      "name": "开发群"
    },
    "sender": "ou_5ad573a6411d72b8305fda3a9c15c70e"
  }
]`;

const CHATS = `{
  "ok": true,
  "identity": "user",
  "data": {
    "chats": [
      {
        "chat_id": "oc_a0553eda9014c201e6969b478895c230",
        "name": "开发群"
      }
    ]
  }
}`;

const REPORT = `# 週次レポート 12/1〜12/7

売上は前週比 +8.2%、客数は +3.1% でした。

## ハイライト
- 渋谷店のランチ売上が過去最高
- 新メニューの注文率 14%
- 口コミ返信は全件 24 時間以内

## 来週の予定
- 年末メニューの告知`;

const SALES = `店舗,売上,客数,客単価
渋谷店,1284000,612,2098
新宿店,1102500,548,2012
池袋店,986200,497,1984
横浜店,874300,455,1922
大宮店,652100,341,1912
合計,4899100,2453,1997`;

function minutesAgo(minutes: number) {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}

type MadeUpFile = { name: string; size: number; modifiedAt: string; text?: string; bytes?: "image" | "csv" };

const FILES: MadeUpFile[] = [
  { name: "inspect.txt", size: 1840, modifiedAt: minutesAgo(4), text: INSPECT },
  { name: "messages.json", size: 48213, modifiedAt: minutesAgo(9), text: MESSAGES },
  { name: "chats.json", size: 2210, modifiedAt: minutesAgo(31), text: CHATS },
  { name: "週次レポート.md", size: 3120, modifiedAt: minutesAgo(26 * 60), text: REPORT },
  { name: "店舗別売上_2026-12.csv", size: 912, modifiedAt: minutesAgo(27 * 60), bytes: "csv" },
  { name: "hero-banner.png", size: 284_113, modifiedAt: minutesAgo(3 * 24 * 60), bytes: "image" },
  { name: "提案書_2026年12月_最終版_v3_レビュー反映済み.pdf", size: 1_482_113, modifiedAt: minutesAgo(5 * 24 * 60) },
  { name: "standup-recording.mp3", size: 9_482_113, modifiedAt: minutesAgo(40 * 24 * 60) },
  { name: "landing-page.html", size: 18_230, modifiedAt: minutesAgo(400 * 24 * 60) },
];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

async function picture(): Promise<Blob> {
  const canvas = document.createElement("canvas");
  canvas.width = 960;
  canvas.height = 540;
  const pen = canvas.getContext("2d")!;
  const sky = pen.createLinearGradient(0, 0, 960, 540);
  sky.addColorStop(0, "#f6c177");
  sky.addColorStop(0.55, "#eb6f92");
  sky.addColorStop(1, "#31748f");
  pen.fillStyle = sky;
  pen.fillRect(0, 0, 960, 540);
  pen.fillStyle = "rgba(255,255,255,0.85)";
  pen.beginPath();
  pen.arc(700, 190, 90, 0, Math.PI * 2);
  pen.fill();
  pen.fillStyle = "rgba(25,23,36,0.55)";
  pen.beginPath();
  pen.moveTo(0, 540);
  pen.lineTo(260, 250);
  pen.lineTo(470, 430);
  pen.lineTo(640, 310);
  pen.lineTo(960, 540);
  pen.fill();
  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob!), "image/png"));
}

let shown = FILES.length;
let fetchInstalled = false;

function installFetch(): void {
  if (fetchInstalled) return;
  fetchInstalled = true;
  const original = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(href, window.location.origin);
    if (url.origin !== window.location.origin || !url.pathname.startsWith("/api/")) return original(input, init);
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (method !== "GET") return json({ error: "This is a preview: nothing is saved." }, 403);
    const path = url.searchParams.get("path") ?? "";
    if (url.pathname === "/api/w/preview/workspace") {
      if (!path) return json({ entries: [{ type: "directory", name: "skills", path: "skills", size: null, modifiedAt: null }] });
      const entries: WorkspaceEntry[] = FILES.slice(0, shown).map((file) => ({
        type: "file", name: file.name, path: `${path}/${file.name}`, size: file.size, modifiedAt: file.modifiedAt,
      }));
      return json({ entries });
    }
    if (url.pathname === "/api/w/preview/workspace/file") {
      const file = FILES.find((item) => path.endsWith(`/${item.name}`));
      if (file?.bytes === "image") return new Response(await picture(), { headers: { "Content-Type": "image/png" } });
      if (file?.bytes === "csv") return new Response(SALES, { headers: { "Content-Type": "text/csv" } });
      if (file?.text) return json({ path, size: file.size, content: file.text, mimeType: "text/plain" });
    }
    return json({ error: "Not available in this preview." }, 404);
  };
}

const WIDTHS = [240, 320, 420, 520, 760];

export function ThreadFilesPreview() {
  const [ready, setReady] = React.useState(false);
  const [locale, setLocale] = React.useState<Locale>("ja");
  const [count, setCount] = React.useState(FILES.length);
  const [height, setHeight] = React.useState(420);
  const [only, setOnly] = React.useState<number | null>(null);
  const [client] = React.useState(() => new QueryClient({ defaultOptions: { queries: { retry: false } } }));
  const [layouts, setLayouts] = React.useState<Record<number, "grid" | "tree">>({});
  React.useEffect(() => {
    installFetch();
    const query = new URLSearchParams(window.location.search);
    const number = (key: string) => (query.has(key) ? Number(query.get(key)) : null);
    if (query.get("locale")) setLocale(query.get("locale") as Locale);
    if (number("n") != null) { shown = number("n")!; setCount(shown); }
    if (number("h") != null) setHeight(number("h")!);
    if (number("w") != null) setOnly(number("w"));
    document.documentElement.classList.toggle("dark", query.get("dark") === "1");
    setReady(true);
  }, []);
  if (!ready) return null;
  const select = "h-8 rounded-md border bg-background px-2 text-xs";
  return (
    <QueryClientProvider client={client}>
      <LocaleProvider key={locale} initialLocale={locale}>
        <WorkspaceFetchProvider value={{ workspaceSlug: "preview", viewerUserId: "preview-user", getAuthHeaders: () => ({}) }}>
          <main className="min-h-dvh bg-background p-6 text-foreground">
            <div className="mb-5 flex flex-wrap items-center gap-2 text-xs">
              <select className={select} value={locale} onChange={(event) => setLocale(event.target.value as Locale)}>
                <option value="en">English</option>
                <option value="ja">日本語</option>
                <option value="zh-CN">中文</option>
              </select>
              <select className={select} value={count} onChange={(event) => {
                shown = Number(event.target.value);
                setCount(shown);
                void client.invalidateQueries();
              }}>
                {[0, 1, 3, 5, FILES.length].map((n) => <option key={n} value={n}>{n} files</option>)}
              </select>
              <select className={select} value={height} onChange={(event) => setHeight(Number(event.target.value))}>
                {[...new Set([220, 300, 420, 640, height])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n}px tall</option>)}
              </select>
              <button type="button" className={select} onClick={() => document.documentElement.classList.toggle("dark")}>
                Dark
              </button>
            </div>
            <div className="flex flex-wrap items-start gap-6">
              {WIDTHS.filter((width) => only == null || width === only).map((width) => (
                <div key={width}>
                  <p className="mb-1.5 text-[11px] text-muted-foreground">{width}px</p>
                  <aside data-panel={width} style={{ width, height }} className="flex min-h-0 flex-col overflow-hidden rounded-lg border bg-card">
                    <div className="flex shrink-0 items-center gap-2 border-b px-3 py-2">
                      <Folder className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Files</span>
                    </div>
                    <WorkspaceTreePanel
                      key={count}
                      agentSlug="researcher"
                      threadId={THREAD}
                      layout={layouts[width] ?? "grid"}
                      onLayoutChange={(layout) => setLayouts((current) => ({ ...current, [width]: layout }))}
                    />
                  </aside>
                </div>
              ))}
            </div>
          </main>
        </WorkspaceFetchProvider>
      </LocaleProvider>
    </QueryClientProvider>
  );
}
