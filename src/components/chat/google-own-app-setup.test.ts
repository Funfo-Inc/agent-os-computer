import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { act, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";

import { LocaleProvider } from "@/lib/i18n/context";
import type { Locale } from "@/lib/i18n";

import { GoogleOwnAppSetup } from "./google-own-app-setup";

// The Google Ads card in chat is one step of the agent's walkthrough
// (docs/integrations/google-ads.md, "Guided setup in chat"): it leads with the
// client step, and the steps the agent already covered are folded away. On the
// agent's page the whole list stays open.

const CALLBACK = "https://www.agent-os.sh/api/gws/oauth/callback";

function render(props: Partial<Parameters<typeof GoogleOwnAppSetup>[0]> = {}, locale: Locale = "en") {
  return renderToStaticMarkup(
    createElement(LocaleProvider, {
      initialLocale: locale,
      children: createElement(GoogleOwnAppSetup, {
        busy: false,
        disabled: false,
        replacing: false,
        callbackUrl: CALLBACK,
        purpose: "ads",
        onSubmit: () => {},
        ...props,
      }),
    }),
  );
}

/** What the person reads before opening anything: the markup outside `<details>`. */
function unfolded(html: string): string {
  return html.replace(/<details[\s\S]*?<\/details>/g, "");
}

test("on the agent's page the Google Ads guide shows every step", () => {
  const html = render();
  assert.doesNotMatch(html, /<details/);
  for (const text of ["Create a Google Cloud project", "Turn on the Google Ads API", "Get started", "Explorer access"]) {
    assert.match(html, new RegExp(text), text);
  }
  assert.match(html, /Application type: Web application/);
  assert.ok(html.includes(CALLBACK));
});

test("in chat it leads with the client step and folds the full list", () => {
  const html = render({ compact: true });
  const open = unfolded(html);
  // The client step, open: the type, the address to paste, the keys, the warning screen.
  assert.match(open, /Create an OAuth client in your Google Cloud project/);
  assert.match(open, /Application type: Web application/);
  assert.ok(open.includes(CALLBACK));
  assert.match(open, /Paste the Client ID/);
  assert.match(open, /Save and sign in with Google/);
  assert.match(open, /hasn(&#x27;|')t verified the app/);
  // The steps the agent already walked through: folded, still there.
  assert.doesNotMatch(open, /Create a Google Cloud project|Turn on the Google Ads API|Explorer access/);
  assert.match(html, /<details[\s\S]*Setup steps[\s\S]*Create a Google Cloud project[\s\S]*Explorer access[\s\S]*<\/details>/);
});

test("in the Mac app the compact card names a Desktop app and no return address", () => {
  const open = unfolded(render({ compact: true, callbackUrl: null }));
  assert.match(open, /Application type: Desktop app/);
  assert.doesNotMatch(open, /Authorized redirect URIs/);
});

test("replacing a saved app never folds anything", () => {
  const html = render({ compact: true, replacing: true });
  assert.doesNotMatch(html, /<details|Create an OAuth client in your Google Cloud project/);
  assert.match(html, /Enter the new Client ID and secret/);
});

test("the compact card is translated", () => {
  for (const locale of ["ja", "zh-CN"] as const) {
    const open = unfolded(render({ compact: true }, locale));
    assert.doesNotMatch(open, /Create an OAuth client in your Google Cloud project/, locale);
    assert.ok(open.includes(CALLBACK), locale);
  }
});

test("Keychain names the saved OAuth client in each language", () => {
  for (const [locale, label] of [
    ["en", "Save Google Cloud project"],
    ["ja", "Google Cloud プロジェクトを保存"],
    ["zh-CN", "保存 Google Cloud 项目"],
  ] as const) {
    assert.ok(render({ signIn: false, replacing: true }, locale).includes(label), locale);
  }
});

// The saved project's name (docs/integrations/google-own-app.md, "Names"): an
// optional field under the two keys, on an agent's card and in Keychain alike.

test("the form asks for an optional name under the keys, in each language", () => {
  for (const [locale, label, hint] of [
    ["en", "Name (optional)", "Without a name, the project number is shown."],
    ["ja", "名前（任意）", "プロジェクト番号が表示されます"],
    ["zh-CN", "名称（可选）", "显示项目编号"],
  ] as const) {
    for (const props of [{}, { compact: true }, { signIn: false }, { replacing: true, signIn: false }]) {
      const html = render(props, locale);
      // A real label for the field, and the hint read out with it.
      const at = html.indexOf(`>${label}</label>`);
      assert.ok(at > 0, `${locale} ${JSON.stringify(props)}`);
      const labelFor = /<label for="([^"]+)"[^>]*$/.exec(html.slice(0, at))?.[1];
      const field = /^<input id="([^"]+)"[^>]*maxLength="80"[^>]*aria-describedby="([^"]+)"/.exec(
        html.slice(at + `>${label}</label>`.length),
      );
      assert.ok(labelFor && field, `${locale} ${JSON.stringify(props)}`);
      assert.equal(field[1], labelFor, locale);
      assert.ok(html.includes(`<p id="${field[2]}" aria-live="polite"`), locale);
      assert.ok(html.includes(hint), locale);
      // After the keys, before the button.
      assert.ok(html.indexOf('aria-label="Client secret"') < html.indexOf(label), locale);
      assert.ok(html.indexOf(label) < html.lastIndexOf("<button"), locale);
    }
  }
});

test("replacing a project's keys starts from the name it has", () => {
  const html = render({ replacing: true, signIn: false, initialName: "Acme Workspace" });
  assert.match(html, /<input[^>]*maxLength="80"[^>]*value="Acme Workspace"/);
});

/** The form in a real document, so it can be typed into. */
async function mount(t: TestContext, props: Partial<Parameters<typeof GoogleOwnAppSetup>[0]> = {}) {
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
  // Loaded only now: React decides whether it can hear an `input` event when
  // it first loads, by looking for a document.
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(dom.window.document.querySelector("main")!);
  t.after(async () => {
    await act(() => root.unmount());
    dom.window.close();
  });
  const saved: { clientId: string; clientSecret: string; name: string }[] = [];
  const form = createElement(GoogleOwnAppSetup, {
    busy: false,
    disabled: false,
    replacing: false,
    callbackUrl: CALLBACK,
    onSubmit: (keys) => saved.push(keys),
    ...props,
  });
  const localeProps = { initialLocale: "en" as const, children: form };
  await act(() => root.render(createElement(LocaleProvider, localeProps)));
  const doc = dom.window.document;
  const input = (selector: string) => doc.querySelector<HTMLInputElement>(selector)!;
  const type = async (field: HTMLInputElement, value: string) => {
    // React reads a controlled input through the element's own setter.
    Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!.call(field, value);
    await act(async () => void field.dispatchEvent(new dom.window.Event("input", { bubbles: true })));
  };
  return {
    saved,
    type,
    clientId: input('input[aria-label="Client ID"]'),
    secret: input('input[aria-label="Client secret"]'),
    name: input('input[maxlength="80"]'),
    hint: () => doc.querySelector('p[aria-live="polite"]')!.textContent ?? "",
    save: async () => {
      const button = [...doc.querySelectorAll("button")].find((b) => /Save/.test(b.textContent ?? ""))!;
      await act(async () => button.click());
    },
  };
}

const ID = "251058045443-4s44fgo14soa11rbdb40oeegjh5h691v.apps.googleusercontent.com";
const SECRET = "GOCSPX-abcdefghijklmnopqrstuvwxyz0123";
const jsonFile = (projectId: string) =>
  JSON.stringify({ web: { client_id: ID, project_id: projectId, client_secret: SECRET } });

test("pasting Google's JSON file fills in its project id as the name, and says so", async (t) => {
  const form = await mount(t);
  assert.equal(form.name.value, "");
  assert.match(form.hint(), /Without a name, the project number is shown/);

  await form.type(form.clientId, jsonFile("sam-google-481203"));
  assert.equal(form.name.value, "sam-google-481203");
  assert.match(form.hint(), /Filled in with the project ID from the JSON file/);

  await form.save();
  assert.deepEqual(form.saved, [{ clientId: ID, clientSecret: SECRET, name: "sam-google-481203" }]);
});

test("the file pasted into the secret field does the same, and a newer file replaces the suggestion", async (t) => {
  const form = await mount(t);
  await form.type(form.secret, jsonFile("first-project-1"));
  assert.equal(form.name.value, "first-project-1");
  await form.type(form.secret, jsonFile("second-project-2"));
  assert.equal(form.name.value, "second-project-2");
});

test("a name the person typed is never replaced by the file's project id", async (t) => {
  const form = await mount(t);
  await form.type(form.name, "  Acme Workspace  ");
  await form.type(form.clientId, jsonFile("sam-google-481203"));
  assert.equal(form.name.value, "  Acme Workspace  ");
  assert.match(form.hint(), /Without a name, the project number is shown/);
  await form.save();
  // Trimmed on the way out.
  assert.deepEqual(form.saved, [{ clientId: ID, clientSecret: SECRET, name: "Acme Workspace" }]);
});

test("a suggestion the person changes or clears stays theirs", async (t) => {
  const form = await mount(t);
  await form.type(form.clientId, jsonFile("sam-google-481203"));
  await form.type(form.name, "");
  assert.match(form.hint(), /Without a name, the project number is shown/);
  await form.save();
  assert.deepEqual(form.saved, [{ clientId: ID, clientSecret: SECRET, name: "" }]);
});

test("the two values pasted one by one leave the name empty, and the name a project has is kept", async (t) => {
  const form = await mount(t);
  await form.type(form.clientId, ID);
  await form.type(form.secret, SECRET);
  assert.equal(form.name.value, "");
  await form.save();
  assert.deepEqual(form.saved, [{ clientId: ID, clientSecret: SECRET, name: "" }]);

  // Keychain, replacing keys: the file's project id does not replace the saved name.
  const replacing = await mount(t, { replacing: true, signIn: false, initialName: "Acme Workspace" });
  await replacing.type(replacing.clientId, jsonFile("sam-google-481203"));
  assert.equal(replacing.name.value, "Acme Workspace");
});

test("a file whose project id is not shaped like one suggests nothing", async (t) => {
  const form = await mount(t);
  await form.type(form.clientId, jsonFile("<b>Not An Id</b>"));
  assert.equal(form.name.value, "");
  await form.save();
  assert.deepEqual(form.saved, [{ clientId: ID, clientSecret: SECRET, name: "" }]);
});

// Google Workspace (no `purpose`): the same walkthrough in chat since
// 2026-12-06 (docs/integrations/google-own-app.md, "Guided setup in chat"),
// so its card in chat leads with the client step too.

test("on the agent's page the Google Workspace guide shows every step, with its own APIs", () => {
  const html = render({ purpose: undefined });
  assert.doesNotMatch(html, /<details/);
  for (const text of ["Create a Google Cloud project", "Turn on the Google APIs your agents use", "Get started"]) {
    assert.match(html, new RegExp(text), text);
  }
  assert.ok(html.includes("apiid=gmail.googleapis.com,calendar-json.googleapis.com,drive.googleapis.com"));
  assert.doesNotMatch(html, /Google Ads|Explorer access|Analytics/);
});

test("in chat the Google Workspace card leads with the client step, in the cloud and in the Mac app", () => {
  for (const purpose of [undefined, "workspace"] as const) {
    const html = render({ purpose, compact: true });
    const open = unfolded(html);
    assert.match(open, /Create an OAuth client in your Google Cloud project for Google Workspace, then paste its keys here\./);
    assert.match(open, /Application type: Web application/);
    assert.ok(open.includes(CALLBACK));
    assert.match(open, /Save and sign in with Google/);
    assert.doesNotMatch(open, /Google Ads|Analytics|Create a Google Cloud project\./);
    assert.match(html, /<details[\s\S]*Setup steps[\s\S]*Create a Google Cloud project[\s\S]*Turn on the Google APIs your agents use[\s\S]*<\/details>/);
    assert.doesNotMatch(html, /Explorer access/);
  }
  const mac = unfolded(render({ purpose: undefined, compact: true, callbackUrl: null }));
  assert.match(mac, /for Google Workspace, then paste its keys here\./);
  assert.match(mac, /Application type: Desktop app/);
  assert.doesNotMatch(mac, /Authorized redirect URIs/);
});

test("the Google Workspace compact card is translated", () => {
  for (const [locale, lead] of [
    ["ja", "Google Workspace に使う OAuth クライアントを Google Cloud プロジェクトに作成し、その認証情報をここに貼り付けてください。"],
    ["zh-CN", "在你的 Google Cloud 项目中为 Google Workspace 创建 OAuth 客户端，然后在这里粘贴凭据。"],
  ] as const) {
    const open = unfolded(render({ purpose: undefined, compact: true }, locale));
    assert.ok(open.includes(lead), locale);
    assert.doesNotMatch(open, /Create an OAuth client in your Google Cloud project/, locale);
  }
});
