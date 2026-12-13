"use client";

import * as React from "react";
import { HttpAgent } from "@ag-ui/client";
import { CopilotChatMessageView, CopilotKitProvider, type Message } from "@copilotkit/react-core/v2";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ChevronDown, Moon, Sun } from "lucide-react";
import { AgentOsCopilotAssistantMessage } from "@/components/chat/agent-os-copilot-assistant-message";
import { AgentOsCopilotToolRenderers } from "@/components/chat/tool-cards";
import { renderStableThreadMessages } from "@/components/chat/thread-scroll-view";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { ChatComposerContext } from "@/components/chat/chat-composer-context";
import { LocaleProvider, type Locale } from "@/lib/i18n";
import { WorkspaceFileRefProvider } from "@/components/chat/workspace-file-ref-context";
import { WorkspaceFetchProvider } from "@/lib/api/workspace-fetch-context";
import { chatKeys, workspacePreviewKeys } from "@/lib/query/keys";
import { parseMapVisual, parseProductsVisual } from "@/lib/chat/visual-artifact";

import type { PreviewFixture } from "./fixtures";

const agents = { default: new HttpAgent({ url: "/unused-preview-agent" }) };
const languages: Record<Locale, string> = { en: "English", ja: "日本語", "zh-CN": "简体中文" };
type Fixture = PreviewFixture & { sha256: string };

export function ChatVisualsPreview({ fixtures, fileExample }: { fixtures: Fixture[]; fileExample: boolean }) {
  const report = fixtures.find(f => f.path.endsWith("/sales-dashboard.html"))!;
  const exampleWorkspace = "chat-visuals-preview";
  const [selectionDemo, setSelectionDemo] = React.useState(false);
  const [mounted, setMounted] = React.useState(false);
  const [locale, setLocale] = React.useState<Locale>("en");
  const [dark, setDark] = React.useState(false);
  const [client] = React.useState(() => {
    // Fixtures use the real renderer without trying to refetch tenant files
    // when the reviewer returns to the tab or switches the locale.
    const query = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, refetchOnReconnect: false, refetchOnMount: false } } });
    for (const f of fixtures) query.setQueryData(chatKeys.visual("current", "preview", f.path, f.sha256), { bytes: new TextEncoder().encode(f.content), content: f.content, map: f.kind === "map" ? parseMapVisual(JSON.parse(f.content)) : null, products: f.kind === "products" ? parseProductsVisual(JSON.parse(f.content)) : null });
    const reportKey = workspacePreviewKeys.file(`preview:${report.path}`, exampleWorkspace);
    query.setQueryDefaults(reportKey, { staleTime: Infinity });
    query.setQueryData(reportKey, { path: report.path, contentType: "text/html", content: report.content });
    return query;
  });
  React.useEffect(() => { document.documentElement.classList.toggle("dark", dark); }, [dark]);
  // CopilotKit's server/client provider trees assign different useId paths to
  // preloaded messages. Real chat loads messages after mount; match it here.
  React.useEffect(() => { setMounted(true); }, []);
  const messages = React.useMemo<Message[]>(() => fileExample ? [
    { id: "ask", role: "user", content: report.prompt },
    { id: "report", role: "assistant", content: "**Weekly sales report:** [sales-dashboard.html](outputs/sales-dashboard.html)" },
  ] : [
    { id: "u", role: "user", content: fixtures[0].prompt },
    { id: "prep", role: "assistant", content: "I’ll put the places on a map so you can explore each stop." },
    { id: "write", role: "assistant", toolCalls: [{ id: "write", type: "function", function: { name: "mastra_workspace_write_file", arguments: JSON.stringify({ path: fixtures[0].path }) } }] },
    { id: "write-result", role: "tool", toolCallId: "write", content: "File saved" },
    ...fixtures.flatMap<Message>((fixture, index) => [
      ...(index ? [{ id: `user-${index}`, role: "user" as const, content: fixture.prompt }] : []),
      { id: `visual-${index}`, role: "assistant", toolCalls: [{ id: `visual-${index}`, type: "function", function: { name: "present_visual", arguments: JSON.stringify({ path: fixture.path }) } }] },
      { id: `visual-result-${index}`, role: "tool", toolCallId: `visual-${index}`, content: JSON.stringify({ shown: true, kind: fixture.kind, title: fixture.title, agentSlug: "preview", path: fixture.path, sha256: fixture.sha256 }) },
      { id: `answer-${index}`, role: "assistant", content: fixture.takeaway },
    ]),
  ], [fileExample, fixtures, report]);
  const thread = <CopilotChatMessageView messages={messages} assistantMessage={AgentOsCopilotAssistantMessage}>{renderStableThreadMessages}</CopilotChatMessageView>;
  return <LocaleProvider key={locale} initialLocale={locale}><QueryClientProvider client={client}>
    <ChatComposerContext.Provider value={async () => { setSelectionDemo(true); }}><main className="min-h-svh bg-background px-3 py-6 text-foreground sm:px-6">
      <div className="mx-auto mb-6 flex max-w-3xl flex-wrap items-center gap-3 border-b pb-4">
        <div className="min-w-0 flex-1"><h1 className="text-sm font-semibold tracking-tight">Interactive answers</h1><p className="mt-1 text-xs text-muted-foreground">{fileExample ? "Saved HTML report · sample data" : "Design preview · sample conversations · live map tiles"}</p></div>
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" aria-label="Language" className="gap-3 text-xs max-md:h-10">{languages[locale]}<ChevronDown className="size-3.5 text-muted-foreground" /></Button>} />
          <DropdownMenuContent align="end">
            <DropdownMenuRadioGroup value={locale} onValueChange={(value) => setLocale(value as Locale)}>
              {Object.entries(languages).map(([value, label]) => <DropdownMenuRadioItem key={value} value={value} className="min-h-8 text-xs max-md:min-h-10">{label}</DropdownMenuRadioItem>)}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button variant="ghost" size="icon" aria-label="Toggle theme" onClick={() => setDark(!dark)}>{dark ? <Sun className="size-4" /> : <Moon className="size-4" />}</Button>
      </div>
      <div className="mx-auto max-w-3xl">
        {mounted && <CopilotKitProvider agents__unsafe_dev_only={agents} showDevConsole={false}>
          <AgentOsCopilotToolRenderers />
          {fileExample ? (
            <WorkspaceFetchProvider value={{ workspaceSlug: exampleWorkspace, viewerUserId: "preview" }}>
              <WorkspaceFileRefProvider agentSlug="preview" threadId="sample">{thread}</WorkspaceFileRefProvider>
            </WorkspaceFetchProvider>
          ) : thread}
        </CopilotKitProvider>}
      </div>
      {selectionDemo && <p role="status" className="mx-auto mt-4 max-w-3xl text-xs text-muted-foreground">{locale === "zh-CN" ? "仅演示选择效果，未发送购买请求。" : locale === "ja" ? "プレビュー内の選択です。購入依頼は送信していません。" : "Demo selection only. No purchase request was sent."}</p>}
    </main></ChatComposerContext.Provider>
  </QueryClientProvider></LocaleProvider>;
}
