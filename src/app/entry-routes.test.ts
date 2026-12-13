import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { NextRequest, NextResponse } from "next/server";
import ts from "typescript";

import { LANDING_SPECIALISTS } from "@/components/landing/talent-catalog";

// Exercise the actual route functions with auth/storage at their boundaries.
// Transpile in isolation so next/font and server-only need no Next server.
function loadRoute<T>(path: string, mocks: Record<string, unknown>): T {
  const filename = resolve(__dirname, path);
  const { outputText } = ts.transpileModule(readFileSync(filename, "utf8"), {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  });
  const routeModule = { exports: {} };
  const require = createRequire(filename);
  runInNewContext(outputText, {
    module: routeModule,
    exports: routeModule.exports,
    require: (id: string) => Object.hasOwn(mocks, id) ? mocks[id] : require(id),
    URL,
    console,
  }, { filename });
  return routeModule.exports as T;
}

const user = { id: "test-user", email: null, user_metadata: { locale: "zh-CN", username: "tester" } };
const redirect = (path: string) => { throw new Error(`redirect:${path}`); };
const server = (signedIn: boolean) => ({
  supabaseServer: async () => ({ auth: {
    getUser: async () => ({ data: { user: signedIn ? user : null } }),
    exchangeCodeForSession: async () => ({ error: null }),
  } }),
  supabaseAdmin: () => { throw new Error("unexpected admin access"); },
});
const shell = () => null;
const landing = () => null;

for (const signedIn of [false, true]) {
  test(`/ renders the landing page with signedIn=${signedIn}, without workspace lookup`, async () => {
    const font = () => ({ variable: "font-test" });
    const { default: page } = loadRoute<typeof import("./page")>("page.tsx", {
      "next/font/google": { Comic_Neue: font, Noto_Sans_JP: font, Noto_Sans_SC: font },
      "next/headers": { headers: async () => new Headers({ "accept-language": "en" }), cookies: async () => new Map() },
      "@/lib/supabase/server": server(signedIn),
      "@/components/landing/landing-page": { LandingPage: landing },
      "@/lib/api/current-tenant": { workspaceForRootRedirect: () => { throw new Error("unexpected workspace lookup"); } },
    });
    const rendered = await page({ searchParams: Promise.resolve({}) });
    // The landing page, after the script that sends the Mac app's window on to the app.
    const children: { type: unknown; props: Record<string, unknown> }[] = [rendered.props.children].flat();
    const result = children.find((child) => child?.type === landing) as { props: Record<string, any> } | undefined;
    assert.ok(result, "the landing page is rendered");
    assert.equal(children[0]?.type, "script");
    assert.equal(result.props.signedIn, signedIn);
    assert.deepEqual(Array.from(result.props.specialists, (specialist: { slug: string }) => specialist.slug), LANDING_SPECIALISTS.map((specialist) => specialist.slug));
    assert.equal(result.props.locale, signedIn ? "zh-CN" : "en");
    // Tests run outside Vercel's production deployment: nothing reports.
    assert.equal(result.props.gtmContainerId, null);
  });
}

function appPage(signedIn: boolean, workspace: unknown) {
  return loadRoute<typeof import("./app/page")>("app/page.tsx", {
    "next/navigation": { redirect },
    "@/components/onboarding/app-shell-with-onboarding": { AppShellWithOnboarding: shell },
    "@/lib/api/current-tenant": { workspaceForRootRedirect: async () => workspace },
    "@/lib/supabase/server": server(signedIn),
    "@/lib/workspace-creation": { canCreateWorkspace: () => false },
  }).default;
}

