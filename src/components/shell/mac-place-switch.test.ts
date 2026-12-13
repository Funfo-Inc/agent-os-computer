import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";

import { MacCloudSignInNote } from "./mac-place-switch";
import { LocaleProvider } from "@/lib/i18n/context";
import { macComputerRunState } from "@/components/workspace-run-state";
import {
  MAC_PLACE_MARK,
  MAC_PLACES_MARK,
  MAC_WINDOWS_MARK,
  macPlace,
  macWindowsAvailable,
  openMacWindow,
  readMacCloudComputers,
  readMacLocalComputers,
  showMacPlace,
} from "@/lib/mac-app";

const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");
// The app and its windows: the VM and the menus in one file, a window in the other.
const app = read("local/mac/AgentOS.swift") + read("local/mac/AppWindow.swift");

/** A page, as the Mac app's window shows it when `place` is given. */
function page(t: { after: (fn: () => void) => void }, place?: string, url = "https://www.agent-os.sh/login") {
  const dom = new JSDOM("<main></main>", { url });
  const said: unknown[] = [];
  if (place !== undefined) {
    dom.window.document.documentElement.setAttribute("data-mac-app", "");
    dom.window.document.documentElement.setAttribute(MAC_PLACES_MARK, "");
    dom.window.document.documentElement.setAttribute(MAC_PLACE_MARK, place);
    Object.assign(dom.window, {
      webkit: { messageHandlers: { agentOSWindow: { postMessage: (message: unknown) => said.push(message) } } },
    });
  }
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, IS_REACT_ACT_ENVIRONMENT: true });
  t.after(() => dom.window.close());
  return { dom, said };
}

test("the page knows which copy it is only in a window that switches", (t) => {
  page(t, "cloud");
  assert.equal(macPlace(), "cloud");
  page(t, "mac", "http://127.0.0.1:3110/acme");
  assert.equal(macPlace(), "mac");
  // A mark the page does not know is no copy.
  page(t, "elsewhere");
  assert.equal(macPlace(), null);
  // An ordinary browser: no marks, no window to ask.
  page(t);
  assert.equal(macPlace(), null);
  assert.equal(showMacPlace("mac"), false);
  // The marks with no window behind them (a page that copied them) are not enough.
  const { dom } = page(t);
  dom.window.document.documentElement.setAttribute(MAC_PLACES_MARK, "");
  dom.window.document.documentElement.setAttribute(MAC_PLACE_MARK, "cloud");
  assert.equal(macPlace(), null);
});

test("only this Mac's menu asks its window for cloud memberships", async (t) => {
  const { dom } = page(t, "mac");
  assert.deepEqual(await readMacCloudComputers(), { state: "unsupported" });
  const requests: unknown[] = [];
  const signedOut = { state: "signed-out" };
  const channel = { postMessage: async (request: unknown) => { requests.push(request); return signedOut; } };
  Object.assign(dom.window.webkit.messageHandlers, { agentOSCloudComputers: channel });
  assert.deepEqual(await readMacCloudComputers(), signedOut);
  dom.window.document.documentElement.setAttribute(MAC_PLACE_MARK, "cloud");
  assert.deepEqual(await readMacCloudComputers(), { state: "unsupported" });
  assert.deepEqual(requests, ["list"]);
});

