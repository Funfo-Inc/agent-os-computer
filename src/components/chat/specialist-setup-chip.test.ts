import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { JSDOM } from "jsdom";
import { ChatComposerContext, type ChatCardSendOptions } from "./chat-composer-context";
import { CopilotRunStateContext } from "./run-state-context";
import { ChatStarterProvider } from "./use-start-agent-chat";
import { LocaleProvider } from "@/lib/i18n/context";
import { WorkspaceFetchProvider } from "@/lib/api/workspace-fetch-context";
import { setupKickoff, type SetupProgress } from "@/lib/specialists/dashboard-setup";
import type { SpecialistSetup } from "@/lib/specialists/types";
import { getSpecialistTemplate } from "@/lib/specialists/templates";

const reportsSetup: SpecialistSetup = {
  kickoff: { en: "Set up reports.", ja: "レポートを設定したいです。", "zh-CN": "设置报告。" },
  projectDashboard: { steps: [{
    id: "period",
    title: { en: "Reporting period", ja: "集計期間", "zh-CN": "报告周期" },
    hint: { en: "Choose a period.", ja: "期間を選びます。", "zh-CN": "选择周期。" },
  }] },
};

async function checkSetup(t: TestContext, slug: string, setup = getSpecialistTemplate(slug)!.setup!) {
  const dom = new JSDOM("<main></main>", { url: "https://example.test/hq/chat", pretendToBeVisual: true });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    Element: dom.window.Element,
    HTMLElement: dom.window.HTMLElement,
    Node: dom.window.Node,
    MutationObserver: dom.window.MutationObserver,
    getComputedStyle: dom.window.getComputedStyle,
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  // The popover selects its browser effects when its module first loads.
  const { SpecialistSetupChip } = await import("./specialist-setup-chip");
  const root = createRoot(document.querySelector("main")!);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  t.after(async () => {
    await act(() => root.unmount());
    client.clear();
    dom.window.close();
  });
  const visibleSession = "already-open";
  let sessionId: string | null = slug === "reports-current" ? visibleSession : null;
  const currentMessages: { text: string; options?: ChatCardSendOptions }[] = [];
  const starts: string[] = [],
    opens: string[] = [];
  const project = "f22538d5-c4b8-41df-a2ab-abc329bbca05";
  let projectId: string | null = null;
  let dashboardRequests = 0;
  let failStatus = false;
  let steps: SetupProgress | null = null;
  let stepRequests = 0;
  t.mock.method(globalThis, "fetch", async (path: string, init?: RequestInit) => {
    const url = "/api/w/hq/specialist-setup?agent=" + slug;
    if (path === url || path === url + "&steps=1") {
      const detailed = path !== url;
      if (detailed) stepRequests++;
      dashboardRequests++;
      if (failStatus) return new Response(null, { status: 503 });
      return Response.json({ started: Boolean(sessionId || projectId), projectId, page: "pages/" + slug + ".md", steps: detailed ? steps : undefined });
    }
    if (path === "/api/w/hq/chat/sessions/latest?surface=specialist-setup&agent=" + slug)
      return Response.json({ sessionId });
    assert.equal(path, "/api/w/hq/chat");
    const body = JSON.parse(String(init!.body));
    assert.equal(body.surface, "specialist-setup");
    assert.equal(body.agentId, slug);
    if (sessionId) assert.equal(body.sessionId, sessionId, "a follow-up must use the existing setup thread");
    starts.push(body.content);
    sessionId = body.sessionId;
    return new Response("started");
  });
  const chip = h(CopilotRunStateContext.Provider, {
    value: { sessionId: visibleSession, cancelGeneration: 0, running: false, latestToolCallId: null, dispatches: new Map() },
    children: h(ChatComposerContext.Provider, {
      value: async (text, options) => { currentMessages.push({ text, options }); },
      children: h(SpecialistSetupChip, { agentSlug: slug, setup }),
    }),
  });
  const starter = h(ChatStarterProvider, { onThreadStarted: (id: string) => opens.push(id), children: chip });
  const workspace = h(WorkspaceFetchProvider, {
    value: { workspaceSlug: "hq", viewerUserId: "member" },
    children: starter,
  });
  await act(() =>
    root.render(
      h(QueryClientProvider, { client }, h(LocaleProvider, { initialLocale: "ja", children: workspace })),
    ),
  );
  const button = document.querySelector("button")!;
  if (slug === "landing-page") {
    assert.equal(button.textContent, "セットアップ");
    assert.match(button.querySelector("img")!.src, /agent-os-mark/);
    await act(async () => button.click());
    await act(async () => button.click());
    assert.equal(dashboardRequests, 0);
    assert.deepEqual(starts, [setupKickoff(setup, "ja")]);
    assert.deepEqual(opens, [sessionId, sessionId]);
    return;
  }

  async function click(label: string) {
    const element = Array.from(document.querySelectorAll("button")).find((item) => item.textContent === label);
    assert.ok(element, label);
    await act(async () => element.click());
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
  }

  async function discuss(title: string) {
    const row = document.querySelector<HTMLButtonElement>(`button[aria-label="「${title}」についてエージェントに相談"]`);
    assert.ok(row);
    // Two clicks before the first lookup resolves should submit just once.
    await act(async () => { row.click(); row.click(); });
  }

  async function refresh() {
    await act(async () => {
      await client.invalidateQueries();
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }

  assert.equal(stepRequests, 0, "the closed chip only asks for overall setup status");
  assert.equal(button.textContent, "セットアップ");
  assert.match(button.querySelector("img")!.src, /agent-os-mark/);
  await click("セットアップ");
  assert.ok(button.querySelector(".bg-orange-500"));
  if (slug === "reports-current") {
    await discuss("集計期間");
    assert.deepEqual(currentMessages, [{ text: "セットアップの「集計期間」について相談したいです。", options: { keepDraft: true } }]);
    assert.deepEqual(starts, []);
    assert.deepEqual(opens, []);
    assert.equal(document.querySelector("ol"), null);
    return;
  }
  if (slug === "reports") {
    assert.match(document.body.textContent!, /ダッシュボードのセットアップ/);
    assert.match(document.body.textContent!, /集計期間/);
    assert.match(document.body.textContent!, /0 \/ 2 完了/);
    assert.doesNotMatch(document.body.textContent!, /計測プラン|有料|ブランド/);
    assert.equal(document.querySelector("a"), null);
    await discuss("集計期間");
    assert.deepEqual(starts, [setupKickoff(setup, "ja") + "\n\nセットアップの「集計期間」について相談したいです。"]);
    assert.deepEqual(opens, [sessionId]);
    steps = { period: "completed", brand: "completed" };
    await click("セットアップ");
    assert.match(document.body.textContent!, /1 \/ 2 完了/);
    assert.equal(document.querySelector("a"), null);
    projectId = project;
    await refresh();
    assert.match(document.body.textContent!, /2 \/ 2 完了/);
    assert.equal(document.querySelector("a")!.getAttribute("href"), "/hq/projects/" + project + "/pages/pages/reports.md");
    await discuss("ダッシュボード");
    assert.equal(starts.length, 2);
    assert.equal(starts[1], "セットアップの「ダッシュボード」について相談したいです。");
    assert.deepEqual(opens, [sessionId, sessionId]);
    assert.deepEqual(currentMessages, [], "the other visible conversation must not receive the request");
    return;
  }
  assert.match(document.body.textContent!, /0 \/ 6 完了/);
  assert.equal(document.querySelectorAll("ol li").length, 6);
  assert.deepEqual(starts, [], "reading the checklist does not send a message");
  await click("セットアップのチャットを開く");
  await click("セットアップ");
  assert.equal(button.title, "セットアップ中");
  assert.doesNotMatch(document.body.textContent!, /1 \/ 6 完了/, "starting a chat confirms no decisions");
  steps = { brand: "completed", competitors: "pending", questions: "completed", market: "in_progress" };
  await refresh();
  assert.match(document.body.textContent!, /2 \/ 6 完了/);
  const rows = Array.from(document.querySelectorAll("ol li"));
  assert.match(rows[0]!.textContent!, /ブランドと公式サイト.*完了/);
  assert.match(rows[1]!.textContent!, /比較する競合.*保留中/);
  assert.ok(rows[3]!.querySelector(".border-orange-500"));
  assert.ok(button.querySelector(".bg-orange-500"));
  assert.equal(document.querySelector("a"), null);
  await click("設定を続行");
  assert.deepEqual(starts, [setupKickoff(setup, "ja")]);
  assert.deepEqual(opens, [sessionId, sessionId]);

  projectId = project;
  await refresh();
  assert.equal(document.querySelector("a"), null, "the ready composer still shows only Setup");
  assert.equal(button.textContent, "セットアップ");
  assert.ok(button.querySelector(".bg-emerald-500"));
  await click("セットアップ");
  assert.equal(document.querySelector("a")!.getAttribute("href"), "/hq/projects/" + project + "/pages/pages/ai-visibility.md");
  assert.match(document.body.textContent!, /6 \/ 6 完了/);
  await click("設定を編集");
  assert.deepEqual(opens, [sessionId, sessionId, sessionId]);

  failStatus = true;
  await refresh();
  await click("セットアップ");
  assert.equal(document.querySelector("ol"), null);
  assert.ok(document.querySelector('[role="status"]'));
  failStatus = false;
  await click("再試行");
  assert.match(document.body.textContent!, /6 \/ 6 完了/);
}

test("Ivy's checklist follows the setup chat and dashboard and recovers from a failed status lookup", (t) => checkSetup(t, "ai-visibility"));
test("Lea starts and resumes localized setup without requesting a dashboard", (t) => checkSetup(t, "landing-page"));
test("a second dashboard template uses its own steps, progress, kickoff and dashboard link", (t) => checkSetup(t, "reports", reportsSetup));
test("discussing a step in the open setup conversation uses its composer and preserves the draft", (t) => checkSetup(t, "reports-current", reportsSetup));