test("the Mac's cloud creation link opens the form only for a permitted cloud account", async () => {
  const dialog = () => null;
  const page = (signedIn: boolean, permitted: boolean, local = false) =>
    loadRoute<typeof import("./app/computers/new/page")>("app/computers/new/page.tsx", {
      "next/navigation": { redirect },
      "@/lib/local-edition": { isLocalEdition: () => local },
      "@/lib/supabase/server": server(signedIn),
      "@/lib/workspace-creation": {
        NEW_CLOUD_COMPUTER_PATH: "/app/computers/new",
        canCreateWorkspace: () => permitted,
      },
      "@/components/runtime/create-computer-dialog": { CreateComputerDialog: dialog },
    }).default();

  await assert.rejects(page(false, false), /redirect:\/login\?next=%2Fapp%2Fcomputers%2Fnew/);
  await assert.rejects(page(true, false), /redirect:\/app$/);
  await assert.rejects(page(true, true, true), /redirect:\/app$/);
  const form = await page(true, true);
  assert.equal(form.props.initialLocale, "zh-CN");
  assert.equal(form.props.children.type, dialog);
});

for (const kind of ["privacy", "terms"] as const) {
  test(`/${kind} renders signed out and negotiates its language like the landing page`, async () => {
    const legalPage = () => null;
    const load = (acceptLanguage: string | null, cookie?: string) =>
      loadRoute<typeof import("./privacy/page")>(`${kind}/page.tsx`, {
        "next/headers": {
          headers: async () => new Headers(acceptLanguage ? { "accept-language": acceptLanguage } : {}),
          cookies: async () => new Map(cookie ? [["agent-os.landing_locale", { value: cookie }]] : []),
        },
        "@/components/legal/legal-document": { LegalDocumentPage: legalPage },
      });
    const cases: [string | null, string | undefined, string | undefined, string][] = [
      ["en-US,en;q=0.9", undefined, undefined, "en"],
      ["en-US", undefined, "zh-CN", "zh-CN"],
      ["en-US", "ja", undefined, "ja"],
      [null, undefined, undefined, "ja"],
    ];
    for (const [acceptLanguage, cookie, lang, expected] of cases) {
      const route = load(acceptLanguage, cookie);
      const searchParams = Promise.resolve(lang ? { lang } : {});
      const result = await route.default({ searchParams });
      assert.equal(result.type, legalPage);
      assert.equal(result.props.kind, kind);
      assert.equal(result.props.locale, expected);
      const metadata = await route.generateMetadata({ searchParams: Promise.resolve(lang ? { lang } : {}) });
      assert.equal(metadata.alternates?.canonical, `/${kind}?lang=${expected}`);
    }
  });
}

test("/app requires login and returns there after authentication", async () => {
  await assert.rejects(appPage(false, { ok: false, status: 401 })(), /redirect:\/login\?next=%2Fapp/);
});

test("/app sends a member to their selected workspace", async () => {
  await assert.rejects(appPage(true, { ok: true, slug: "acme" })(), /redirect:\/acme$/);
});

test("/app renders onboarding for a signed-in user without a workspace", async () => {
  const result = await appPage(true, { ok: false, status: 409 })();
  assert.equal(result.type, shell);
  assert.equal(result.props.needsOnboarding, true);
  assert.equal(result.props.workspaceTenantId, "");
});

test("signed-in login enters the app by default and keeps explicit return paths", async () => {
  const { default: page } = loadRoute<typeof import("./login/page")>("login/page.tsx", {
    "./page.module.css": { default: { page: "login-page" } },
    "next/navigation": { redirect },
    "@/lib/supabase/server": server(true),
    "@/components/auth/login-form": { LoginForm: () => null },
    "@/components/auth/login-page-copy": { LoginPageCopy: () => null, LoginLegalLinks: () => null },
  });
  for (const [next, expected] of [[undefined, "/app"], ["/", "/"], ["/acme/hq", "/acme/hq"]]) {
    await assert.rejects(page({ searchParams: Promise.resolve({ next }) }), (error: unknown) => {
      assert.equal((error as Error).message, `redirect:${expected}`);
      return true;
    });
  }
});

