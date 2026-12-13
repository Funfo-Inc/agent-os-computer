"use client";

import * as React from "react";
import { ClipboardCopy, Download, ExternalLink, HardDrive, Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { FilePreviewFrame } from "@/components/workspace-preview/modal";
import { HtmlRenderer } from "@/components/workspace-preview/renderers/html";
import { FileSharePanel, type SharedFileInfo } from "@/components/workspace-preview/share-file";
import { LocaleProvider, useT } from "@/lib/i18n";
import type { Locale } from "@/lib/i18n/locales";

export function FilePreviewDemo({ html }: { html: string }) {
  const [open, setOpen] = React.useState(true);
  const [theme, setTheme] = React.useState<"light" | "dark">("light");
  const [locale, setLocale] = React.useState<Locale>("en");
  React.useEffect(() => {
    const query = new URLSearchParams(location.search);
    if (query.get("theme") === "dark") setTheme("dark");
    if (query.get("lang") === "ja" || query.get("lang") === "zh-CN") setLocale(query.get("lang") as Locale);
  }, []);
  React.useEffect(() => { document.documentElement.classList.toggle("dark", theme === "dark"); }, [theme]);
  return <LocaleProvider key={locale} initialLocale={locale}>
    <main className="min-h-dvh bg-muted/30 p-8">
      <p className="text-xs text-muted-foreground">Design preview · Sample data · Sharing is simulated; nothing is uploaded.</p>
      <h1 className="my-6 text-2xl font-semibold">File preview & public snapshots</h1>
      <div className="flex flex-wrap gap-3"><Button onClick={() => setOpen(true)}>Open file</Button><Button variant="outline" onClick={() => setTheme(theme === "light" ? "dark" : "light")}>Toggle theme</Button><select aria-label="Language" value={locale} onChange={event => setLocale(event.target.value as Locale)}><option value="en">English</option><option value="ja">日本語</option><option value="zh-CN">简体中文</option></select></div>
    </main>
    <FilePreviewFrame open={open} onClose={() => setOpen(false)} name="September 2026 · Enquiry sources.html" path="outputs/September 2026 · Enquiry sources.html" actions={<DemoActions html={html} />}>
      <HtmlRenderer inlineUrl="" text={html} theme={theme} />
    </FilePreviewFrame>
  </LocaleProvider>;
}

function DemoActions({ html }: { html: string }) {
  const t = useT();
  const [publication, setPublication] = React.useState<SharedFileInfo | null>(null);
  const [blobUrl, setBlobUrl] = React.useState("");
  React.useEffect(() => {
    const url = URL.createObjectURL(new Blob([html], { type: "text/html" }));
    setBlobUrl(url); return () => URL.revokeObjectURL(url);
  }, [html]);
  const save = () => setPublication({ publicId: "sample", filename: "Sample report.html", sizeBytes: html.length, updatedAt: new Date().toISOString() });
  return <div className="flex items-center gap-1">
    <Button size="icon-sm" variant="ghost" title={t("Copy contents")} aria-label={t("Copy contents")} onClick={() => void navigator.clipboard.writeText(html)}><ClipboardCopy className="size-4" /></Button>
    <Button size="icon-sm" variant="ghost" disabled title="Unavailable in the sample preview" aria-label={t("Add to Drive")}><HardDrive className="size-4" /></Button>
    <Button size="icon-sm" variant="ghost" nativeButton={false} render={<a href={blobUrl} target="_blank" rel="noopener noreferrer" title={t("Open in new tab")} aria-label={t("Open in new tab")} />}><ExternalLink className="size-4" /></Button>
    <Button size="icon-sm" variant="ghost" nativeButton={false} render={<a href={blobUrl} download="Sample report.html" title={t("Download")} aria-label={t("Download")} />}><Download className="size-4" /></Button>
    <span className="mx-1 h-5 w-px bg-border" aria-hidden />
    <Popover><PopoverTrigger render={<Button size="sm"><Link2 className="size-3.5" />{t("Share")}</Button>} /><PopoverContent align="end" className="w-[min(360px,calc(100vw-32px))] p-4">
      <p className="mb-3 text-[11px] text-muted-foreground">Demo only · No upload or public link is created.</p>
      <FileSharePanel publication={publication} url={publication ? "https://example.test/p/files/sample" : null} canPublish loading={false} pending={false} error={null} onPublish={save} onUpdate={save} onRevoke={() => setPublication(null)} onRetry={() => {}} />
    </PopoverContent></Popover>
  </div>;
}
