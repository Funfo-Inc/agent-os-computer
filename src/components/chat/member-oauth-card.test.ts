import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { act, createElement as h } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { JSDOM } from "jsdom";

import { WorkspaceFetchProvider } from "@/lib/api/workspace-fetch-context";
import type { GoogleOwnAppView } from "@/lib/connections/google-own-app";
import { LocaleProvider } from "@/lib/i18n/context";
import type { Locale } from "@/lib/i18n";

import { MemberOAuthConnectionCard } from "./member-oauth-card";

// What a Google card calls the Google Cloud project it signs in through, and
// what its first-time setup sends (docs/integrations/google-own-app.md,
// "Names"). The card is the real one; its status and its save are answered
// here, as the lane route would.

const TENANT = "00000000-0000-4000-8000-000000000001";
const FIRST = "123456789012-a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6.apps.googleusercontent.com";
const SAME_PROJECT = "123456789012-z9y8x7w6v5u4t3s2r1q0p9o8n7m6l5k4.apps.googleusercontent.com";
const OTHER_PROJECT = "987654321098-q7r8s9t0u1v2w3x4y5z6a7b8c9d0e1f2.apps.googleusercontent.com";
const SECRET = "GOCSPX-abcdefghijklmnopqrstuvwxyz0123";

type App = { clientId: string; name: string };
/** A project saved with no name: the server answers its client id as the name. */
const unnamed = (clientId: string): App => ({ clientId, name: clientId });

function googleApp(apps: App[], connectedClientId: string | null = null, mac = false): GoogleOwnAppView {
  return {
    apps,
    clientId: (apps.find((app) => app.clientId === connectedClientId) ?? apps[0])?.clientId ?? null,
    connectedClientId,
    apisOff: [],
    enableUrl: null,
    optional: !mac,
    canChange: true,
    callbackUrl: mac ? null : "https://www.agent-os.sh/api/gws/oauth/callback",
  };
}