test("magic-link callback defaults to app entry and preserves a deep link", async () => {
  const { GET } = loadRoute<typeof import("./auth/callback/route")>("auth/callback/route.ts", {
    "@/lib/supabase/server": server(true),
    "@/lib/api/current-tenant": {},
    "@/lib/serverless/codex-callback": { isCodexAuthCallback: () => false },
  });
  for (const [query, target] of [["", "/app"], ["&next=%2Facme%2Fhq", "/acme/hq"], ["&next=%2F%2Fexample.com", "/app"]]) {
    const response = await GET(new NextRequest(`https://agent-os.test/auth/callback?code=test${query}`));
    assert.equal(response.headers.get("location"), `https://agent-os.test${target}`);
  }
});

test("proxy keeps only the exact homepage and legal pages public while protecting app and workspace paths", async () => {
  const { proxy } = loadRoute<typeof import("../proxy")>("../proxy.ts", {
    "@/lib/supabase/middleware": {
      updateSession: async () => ({ response: NextResponse.next(), user: null }),
    },
  });
  for (const path of ["/", "/privacy", "/terms?lang=en"]) {
    const page = await proxy(new NextRequest(`https://agent-os.test${path}`));
    assert.equal(page.status, 200, path);
    assert.equal(page.headers.get("location"), null, path);
  }
  for (const path of ["/app", "/acme/hq?thread=1", "/application", "/app/filesx", "/app/settings", "/privacy/settings", "/termsx"]) {
    const response = await proxy(new NextRequest(`https://agent-os.test${path}`));
    const location = new URL(response.headers.get("location")!);
    assert.equal(location.pathname, "/login");
    assert.equal(location.searchParams.get("next"), path);
  }
  // An agent file link may be public, so its page gates itself.
  const fileLink = await proxy(new NextRequest(`https://agent-os.test/app/files/${"a".repeat(32)}`));
  assert.equal(fileLink.headers.get("location"), null);
});

test("the app slug is unavailable and cannot reach workspace provisioning", async () => {
  const routes = loadRoute<typeof import("./api/admin/tenants/route")>("api/admin/tenants/route.ts", {
    "@/env": { serverEnv: () => ({}) },
    "@/lib/api/runtime-provisioning": {},
    "@/lib/api/current-tenant": {},
    "@/lib/feed/channels": {},
    "@/lib/onboarding/entry": {},
    "@/lib/supabase/server": server(true),
    "@/lib/workspace-creation": { canCreateWorkspace: () => true },
  });
  const availability = await routes.GET(new NextRequest("https://agent-os.test/api/admin/tenants?slug=app"));
  assert.equal(availability.status, 200);
  assert.equal((await availability.json()).available, false);
  const creation = await routes.POST(new NextRequest("https://agent-os.test/api/admin/tenants", {
    method: "POST",
    body: JSON.stringify({ slug: "app" }),
    headers: { "Content-Type": "application/json" },
  }));
  assert.equal(creation.status, 409);
});

// The agreement form posts to fixed addresses, not a server action: an action
// posts to whatever address the router shows, which was often an already
// loaded `/<slug>/hq` page, and failed there.
function agreementServer(signedIn: boolean, writes: unknown[] = [], signOuts: unknown[] = []) {
  const person = { id: "test-user", app_metadata: {}, user_metadata: {} };
  return {
    supabaseServer: async () => ({ auth: {
      getUser: async () => ({ data: { user: signedIn ? person : null }, error: null }),
      signOut: async (options: unknown) => { signOuts.push(options); return { error: null }; },
    } }),
    supabaseAdmin: () => ({ auth: { admin: {
      updateUserById: async (id: string, attributes: unknown) => { writes.push({ id, attributes }); return { error: null }; },
    } } }),
  };
}

function agreementPost(path: string, fields: Record<string, string>, origin: string | null = "https://agent-os.test") {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return new NextRequest(`https://agent-os.test${path}`, {
    method: "POST",
    body: form,
    headers: origin ? { origin } : {},
  });
}