test("asking for the other copy brings that copy's own window forward, and this one stays", (t) => {
  const { said } = page(t, "mac", "http://127.0.0.1:3110/acme");
  assert.equal(showMacPlace("cloud"), true);
  assert.equal(showMacPlace("mac", { leave: true }), true);
  assert.deepEqual(said, [{ place: "cloud" }, { place: "mac", leave: true }]);
  assert.match(app, /if let asked = said\["place"\] as\? String, let next = Place\(rawValue: asked\)/);
  assert.match(app, /let leaving = said\["leave"\] as\? Bool == true/);
  assert.match(app, /if leaving \{\s+self\.leave\(for: next\)\s+\} else if next == self\.place \{\s+self\.show\(\)\s+\} else \{\s+self\.app\.show\(next\)\s+\}/);
  // The app's one rule: the window on that copy comes forward, else a new one opens.
  assert.match(app, /func show\(_ place: Place, at address: URL\? = nil\) \{\s+if let window = window\(on: place, forPage: address != nil\) \{\s+window\.bringForward\(on: place, at: address\)\s+\} else \{\s+newWindow\(on: place, at: address\)\s+\}/);
  // A window that is given a page is not one that records: the page would end it.
  assert.match(app, /window !== other && \(window\.place == place \|\| window\.chosenPlace == place\)\s+&& !\(forPage && window\.pageIsRecording\(\)\)/);
  // Bringing a window forward turns it only back from a cloud that fell back to this Mac.
  assert.match(app, /func bringForward\(on target: Place, at address: URL\? = nil\) \{\s+if place != target \{\s+turn\(to: target, at: address\)\s+return\s+\}/);
  // Nothing turns the window in front any more: the menus show the copy in its own window.
  for (const item of ["openMac", "openCloud", "showMac", "showCloud"]) {
    const place = item.endsWith("Mac") ? "mac" : "cloud";
    assert.match(app, new RegExp(`@objc private func ${item}\\(\\) \\{ show\\(\\.${place}\\) \\}`));
  }
  assert.doesNotMatch(app, /\bgo\(to:/);
});

test("leaving a copy closes its window only when the other copy has one", () => {
  const leave = app.slice(app.indexOf("private func leave(for next: Place)"), app.indexOf("func turn(to next: Place"));
  assert.match(leave, /guard let there = app\.window\(on: next, besides: self\) else \{ return turn\(to: next\) \}\s+there\.bringForward\(on: next\)\s+window\?\.performClose\(nil\)/);
  // A cloud that cannot be reached, with this Mac in another window: this one hides, and tries again when picked.
  assert.match(app, /if let mac = app\.window\(on: \.mac, besides: self\) \{[\s\S]{0,300}webView\?\.load\(URLRequest\(url: blankPage\)\)\s+hide\(\)\s+mac\.bringForward\(on: \.mac\)[\s\S]{0,200}shownIn = mac\.window/);
  // The alert is a sheet on the window in front, so nothing waits on it.
  assert.match(app, /if let shownIn, shownIn\.isVisible \{ box\.beginSheetModal\(for: shownIn\) \} else \{ box\.runModal\(\) \}/);
  // Back to This Mac after linking leaves the cloud's window.
  assert.match(read("src/components/auth/mac-link-card.tsx"), /onClick=\{\(\) => showMacPlace\("mac", \{ leave: true \}\)\}>\{t\("Back to This Mac"\)\}/);
});

test("the cloud's sign-in page in the Mac app says to type the code, and leads back to this Mac", async (t) => {
  const { said } = page(t, "cloud");
  const root = createRoot(document.querySelector("main")!);
  t.after(() => act(() => root.unmount()));
  await act(() => root.render(h(LocaleProvider, { initialLocale: "ja", children: h(MacCloudSignInNote) })));
  assert.match(document.body.textContent ?? "", /メールに届いたコードをここに入力してください/);
  const button = document.querySelector("button")!;
  assert.equal(button.textContent, "代わりにこの Mac の Agent OS を使う");
  await act(async () => button.click());
  assert.deepEqual(said, [{ place: "mac", leave: true }]);
});

test("the sign-in note shows nowhere else", async (t) => {
  for (const place of ["mac", undefined]) {
    page(t, place);
    const root = createRoot(document.querySelector("main")!);
    await act(() => root.render(h(LocaleProvider, { initialLocale: "en", children: h(MacCloudSignInNote) })));
    assert.equal(document.querySelector("main")!.textContent, "");
    await act(() => root.unmount());
  }
});

test("the window marks only the two copies' own pages, and coding folders only on this Mac's", () => {
  assert.match(app, /var place = here === "\\\(places\.origin\(of: \.mac\)\)" \? "mac" : here === "\\\(places\.origin\(of: \.cloud\)\)" \? "cloud" : null;\s+if \(!place\) return;/);
  assert.match(app, /root\.setAttribute\("data-mac-places", ""\);\s+root\.setAttribute\("data-mac-place", place\);/);
  assert.match(app, /if \(place === "mac"\) root\.setAttribute\("data-mac-coding-folders", ""\)/);
  assert.equal(MAC_PLACES_MARK, "data-mac-places");
  assert.equal(MAC_PLACE_MARK, "data-mac-place");
});

test("the window hears no page but the two copies' own, before anything else", () => {
  const handler = app.slice(app.indexOf("func userContentController("), app.indexOf("// MARK: Folders for coding agents"));
  const gate = handler.indexOf("guard let from = places.page(scheme: origin.protocol, host: origin.host, port: origin.port) else { return }");
  assert.ok(gate > 0, "the handler checks the page's origin");
  for (const key of ["meetingPrompt", "top", "background", "press", "audio", "openInBrowser", "download", "permissions", "codingFolders", "checkForUpdates", "place", "openWindow"]) {
    const at = handler.indexOf(`said["${key}"]`);
    assert.ok(at > gate, `${key} is read only after the origin check`);
  }
  // A meeting prompt from this Mac's page needs its VM; the cloud's does not.
  assert.match(handler, /said\["meetingPrompt"\][\s\S]{0,200}guard isUp\(from\) else \{ return \}/);
});

test("an address that is neither copy leaves the window however the page went there", () => {
  const policy = app.slice(app.indexOf("decidePolicyFor navigationAction"), app.indexOf("decidePolicyFor navigationResponse"));
  assert.match(policy, /switch places\.window\(url\) \{\s+case place\?:\s+break\s+case let other\?:[\s\S]{0,300}app\.show\(other, at: url\)[\s\S]{0,600}case nil:[\s\S]{0,400}NSWorkspace\.shared\.open\(url\)\s+decisionHandler\(\.cancel\)/);
  // Not only clicks: the old rule left redirects and scripts in the window.
  assert.doesNotMatch(policy, /navigationType == \.linkActivated, let url = navigationAction\.request\.url, !isLocal\(url\)/);
});

test("switching waits while the page records or holds the microphone", () => {
  assert.match(app, /if next != place, pageIsRecording\(\) \{\s+alert\(/);
  // The microphone is the window's own; this Mac's sound is one tap the app
  // hands to every window whose page asked for it.
  assert.match(app, /view\.microphoneCaptureState != \.none \|\| app\.hearsSystemAudio\(self\)/);
  assert.match(app, /func hearsSystemAudio\(_ window: AppWindow\) -> Bool \{\s+audioListeners\.contains \{ \$0 === window \}/);
});

test("this Mac's VM coming and going leaves the cloud's page alone", () => {
  // An update or a restart hides only the windows on this Mac's page, and
  // reloads only those pages when the VM is back.
  assert.equal((app.match(/^ +hideMacWindows\(\)$/gm) ?? []).length, 2);
  assert.match(app, /private func hideMacWindows\(\) \{\s+for window in windows where window\.place == \.mac \{ window\.hide\(\) \}/);
  assert.match(app, /func macCameUp\(restarted: Bool, front: Bool\) \{\s+guard place == \.mac else \{ return \}\s+if restarted \{ webView\?\.load\(URLRequest\(url: appURL\)\) \}\s+show\(front: front\)/);
  // A window on the cloud the person is in keeps the keyboard when this Mac comes up.
  assert.match(app, /let front = !windows\.contains \{ \$0\.place != \.mac && \$0\.isOnScreen \}/);
  // The meeting card closes with the VM only for this Mac's page.
  assert.match(app, /for window in windows where window\.place == \.mac \{\s+dropMeetingPrompt\(of: window\)\s+window\.macWentDown\(\)/);
});

test("another window is one message, and opens only on a page of the copy it names", (t) => {
  const { dom, said } = page(t, "cloud", "https://www.agent-os.sh/acme/hq");
  // A Mac app from before it kept more than one window: nothing is offered or sent.
  assert.equal(macWindowsAvailable(), false);
  assert.equal(openMacWindow("mac"), false);
  assert.deepEqual(said, []);
  dom.window.document.documentElement.setAttribute(MAC_WINDOWS_MARK, "");
  assert.equal(macWindowsAvailable(), true);
  assert.equal(openMacWindow("mac"), true);
  assert.equal(openMacWindow("cloud", "https://www.agent-os.sh/other/hq"), true);
  assert.deepEqual(said, [
    { openWindow: { place: "mac" } },
    { openWindow: { place: "cloud", address: "https://www.agent-os.sh/other/hq" } },
  ]);
  assert.equal(MAC_WINDOWS_MARK, "data-mac-windows");
  assert.match(app, /root\.setAttribute\("data-mac-windows", ""\);/);
  // The window keeps the address only when it is the web app of that copy.
  assert.match(app, /said\["openWindow"\][\s\S]{0,700}\.flatMap \{ places\.page\(\$0\) == next \? \$0 : nil \}\s+DispatchQueue\.main\.async \{ \[weak self\] in self\?\.app\.newWindow\(on: next, at: address\) \}/);
  // A page that asks in a loop stops at the app's limit.
  assert.match(app, /func newWindow\(on place: Place, at address: URL\? = nil\) \{\s+guard windows\.count < Self\.mostWindows else \{/);
});

test("closing one of several windows ends it, and the last one or one that records is only hidden", () => {
  assert.match(app, /func windowShouldClose\(_ sender: NSWindow\) -> Bool \{\s+guard app\.mayEnd\(self\), !pageIsRecording\(\) else \{\s+sender\.orderOut\(nil\)\s+return false\s+\}\s+end\(\)\s+return true/);
  assert.match(app, /func mayEnd\(_ window: AppWindow\) -> Bool \{\s+windows\.count > 1/);
  // What the page asked for ends with its window, and the page's handlers let go of it.
  assert.match(app, /private func end\(\) \{\s+ended = true\s+app\.pageEnded\(in: self\)/);
  assert.match(app, /scripts\.removeAllScriptMessageHandlers\(\)/);
});

test("the meeting card speaks for one window, and each window's sound and prompt end with its page", () => {
  assert.match(app, /func pageEnded\(in window: AppWindow\) \{\s+dropMeetingPrompt\(of: window\)\s+stopSystemAudio\(for: window, tellPage: false\)/);
  // A press on the card goes to the window it speaks for, and to no other.
  assert.match(app, /guard let self, let owner = meetingOwner else \{ return \}/);
  assert.match(app, /owner\.tellPage\("agent-os:meeting-prompt", detail\)/);
  // The tap stops with the last page that was listening.
  assert.match(app, /audioListeners\.remove\(at: at\)\s+if audioListeners\.isEmpty \{ endSystemAudio\(\) \}/);
});

test("only the cloud's menu asks its window for this Mac's computers", async (t) => {
  const { dom } = page(t, "cloud");
  // A Mac app from before this: no handler, and the menu shows one plain row.
  assert.deepEqual(await readMacLocalComputers(), { state: "unsupported" });
  const requests: unknown[] = [];
  const acme = { id: "1", slug: "acme", name: "Acme", status: "active", sleeping: false };
  let answer: unknown = { state: "ready", origin: "http://127.0.0.1:3110", computers: [acme] };
  const channel = { postMessage: async (request: unknown) => { requests.push(request); return answer; } };
  Object.assign(dom.window.webkit.messageHandlers, { agentOSMacComputers: channel });
  assert.deepEqual(await readMacLocalComputers(), answer);
  // This Mac's copy is starting: the names read last, to show meanwhile.
  answer = { state: "starting", computers: [acme] };
  assert.deepEqual(await readMacLocalComputers(), answer);
  // An answer that is no list, or a window that refuses, is no names.
  answer = null;
  assert.deepEqual(await readMacLocalComputers(), { state: "unavailable", computers: [] });
  channel.postMessage = async () => { throw new Error("Unavailable"); };
  assert.deepEqual(await readMacLocalComputers(), { state: "unavailable", computers: [] });
  // This Mac's own page reads its computers itself.
  dom.window.document.documentElement.setAttribute(MAC_PLACE_MARK, "mac");
  assert.deepEqual(await readMacLocalComputers(), { state: "unsupported" });
  assert.deepEqual(requests, ["list", "list", "list"]);
});

test("the window gives this Mac's computers to the cloud's page only, read from this Mac alone", () => {
  const list = read("local/mac/MacComputerList.swift");
  assert.match(list, /static let channel = "agentOSMacComputers"/);
  assert.match(list, /guard message\.webView === windowView, message\.frameInfo\.isMainFrame,\s+places\.page\(scheme: origin\.protocol, host: origin\.host, port: origin\.port\) == \.cloud,/);
  // The reader runs no page script, and goes to the list and the Mac's own entrance, nowhere else.
  assert.match(list, /config\.defaultWebpagePreferences\.allowsContentJavaScript = false/);
  assert.match(list, /let allowed = webView === reader && \(address == endpoint \|\| \(entered && address == entrance\)\)/);
  assert.match(list, /places\.mac\.appendingPathComponent\("api\/admin\/tenants"\)/);
  assert.match(list, /places\.mac\.appendingPathComponent\("api\/local\/enter"\)/);
  // The entrance is tried once, and only after the list was refused.
  assert.match(list, /if http\?\.url == endpoint, http\?\.statusCode == 401, !entered \{\s+entered = true\s+read\(entrance\)/);
  // While this Mac's copy is not running, nothing is read.
  assert.match(list, /guard state == "running" else \{ return finish\(state\) \}/);
  assert.match(app, /MacComputerList\(windowView: view, places: places, run:/);
});

test("a row for this Mac's computer says Starting or Stopped with this Mac's copy", () => {
  const running = { status: "active", sleeping: false } as const;
  assert.equal(macComputerRunState("ready", running).labelKey, "Running");
  assert.equal(macComputerRunState("unavailable", running).labelKey, "Running");
  assert.equal(macComputerRunState("starting", running).labelKey, "Starting");
  assert.equal(macComputerRunState("stopped", running).labelKey, "Stopped");
});

test("the computer list the Mac app reads as a page says it is UTF-8", async () => {
  // Both menus' readers load the list as a page and parse its text. WebKit decodes
  // a page without a charset in the Mac's default (Shift_JIS on a Japanese Mac),
  // which garbled a Japanese computer name in the cloud's menu.
  for (const reader of ["local/mac/CloudComputerList.swift", "local/mac/MacComputerList.swift"]) {
    const swift = read(reader);
    assert.match(swift, /appendingPathComponent\("api\/admin\/tenants"\)/, reader);
    assert.match(swift, /JSON\.parse\(document\.body\.textContent\)/, reader);
  }
  const route = read("src/app/api/admin/tenants/route.ts");
  const headers = /const NO_STORE = (\{[\s\S]*?\}) as const;/.exec(route)?.[1] ?? "";
  assert.match(headers, /"Content-Type": "application\/json; charset=utf-8"/);
  assert.ok(
    route.includes(
      "NextResponse.json({ tenants, canCreateWorkspace: canCreateWorkspace(user.email) }, { headers: NO_STORE })",
    ),
  );
  // NextResponse.json keeps a Content-Type it is given rather than its own bare one.
  const { NextResponse } = await import("next/server");
  const answer = NextResponse.json(
    { name: "エージェント" },
    { headers: { "Content-Type": "application/json; charset=utf-8" } },
  );
  assert.equal(answer.headers.get("content-type"), "application/json; charset=utf-8");
});