async function mount(
  t: TestContext,
  view: GoogleOwnAppView,
  options: { variant?: "section" | "row" | "reconnect"; locale?: Locale; connected?: boolean } = {},
) {
  const dom = new JSDOM("<main></main>", { url: "https://example.test/acme/chat" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    getComputedStyle: dom.window.getComputedStyle,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  // The sign-in opens in a new window; there is none to open here.
  dom.window.open = () => null;
  const posts: Record<string, unknown>[] = [];
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const path = typeof input === "string" ? input : input instanceof URL ? input.pathname : input.url;
    if (path === "/api/admin/tenants") return Response.json({ tenants: [{ id: TENANT, slug: "acme" }] });
    assert.ok(path.includes(`/admin/tenants/${TENANT}/connections/gws`), path);
    if ((init?.method ?? "GET") === "POST") {
      posts.push(JSON.parse(String(init!.body)) as Record<string, unknown>);
      return Response.json({ authUrl: "https://accounts.google.com/o/oauth2/v2/auth?made-up" });
    }
    return Response.json({
      status: options.connected ? "active" : "disconnected",
      accountEmail: options.connected ? "sam@example.com" : null,
      error: null,
      source: options.connected ? "agent" : null,
      canManage: true,
      shared: false,
      googleApp: view,
    });
  });
  // Loaded only now: React decides whether it can hear an `input` event when
  // it first loads, by looking for a document.
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(dom.window.document.querySelector("main")!);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });
  t.after(async () => {
    await act(() => root.unmount());
    client.clear();
    dom.window.close();
  });
  const card = h(MemberOAuthConnectionCard, { provider: "gws", agentSlug: "sam", variant: options.variant ?? "section" });
  const workspace = h(WorkspaceFetchProvider, { value: { workspaceSlug: "acme" }, children: card });
  await act(async () => {
    root.render(
      h(QueryClientProvider, { client }, h(LocaleProvider, { initialLocale: options.locale ?? "en", children: workspace })),
    );
  });
  // The tenant, then the card's status: nothing, or "Loading…", until both answered.
  const loaded = () => (dom.window.document.querySelector("main")!.textContent ?? "").replace("Loading…", "") !== "";
  for (let turn = 0; turn < 40 && !loaded(); turn++) {
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 5))));
  }
  assert.ok(loaded(), "the card loaded its status");
  const doc = dom.window.document;
  return {
    doc,
    posts,
    /** What a person reads on the card: its text, without tooltips. */
    text: () => doc.querySelector("main")!.textContent ?? "",
    box: () => doc.querySelector('[role="group"]'),
    type: async (field: HTMLInputElement, value: string) => {
      Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(field, value);
      await act(async () => void field.dispatchEvent(new dom.window.Event("input", { bubbles: true })));
    },
    press: async (label: RegExp) => {
      const button = [...doc.querySelectorAll("button")].find((b) => label.test(b.textContent ?? ""));
      assert.ok(button, String(label));
      await act(async () => {
        button.click();
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    },
  };
}

test("a saved project with a name is shown by its name", async (t) => {
  const card = await mount(t, googleApp([{ clientId: FIRST, name: "Acme Workspace" }]));
  assert.match(card.box()!.textContent ?? "", /^Google Cloud projectManageAcme Workspace$/);
  assert.doesNotMatch(card.text(), /googleusercontent|Project number/);
});

test("a saved project with no name is shown by its project number, not its client id", async (t) => {
  const card = await mount(t, googleApp([unnamed(FIRST)]));
  assert.match(card.box()!.textContent ?? "", /^Google Cloud projectManageProject number123456789012$/);
  // The id that used to wrap over three lines is nowhere in what the card says.
  assert.doesNotMatch(card.text(), /googleusercontent|a1b2c3d4/);
  // It is still the number's tooltip, and Keychain is one link away.
  assert.equal(card.box()!.querySelector("[title]:not(a)")!.getAttribute("title"), FIRST);
  assert.equal(card.box()!.querySelector("a")!.getAttribute("href"), "/acme/settings/keychain?item=google-app");
});

test("the project number is labelled in the person's language", async (t) => {
  const ja = await mount(t, googleApp([unnamed(FIRST)]), { locale: "ja" });
  assert.match(ja.box()!.textContent ?? "", /Google Cloud プロジェクト管理プロジェクト番号123456789012$/);
  const zh = await mount(t, googleApp([unnamed(FIRST)]), { locale: "zh-CN" });
  assert.match(zh.box()!.textContent ?? "", /Google Cloud 项目管理项目编号123456789012$/);
});

test("with several saved projects the picker names each so that no two read the same", async (t) => {
  // Two with the same name, in different projects: the project number tells them apart.
  const sameName = await mount(
    t,
    googleApp([
      { clientId: FIRST, name: "Acme" },
      { clientId: OTHER_PROJECT, name: "Acme" },
    ]),
  );
  const picker = sameName.box()!.querySelector("button")!;
  assert.equal(picker.textContent, "Acme · 123456789012");
  assert.equal(picker.getAttribute("aria-label"), "Google Cloud project · Acme · 123456789012");
  assert.equal(sameName.box()!.querySelector("label")!.getAttribute("for"), picker.id);

  // Two unnamed clients of one project: the start of each client's own part.
  const sameProject = await mount(t, googleApp([unnamed(FIRST), unnamed(SAME_PROJECT)]));
  assert.equal(sameProject.box()!.querySelector("button")!.textContent, "Project number 123456789012 · a1b2c3d4…");
  assert.doesNotMatch(sameProject.text(), /googleusercontent/);
});

test("a connected card names the project it is connected through, even one that is no longer saved", async (t) => {
  const named = await mount(t, googleApp([{ clientId: FIRST, name: "Acme Workspace" }], FIRST), { connected: true });
  assert.match(named.text(), /Google accountConnected sam@example\.comGoogle Cloud projectAcme Workspace/);

  const noName = await mount(t, googleApp([unnamed(FIRST)], FIRST), { connected: true });
  assert.match(noName.text(), /Google Cloud projectProject number 123456789012/);
  assert.doesNotMatch(noName.text(), /googleusercontent/);

  // Connected through a project that was since removed from Keychain.
  const removed = await mount(t, googleApp([{ clientId: FIRST, name: "Acme Workspace" }], OTHER_PROJECT), {
    connected: true,
  });
  assert.match(removed.text(), /Google Cloud projectProject number 987654321098/);
  const reconnect = await mount(t, googleApp([{ clientId: FIRST, name: "Acme Workspace" }], OTHER_PROJECT), {
    connected: true,
    variant: "reconnect",
  });
  assert.match(reconnect.text(), /Currently connected through Project number 987654321098\./);
  assert.doesNotMatch(reconnect.text(), /googleusercontent/);
});

test("the first setup saves the project under the name on the form, beside the keys that sign in", async (t) => {
  // The Mac app with no project yet: the card is the setup form.
  const card = await mount(t, googleApp([], null, true));
  const field = (selector: string) => card.doc.querySelector<HTMLInputElement>(selector)!;
  const file = JSON.stringify({ installed: { client_id: FIRST, project_id: "sam-google-481203", client_secret: SECRET } });
  await card.type(field('input[aria-label="Client ID"]'), file);
  // Google's file names its project: offered as the name.
  assert.equal(field('input[maxlength="80"]').value, "sam-google-481203");
  await card.type(field('input[maxlength="80"]'), "Acme Workspace");
  await card.press(/Save and sign in with Google/);
  assert.deepEqual(card.posts, [
    { agentSlug: "sam", clientId: FIRST, clientSecret: SECRET, googleAppName: "Acme Workspace" },
  ]);
});

test("a first setup with no name sends the keys alone", async (t) => {
  const card = await mount(t, googleApp([], null, true));
  const field = (selector: string) => card.doc.querySelector<HTMLInputElement>(selector)!;
  await card.type(field('input[aria-label="Client ID"]'), FIRST);
  await card.type(field('input[aria-label="Client secret"]'), SECRET);
  await card.press(/Save and sign in with Google/);
  assert.deepEqual(card.posts, [{ agentSlug: "sam", clientId: FIRST, clientSecret: SECRET }]);
});

test("signing in through a saved project sends which one, and never a name", async (t) => {
  const card = await mount(t, googleApp([unnamed(FIRST)]));
  await card.press(/Sign in with Google/);
  assert.deepEqual(card.posts, [{ agentSlug: "sam", googleAppId: FIRST }]);
});