test("agreeing posts to a fixed address and continues to the original page", async () => {
  const { LEGAL_VERSION } = await import("@/lib/auth/legal-agreement");
  const fields = { next: "/acme/hq?thread=1", version: LEGAL_VERSION, locale: "ja", accepted: "yes" };
  const writes: { id: string; attributes: { app_metadata: { legal_acceptance: { version: string; locale: string } } } }[] = [];
  const accept = (signedIn: boolean) => loadRoute<typeof import("./auth/agreement/accept/route")>(
    "auth/agreement/accept/route.ts", { "@/lib/supabase/server": agreementServer(signedIn, writes) }).POST;

  const accepted = await accept(true)(agreementPost("/auth/agreement/accept", fields));
  assert.equal(accepted.status, 303);
  assert.equal(accepted.headers.get("location"), "https://agent-os.test/acme/hq?thread=1");
  assert.equal(writes.length, 1);
  assert.equal(writes[0]!.id, "test-user");
  assert.equal(writes[0]!.attributes.app_metadata.legal_acceptance.version, LEGAL_VERSION);
  assert.equal(writes[0]!.attributes.app_metadata.legal_acceptance.locale, "ja");

  const unchecked = await accept(true)(agreementPost("/auth/agreement/accept", { ...fields, accepted: "" }));
  const back = new URL(unchecked.headers.get("location")!);
  assert.equal(unchecked.status, 303);
  assert.equal(back.pathname, "/auth/agreement");
  assert.equal(back.searchParams.get("error"), "invalid");
  assert.equal(back.searchParams.get("next"), "/acme/hq?thread=1");

  const signedOut = await accept(false)(agreementPost("/auth/agreement/accept", fields));
  assert.equal(new URL(signedOut.headers.get("location")!).pathname, "/login");

  const crossSite = await accept(true)(agreementPost("/auth/agreement/accept", fields, "https://example.com"));
  assert.equal(crossSite.status, 403);
  assert.equal(writes.length, 1);
});

test("declining signs this browser out and goes home; another site can't", async () => {
  const signOuts: unknown[] = [];
  const { POST } = loadRoute<typeof import("./auth/agreement/decline/route")>(
    "auth/agreement/decline/route.ts", { "@/lib/supabase/server": agreementServer(true, [], signOuts) });
  const crossSite = await POST(agreementPost("/auth/agreement/decline", {}, "https://example.com"));
  assert.equal(crossSite.status, 403);
  assert.deepEqual(signOuts, []);
  const declined = await POST(agreementPost("/auth/agreement/decline", {}));
  assert.equal(declined.status, 303);
  assert.equal(declined.headers.get("location"), "https://agent-os.test/");
  // The route runs in its own realm, so compare the field, not the object.
  assert.equal(signOuts.length, 1);
  assert.equal((signOuts[0] as { scope?: string }).scope, "local");
});

test("the agreement page's buttons post to the fixed addresses", async () => {
  const button = () => null;
  const { default: page } = loadRoute<typeof import("./auth/agreement/page")>("auth/agreement/page.tsx", {
    "next/headers": { headers: async () => new Headers({ "accept-language": "ja" }), cookies: async () => new Map() },
    "next/navigation": { redirect },
    "@/lib/supabase/server": agreementServer(true),
    "@/components/ui/button": { Button: button },
  });
  type Element = { type: unknown; props: Record<string, unknown> & { children?: unknown } };
  const elements: Element[] = [];
  const walk = (node: unknown) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== "object" || !("props" in node)) return;
    elements.push(node as Element);
    walk((node as Element).props.children);
  };
  walk(await page({ searchParams: Promise.resolve({ next: "/acme/hq" }) }));
  const form = elements.find((element) => element.type === "form")!;
  assert.equal(form.props.action, "/auth/agreement/accept");
  assert.equal(form.props.method, "post");
  const next = elements.find((element) => element.type === "input" && element.props.name === "next")!;
  assert.equal(next.props.value, "/acme/hq");
  const buttons = elements.filter((element) => element.type === button);
  assert.deepEqual(buttons.map((element) => element.props.formAction), [undefined, "/auth/agreement/decline"]);
});
