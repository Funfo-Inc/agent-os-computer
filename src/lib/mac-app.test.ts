import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { dictionaries } from "@/lib/i18n/dictionary";
import {
  MAC_CLOUD_LEAVES_LANDING,
  MAC_CODING_FOLDERS_EVENT,
  MAC_CODING_FOLDERS_MARK,
  MAC_DOWNLOAD_EVENT,
  MAC_DOWNLOADS_MARK,
  MAC_MICROPHONE_BLOCKED,
  MAC_NOTIFICATIONS_EVENT,
  MAC_NOTIFICATIONS_MARK,
  MAC_SYSTEM_AUDIO_BLOCKED,
  checkMacAppForUpdates,
  readMacCodingFolders,
  readMacDownload,
  readMacNotificationsRequest,
  readMacPermissions,
} from "@/lib/mac-app";

// Recording a meeting, dictating and a voice call use the microphone in the
// Mac app's window. macOS gives an app the microphone only when three things
// written in three files agree, and a missing one fails with no build error:
// the page is told "not allowed", or the person is never asked.
const root = process.cwd();
const read = (file: string) => readFileSync(path.join(root, file), "utf8");
const build = read("local/mac/build.sh");
// The app and its windows: the VM and the menus in one file, a window in the other.
const app = read("local/mac/AgentOS.swift") + read("local/mac/AppWindow.swift");

test("the Mac app says why it wants the microphone, or macOS never asks the person", () => {
  assert.match(build, /<key>NSMicrophoneUsageDescription<\/key>\s*<string>[^<]{20,}<\/string>/);
});

test("the Mac app is signed with the right to use the microphone, in both kinds of build", () => {
  assert.match(read("local/mac/app.entitlements"), /<key>com\.apple\.security\.device\.audio-input<\/key>\s*<true\/>/);
  // For this Mac only, and for every Mac: the hardened runtime of the second
  // refuses the microphone to an app signed without the right.
  const signed = build.match(/--entitlements "\$HERE\/app\.entitlements" "\$APP"/g) ?? [];
  assert.equal(signed.length, 2);
  // No line signs the app itself without it.
  assert.doesNotMatch(build, /codesign --force[^\n]*--sign (-|"\$SIGN") "\$APP"\n/);
});

test("the Mac app gives the microphone to the web app's own page and to nothing else", () => {
  assert.match(app, /requestMediaCapturePermissionFor origin: WKSecurityOrigin/);
  assert.match(app, /webView === self\.webView && frame\.isMainFrame\s*&& places\.page\(scheme: origin\.protocol, host: origin\.host, port: origin\.port\) != nil/);
  assert.match(app, /decisionHandler\(ours && type == \.microphone \? \.grant : \.deny\)/);
});

test("the page knows the Mac app by the mark the app sets", () => {
  assert.match(app, /root\.setAttribute\("data-mac-app", ""\)/);
  assert.match(read("src/lib/mac-app.ts"), /hasAttribute\("data-mac-app"\)/);
});

test("a refused microphone in the Mac app points at System Settings, in every language", () => {
  assert.match(MAC_MICROPHONE_BLOCKED, /System Settings → Privacy & Security → Microphone/);
  assert.match(dictionaries.ja[MAC_MICROPHONE_BLOCKED] ?? "", /システム設定 → プライバシーとセキュリティ → マイク/);
  assert.match(dictionaries["zh-CN"][MAC_MICROPHONE_BLOCKED] ?? "", /系统设置 → 隐私与安全性 → 麦克风/);
  // Both places that ask for the microphone and name where to allow it.
  assert.match(read("src/components/chat/meeting-recorder/meeting-recorder-setup.tsx"), /inMacApp\(\) \? MAC_MICROPHONE_BLOCKED/);
  assert.match(read("src/lib/voice/voice-client.ts"), /inMacApp\(\) \? MAC_MICROPHONE_BLOCKED/);
});

// A meeting's own sound in the Mac app: the app taps what the Mac plays and
// hands it to the page. The two halves agree on names nothing else ties
// together, and macOS wants a reason in the app before it asks the person.
const tap = read("local/mac/SystemAudio.swift");
const pageHalf = read("src/lib/meeting-recorder/mac-audio.ts");

test("the Mac app says why it records the Mac's sound, or macOS never asks the person", () => {
  assert.match(build, /<key>NSAudioCaptureUsageDescription<\/key>\s*<string>[^<]{20,}<\/string>/);
});

test("the Mac app is built from both of its files", () => {
  assert.match(build, /"\$HERE\/AgentOS\.swift" "\$HERE\/SystemAudio\.swift"/);
  assert.match(build, /"\$HERE\/Places\.swift"/);
  // One window's code, and the list of this Mac's computers for the cloud's menu.
  assert.match(build, /"\$HERE\/AppWindow\.swift" "\$HERE\/MacComputerList\.swift"/);
  assert.match(build, /-framework CoreAudio -framework AudioToolbox/);
  // More than one file: it starts at @main, not with statements at the top of one.
  assert.match(app, /@main\nenum AgentOSApp \{/);
});

test("the tap hears everything the Mac plays, leaves it audible, and is this app's alone", () => {
  assert.match(tap, /CATapDescription\(stereoGlobalTapButExcludeProcesses: \[\]\)/);
  assert.match(tap, /description\.muteBehavior = \.unmuted/);
  assert.match(tap, /description\.isPrivate = true/);
  // Starting waits for macOS's question, so it is never done on the main thread.
  assert.match(app, /DispatchQueue\.global\(qos: \.userInitiated\)\.async \{ \[weak self\] in[\s\S]{0,200}try self\.systemAudio\.start\(\)/);
});

test("the window and the page agree on how a meeting's sound is asked for and handed over", () => {
  assert.match(app, /root\.setAttribute\("data-mac-audio", ""\)/);
  assert.match(pageHalf, /MAC_AUDIO_MARK = "data-mac-audio"/);
  assert.match(app, /tellPage\("agent-os:mac-audio", detail\)/);
  assert.match(app, /window\.dispatchEvent\(new CustomEvent\('\\\(event\)', \{ detail: \\\(json\) \}\)\)/);
  assert.match(pageHalf, /MAC_AUDIO_EVENT = "agent-os:mac-audio"/);
  assert.match(app, /let windowChannel = "agentOSWindow"/);
  assert.match(read("src/lib/mac-app.ts"), /MAC_WINDOW_CHANNEL = "agentOSWindow"/);
  // What the page asks...
  assert.match(app, /said\["audio"\] as\? String/);
  assert.match(app, /audio == "start"/);
  assert.match(pageHalf, /tell\(\{ audio: "start" \}\)/);
  assert.match(pageHalf, /tell\(\{ audio: "stop" \}\)/);
  // ...and what the window answers.
  for (const state of ["started", "failed", "stopped"]) {
    assert.match(app, new RegExp(`"state": "${state}"`));
    assert.match(pageHalf, new RegExp(`state: "${state}"`));
  }
  // Each piece with the rate it was heard at, which the page plays it at.
  assert.match(app, /\["pcm": piece\.samples\.base64EncodedString\(\), "rate": piece\.rate\]/);
  assert.match(pageHalf, /\{ pcm: string; rate: number \}/);
  assert.match(pageHalf, /fitRate\(decodePcm16\(message\.pcm\), message\.rate\)/);
});

test("the app hears the meeting through a device that holds only the tap, and labels each piece with its rate", () => {
  // A device that also holds the Mac's output runs at the output's rate (16,000 for
  // Bluetooth earbuds in a call) and hands over the output's own inputs first.
  assert.match(tap, /kAudioAggregateDeviceSubDeviceListKey: \[\[String: Any\]\]\(\)/);
  assert.doesNotMatch(tap, /kAudioAggregateDeviceMainSubDeviceKey/);
  assert.doesNotMatch(tap, /kAudioHardwarePropertyDefaultSystemOutputDevice, into:/);
  // The tap's format is not taken at its word: the listening device's rate is read and followed.
  assert.match(tap, /set\(rate: deviceRate\(device\) \?\? format\.mSampleRate\)/);
  assert.match(tap, /AudioObjectAddPropertyListenerBlock\(device, &address, control, block\)/);
  assert.doesNotMatch(tap, /rate = format\.mSampleRate/);
  // The tap's buffers are the last ones, whatever comes before them.
  assert.match(tap, /let buffers = Array\(all\.suffix\(/);
  assert.match(tap, /func drain\(\) -> \[\(rate: Double, samples: Data\)\]/);
  // The check that plays a tone is built from the app's own file.
  assert.match(read("local/mac/check-system-audio.sh"), /"\$HERE\/SystemAudio\.swift" "\$WORK\/main\.swift"/);
});

test("a page that plays the sound into its recording needs no click to do it", () => {
  // The page's stream starts when the app answers, not at a click: WebKit
  // would leave it silent, and the recording with it.
  assert.match(app, /config\.mediaTypesRequiringUserActionForPlayback = \[\]/);
});

test("the page can open itself in Chrome or Edge, and nothing else there", () => {
  assert.match(app, /root\.setAttribute\(\\"data-mac-chromium\\", \\"\\\(\$0\.name\)\\"\)/);
  assert.match(pageHalf, /MAC_CHROMIUM_MARK = "data-mac-chromium"/);
  assert.match(app, /said\["openInBrowser"\] as\? String/);
  assert.match(pageHalf, /tellMacWindow\(\{ openInBrowser: address \}\)/);
  // Only an address of the copy that asked.
  assert.match(app, /guard let url = URL\(string: address\), places\.page\(url\) == from, let browser = chromiumBrowser\(\)/);
  // The page it lands on is the page it was sent from.
  assert.match(read("src/app/api/local/enter/route.ts"), /postLoginPath\(request\.nextUrl\.searchParams\.get\("next"\)\)/);
  assert.match(read("src/app/login/page.tsx"), /\/api\/local\/enter\?next=\$\{encodeURIComponent\(onward\)\}/);
});

test("a refused system sound is said before recording, and points at the right list in every language", () => {
  // A refused tap runs and gives silence: the app reads the answer first.
  assert.match(app, /if SystemAudioPermission\.state\(\) == "refused" \{\s*tellAudio\(\["state": "failed", "reason": "refused"/);
  assert.match(pageHalf, /message\.reason === "refused"/);
  assert.match(read("src/components/chat/meeting-recorder/meeting-recorder-provider.tsx"), /error\.refused \? "system-audio-blocked" : "system-audio-failed"/);
  assert.match(MAC_SYSTEM_AUDIO_BLOCKED, /Screen & System Audio Recording, in the list “System Audio Recording Only”/);
  assert.match(dictionaries.ja[MAC_SYSTEM_AUDIO_BLOCKED] ?? "", /システムオーディオ録音のみ/);
  assert.match(dictionaries["zh-CN"][MAC_SYSTEM_AUDIO_BLOCKED] ?? "", /仅系统录音/);
});

// Settings → Overview shows what macOS lets the app use. The window reads it
// and the page draws it; again only names tie the two together.
test("the window and the page agree on how permissions are read, asked for and opened", () => {
  const page = read("src/lib/mac-app.ts");
  assert.match(app, /root\.setAttribute\("data-mac-permissions", ""\)/);
  assert.match(page, /MAC_PERMISSIONS_MARK = "data-mac-permissions"/);
  assert.match(app, /"agent-os:mac-permissions"/);
  assert.match(page, /MAC_PERMISSIONS_EVENT = "agent-os:mac-permissions"/);
  assert.match(app, /said\["permissions"\] as\? \[String: Any\], let what = asked\["do"\] as\? String/);
  assert.match(page, /tellMacWindow\(\{ permissions: request \}\)/);
  for (const action of ["ask", "open"]) {
    for (const what of ["microphone", "systemAudio", "notifications"]) assert.match(app, new RegExp(`case \\("${action}", "${what}"\\)`));
  }
  // All three in every answer; notifications only by macOS calling back.
  assert.match(app, /"microphone": self\.microphonePermission\(\), "systemAudio": SystemAudioPermission\.state\(\),\s+"notifications": notifications,/);
  for (const state of ["allowed", "refused", "unasked", "unknown"]) {
    assert.match(app + tap, new RegExp(`return "${state}"`));
    assert.match(page, new RegExp(`"${state}"`));
  }
  // The lists in System Settings, by the names macOS gives them.
  assert.match(app, /openPrivacyList\("Privacy_Microphone"\)/);
  assert.match(app, /openPrivacyList\("Privacy_AudioCapture"\)/);
  // Back from System Settings, the page in every window hears what changed.
  assert.match(app, /func applicationDidBecomeActive\(_ notification: Notification\) \{\s*windows\.forEach \{ \$0\.tellPermissions\(\) \}/);
  assert.match(build, /-framework AVFoundation/);
});

test("the Mac's sound permission is read through macOS's own call, and its absence only makes the answer unknown", () => {
  assert.match(tap, /guard let library, let symbol = dlsym\(library, "TCCAccessPreflight"\) else \{ return "unknown" \}/);
  assert.match(tap, /guard let library, let symbol = dlsym\(library, "TCCAccessRequest"\) else \{ return false \}/);
  // Where it cannot be asked, the list is opened instead.
  assert.match(app, /if !asked \{ openPrivacyList\("Privacy_AudioCapture"\) \}/);
});

test("what the window says about permissions is read strictly: anything else is unknown, or nothing", () => {
  assert.deepEqual(readMacPermissions({ microphone: "allowed", systemAudio: "refused" }), { microphone: "allowed", systemAudio: "refused" });
  assert.deepEqual(readMacPermissions({ microphone: "unasked" }), { microphone: "unasked", systemAudio: "unknown" });
  assert.deepEqual(readMacPermissions({ microphone: "yes", systemAudio: 1 }), { microphone: "unknown", systemAudio: "unknown" });
  assert.equal(readMacPermissions(null), null);
  assert.equal(readMacPermissions("allowed"), null);
  assert.equal(readMacPermissions({ pcm: "AAAA", rate: 48000 }), null);
  // Notifications only from an app that knows them; an older one leaves the row out.
  assert.deepEqual(
    readMacPermissions({ microphone: "allowed", systemAudio: "allowed", notifications: "refused" }),
    { microphone: "allowed", systemAudio: "allowed", notifications: "refused" },
  );
  assert.equal("notifications" in (readMacPermissions({ microphone: "allowed", systemAudio: "allowed" }) ?? {}), false);
});

// The Inbox's notifications as macOS notifications: the app asks, the page
// answers, a click comes back. Nothing but these names ties the halves.
const notifier = read("local/mac/Notifications.swift");
const notifierRules = read("local/mac/InboxWatch.swift");
const notifierPage = read("src/components/inbox/use-mac-notifications.ts");

test("the Mac app's notifications are built in, with the framework that shows them", () => {
  assert.match(build, /"\$HERE\/InboxWatch\.swift" "\$HERE\/Notifications\.swift"/);
  assert.match(build, /-framework UserNotifications/);
  assert.match(notifier, /import UserNotifications/);
  // The delegate is set before launching ends, or a click that opened the app is lost.
  assert.match(app, /inboxNotifications\.start\(\)\n\s+buildMainMenu\(\)/);
  assert.match(notifier, /center\.delegate = self/);
});

test("the window and the page agree on how the Inbox is asked about and answered", () => {
  assert.equal(MAC_NOTIFICATIONS_MARK, "data-mac-notifications");
  assert.match(app, /root\.setAttribute\("data-mac-notifications", ""\)/);
  assert.equal(MAC_NOTIFICATIONS_EVENT, "agent-os:mac-notifications");
  assert.match(app, /tellPage\("agent-os:mac-notifications", \["do": "check"\]\)/);
  assert.match(notifier, /tellPage\("agent-os:mac-notifications", detail\)/);
  assert.match(notifier, /\["do": "open", "path": path\]/);
  // The answer, heard only from the web app's own page of a copy that is up.
  assert.match(read("src/lib/mac-app.ts"), /tellMacWindow\(\{ notifications: report \}\)/);
  assert.match(app, /if let report = said\["notifications"\] as\? \[String: Any\], isUp\(from\) \{/);
  // What a report carries, by the names both halves use.
  for (const field of ["scope", "name", "unread", "now", "inbox", "several", "items"]) {
    assert.match(notifier, new RegExp(`report\\["${field}"\\]`), field);
  }
  for (const field of ["id", "at", "title", "body", "path"]) {
    assert.match(notifierRules, new RegExp(`said\\["${field}"\\]`), field);
  }
  // The page asks for unread ones only, and answers after reading some itself.
  assert.match(notifierPage, /\/api\/inbox\/notifications\?unread=1&limit=/);
  assert.match(read("src/app/api/inbox/notifications/route.ts"), /if \(unreadOnly && !id\) query = query\.is\("read_at", null\)/);
  assert.match(notifierPage, /addEventListener\("agent-os:inbox-changed", onRead\)/);
  // And it runs in the app's shell.
  assert.match(read("src/components/shell/application-shell.tsx"), /useMacNotifications\(\);/);
});

test("a click on a banner opens a page of the web app, never another site", () => {
  assert.deepEqual(readMacNotificationsRequest({ do: "check" }), { do: "check" });
  assert.deepEqual(
    readMacNotificationsRequest({ do: "open", path: "/acme/inbox/notifications?n=1", id: "1" }),
    { do: "open", path: "/acme/inbox/notifications?n=1", id: "1" },
  );
  assert.equal(readMacNotificationsRequest({ do: "open", path: "//evil.example/x" }), null);
  assert.equal(readMacNotificationsRequest({ do: "open", path: "https://evil.example/" }), null);
  assert.equal(readMacNotificationsRequest({ do: "open" }), null);
  assert.equal(readMacNotificationsRequest(null), null);
  // The app checks the same before it shows a banner or opens one.
  assert.match(notifierRules, /path\.hasPrefix\("\/"\) && !path\.hasPrefix\("\/\/"\)/);
});

test("the banner for several at once is worded in every language", () => {
  assert.match(dictionaries.ja["{count} new notifications"] ?? "", /\{count\}/);
  assert.match(dictionaries["zh-CN"]["{count} new notifications"] ?? "", /\{count\}/);
  assert.match(notifier, /\$0\.contains\("\{count\}"\)/);
});

test("the permissions card is on Settings → Overview, and only where the window can say", () => {
  assert.match(read("src/components/settings/mastra-runtime-card.tsx"), /\{audioInput\}\n\s*<MacPermissionsCard \/>/);
  const card = read("src/components/settings/mac-permissions.tsx");
  assert.match(card, /if \(!macPermissionsAvailable\(\)\) return;/);
  assert.match(card, /if \(!permissions\) return null;/);
  // Asked once by macOS; after that only System Settings changes the answer.
  assert.match(card, /state === "unasked" \? \(\s*<Button[^>]*onClick=\{\(\) => askMacPermissions\(\{ do: "ask", what \}\)\}/);
  assert.match(card, /askMacPermissions\(\{ do: "open", what \}\)/);
  for (const text of ["Permissions on this Mac", "Not asked yet", "Open System Settings", "Not allowed", "Allowed", "Microphone"]) {
    assert.ok(dictionaries.ja[text], text);
    assert.ok(dictionaries["zh-CN"][text], text);
  }
});

// Agent OS Cloud in the Mac app's window is the app: never its landing page.
test("Agent OS Cloud in the Mac app's window opens on the app, whichever window asks", () => {
  assert.match(read("local/mac/Places.swift"), /func firstPage\(of place: Place\) -> URL \{ place == \.mac \? mac : cloud\.appendingPathComponent\("app"\) \}/);
  assert.match(app, /lastMacPage \?\? places\.firstPage\(of: \.mac\) : places\.firstPage\(of: place\)/);
  // A window from before (0.370.0) asks for "/": the landing page sends it on, and only it.
  const go = (mark: string | null) => {
    let went: string | null = null;
    new Function("document", "location", MAC_CLOUD_LEAVES_LANDING)(
      { documentElement: { getAttribute: (name: string) => (name === "data-mac-place" ? mark : null) } },
      { replace: (to: string) => { went = to; } },
    );
    return went;
  };
  assert.equal(go("cloud"), "/app");
  assert.equal(go("mac"), null);
  assert.equal(go(null), null);
  const landing = read("src/app/page.tsx");
  assert.match(landing, /<script dangerouslySetInnerHTML=\{\{ __html: MAC_CLOUD_LEAVES_LANDING \}\} \/>\s*<MacCloudLeavesLanding \/>/);
  // /app itself asks a signed-out person to sign in, and comes back to the app.
  assert.match(read("src/app/app/page.tsx"), /redirect\("\/login\?next=%2Fapp"\)/);
});

// The window saves a downloaded file by itself (local/README.md, "Downloads"),
// and tells the page so it can say where the file went.
test("the window and the page agree on how a download is told and shown in Finder", () => {
  assert.equal(MAC_DOWNLOADS_MARK, "data-mac-downloads");
  assert.match(app, /root\.setAttribute\("data-mac-downloads", ""\)/);
  assert.equal(MAC_DOWNLOAD_EVENT, "agent-os:mac-download");
  assert.match(app, /tellPage\("agent-os:mac-download", \["id": id, "name": target\.lastPathComponent, "state": state\]\)/);
  for (const state of ["started", "saved", "failed"]) assert.match(app, new RegExp(`tellDownload\\([^)]*"${state}"\\)`));
  assert.match(app, /said\["download"\] as\? \[String: Any\], asked\["do"\] as\? String == "show"/);
  assert.match(read("src/lib/mac-app.ts"), /tellMacWindow\(\{ download: \{ do: "show", id \} \}\)/);
  // Only a file the window saved itself, named by the number it gave the page.
  assert.match(app, /savedDownloads\[id\] = target/);
  assert.match(app, /guard let file = savedDownloads\[id\] else \{ return \}/);
  // Every page hears it, whether or not it mounts a toaster of its own.
  assert.match(read("src/app/layout.tsx"), /<MacDownloadToasts \/>/);
  const toasts = read("src/components/shell/mac-download-toasts.tsx");
  assert.match(toasts, /if \(!macDownloadsAvailable\(\)\) return;/);
  assert.match(toasts, /return available \? <Toaster toasterId=\{TOASTER\} \/> : null;/);
  for (const text of ["Downloading {name}…", "Saved to Downloads", "Show in Finder"]) {
    assert.ok(dictionaries.ja[text], text);
    assert.ok(dictionaries["zh-CN"][text], text);
  }
});

test("a Mac looks for a newer app and a newer release as often: every three hours", () => {
  const plist = build.match(/<key>SUScheduledCheckInterval<\/key><integer>(\d+)<\/integer>/);
  assert.ok(plist, "the app's Info.plist sets how often Sparkle looks (its own default is a day)");
  const updates = read("local/mac/vm/Sources/agentos-vm/Update.swift");
  const look = updates.match(/static let lookEvery: Duration = \.seconds\((\d+) \* (\d+)\)/);
  assert.ok(look, "the VM tool names how often it looks for a release");
  assert.equal(Number(look[1]) * Number(look[2]), Number(plist[1]));
  assert.equal(Number(plist[1]), 3 * 3600);
  assert.match(updates, /try\? await Task\.sleep\(for: Self\.lookEvery\)/);
});

test("Check for updates in Settings looks for a newer app too, and only this Mac's page can ask", () => {
  assert.match(read("src/lib/mac-app.ts"), /tellMacWindow\(\{ checkForUpdates: true \}\)/);
  assert.match(app, /if said\["checkForUpdates"\] as\? Bool == true, from == \.mac \{\n[^}]*checkForNewerApp\(\)/);
  // The menu's Check for Updates… and the page's button reach Sparkle the same way.
  assert.match(app, /func checkForNewerApp\(\) \{\n\s*appUpdater\?\.updater\.checkForUpdatesInBackground\(\)/);
  assert.match(app, /@objc private func checkForUpdates\(\) \{\n\s*checkForNewerApp\(\)/);
  const button = read("src/components/local/local-update-settings.tsx");
  assert.match(button, /const lookForBoth = \(\) => \{\n\s*checkMacAppForUpdates\(\);\n\s*void check\(\);/);
  assert.match(button, /onClick=\{lookForBoth\}/);

  const said: unknown[] = [];
  const before = (globalThis as { window?: unknown }).window;
  try {
    assert.equal(checkMacAppForUpdates(), false, "an ordinary browser has no window to ask");
    (globalThis as { window?: unknown }).window = {
      webkit: { messageHandlers: { agentOSWindow: { postMessage: (message: unknown) => said.push(message) } } },
    };
    assert.equal(checkMacAppForUpdates(), true);
    assert.deepEqual(said, [{ checkForUpdates: true }]);
  } finally {
    (globalThis as { window?: unknown }).window = before;
  }
});

test("what the window says about a download is read as it is, and anything else is nothing", () => {
  assert.deepEqual(readMacDownload({ id: "3", name: "report 2.pdf", state: "saved" }), { id: "3", name: "report 2.pdf", state: "saved" });
  assert.deepEqual(readMacDownload({ id: "1", name: "a.png", state: "started", extra: true }), { id: "1", name: "a.png", state: "started" });
  for (const not of [null, "x", {}, { id: 3, name: "a", state: "saved" }, { id: "3", name: "", state: "saved" }, { id: "3", name: "a", state: "done" }]) {
    assert.equal(readMacDownload(not), null);
  }
});

// A coding agent working in a folder on the Mac (docs/mac-coding-folder.md).
// The page, the window, the VM tool and the agent computer agree on names
// nothing else ties together, and the rules that keep an agent to the folders
// the person chose are spread over the same four.
const codingRuns = read("local/mac/vm/Sources/agentos-vm/CodingRuns.swift");
const codingPolicy = read("local/mac/vm/Sources/agentos-vm/CodingPolicy.swift");
const bridge = read("local/mac/vm/Sources/agentos-vm/Bridge.swift");

test("the window and the page agree on how the folders for coding agents are asked for and told", () => {
  assert.equal(MAC_CODING_FOLDERS_MARK, "data-mac-coding-folders");
  // This Mac's page only: the cloud's agents do not work in a folder on this Mac.
  assert.match(app, /if \(place === "mac"\) root\.setAttribute\("data-mac-coding-folders", ""\)/);
  assert.equal(MAC_CODING_FOLDERS_EVENT, "agent-os:mac-coding-folders");
  assert.match(app, /tellPage\("agent-os:mac-coding-folders", detail\)/);
  assert.match(app, /said\["codingFolders"\] as\? \[String: Any\]/);
  assert.match(read("src/lib/mac-app.ts"), /tellMacWindow\(\{ codingFolders: request \}\)/);
  for (const action of ["choose", "remove"]) assert.match(app, new RegExp(`case "${action}":`));
});

test("a folder gets on the list only through the window's own Finder dialog, or for a browser the Mac approved", () => {
  // The page names an agent, never a folder: the folder is what the person picked.
  assert.match(app, /let panel = NSOpenPanel\(\)[\s\S]{0,900}guard result == \.OK, let url = panel\.url/);
  assert.match(app, /let folder = CodingPolicy\.canonical\(url\.path\)\s+if CodingPolicy\.tooWide\(folder, home: NSHomeDirectory\(\)\)/);
  assert.match(app, /said\["codingFolders"\][\s\S]{0,300}guard from == \.mac, case \.running = app\.state else \{ return \}/);
  // The list is the app's own file, private to the person, written by both
  // processes under one lock, and the app is built with the rules that read it.
  assert.match(app, /home\.appendingPathComponent\("coding-folders\.json"\)/);
  assert.match(app, /try CodingPolicy\.changeApproved\(codingFoldersFile, change\)/);
  assert.match(codingPolicy, /flock\(descriptor, LOCK_EX\)[\s\S]{0,600}\[\.posixPermissions: 0o600\], ofItemAtPath: file\.path/);
  assert.match(codingRuns, /root\.appendingPathComponent\("coding-folders\.json"\)/);
  assert.match(build, /"\$HERE\/vm\/Sources\/agentos-vm\/CodingPolicy\.swift"/);
  // From another device, the VM tool writes it, and only for the session of a
  // browser the Mac approved, checked before anything else is read
  // (MacFolders.swift, RemoteAccess.swift).
  const folders = read("local/mac/vm/Sources/agentos-vm/MacFolders.swift");
  assert.match(folders, /guard let approved else \{[\s\S]{0,400}guard let pass = request\.pass, approved\(pass\) else \{[\s\S]{0,300}switch path \{/);
  assert.match(read("local/mac/vm/Sources/agentos-vm/Bridge.swift"), /approved: remote\.isOn \? \{ remote\.device\(for: \$0\) != nil \} : nil/);
  assert.match(folders, /CodingPolicy\.tooWide\(path, home: home\)[\s\S]{0,600}CodingPolicy\.changeApproved\(file\)/);
});

test("what the window says about folders is read as it is, and anything else is not a list", () => {
  assert.deepEqual(
    readMacCodingFolders({ agents: { cody: ["/Users/me/site", 7], ada: [], broken: "x" }, chosen: { agent: "cody", folder: "/Users/me/site" } }),
    { agents: { cody: ["/Users/me/site"] }, chosen: { agent: "cody", folder: "/Users/me/site" } },
  );
  assert.deepEqual(readMacCodingFolders({ agents: {} }), { agents: {} });
  assert.deepEqual(readMacCodingFolders({ agents: {}, chosen: { agent: "cody" } }), { agents: {} });
  for (const not of [null, "x", {}, { agents: [] }, { agents: "x" }]) assert.equal(readMacCodingFolders(not), null);
});

test("a run starts only in a folder the person chose for that agent, with the command line the Mac wrote", () => {
  // Checked again when the run starts, from the app's file, not from the request.
  assert.match(codingRuns, /let approved = CodingPolicy\.readApproved\(home\.codingFolders\)\s+guard let directory = CodingPolicy\.approved\(folder, agent: agent, in: approved\)/);
  assert.match(codingRuns, /rewritten = try CodingPolicy\.arguments\(tool: tool, arguments\)/);
  assert.match(codingRuns, /posix_spawn_file_actions_addchdir\(&actions, directory\)/);
  // Claude Code on auto, Codex in its sandbox with its own review: never the modes that ask nobody.
  assert.match(codingPolicy, /\["--permission-mode", "auto"\] \+ kept/);
  assert.match(codingPolicy, /"--dangerously-skip-permissions"/);
  assert.match(codingPolicy, /"--dangerously-bypass-approvals-and-sandbox"/);
  assert.match(codingPolicy, /\["--sandbox", "read-only"\] : \["--approve-for-me"\]/);
});

test("a run nobody reads any more is stopped, and closing the app stops them all", () => {
  assert.match(codingRuns, /abandonedAfter: TimeInterval = 120/);
  assert.match(codingRuns, /now - \$0\.lastRead > Self\.abandonedAfter/);
  // By the clock that stands still while the Mac sleeps, or waking would stop every run.
  assert.match(codingRuns, /run\.lastRead = ProcessInfo\.processInfo\.systemUptime/);
  assert.match(read("local/mac/vm/Sources/agentos-vm/Main.swift"), /CodingRuns\.shared\.stopAll\(\)/);
  // A long read waits on its own thread, not on one every other request shares.
  assert.match(bridge, /DispatchQueue\.global\(qos: \.userInitiated\)\.async \{\s+continuation\.resume\(with: Result \{ try coding\(path, body, home: home\) \}\)/);
});

test("the web app carries a run to the paths the Mac answers on, and knows an app too old for it", () => {
  const carrier = read("src/lib/local/coding-folder.ts");
  for (const path of ["/host/coding/folders", "/host/coding/start", "/host/coding/read", "/host/coding/stop"]) {
    assert.match(bridge, new RegExp(`\\("POST", "${path}"\\)`), path);
    assert.match(carrier, new RegExp(`"${path}"`), path);
  }
  assert.match(carrier, /error\.message === "not found"\) return UPDATE_MAC/);
  assert.match(bridge, /return json\(404, \["error": "not found"\]\)/);
});

test("Stop on a server on the Mac answers once it has looked, and both sides agree on why it did not stop", () => {
  const servers = read("local/mac/vm/Sources/agentos-vm/MacServers.swift");
  const page = read("src/lib/local/preview-programs.ts");
  // The bridge sends what Stop came to, not that a signal was sent.
  assert.match(bridge, /let outcome = await withCheckedContinuation/);
  assert.match(bridge, /return json\(200, outcome\.answer\)/);
  assert.doesNotMatch(bridge, /\["stopped": stopped\]/);
  for (const reason of ["supervised", "restarted", "running"]) {
    assert.match(servers, new RegExp(`"reason": "${reason}"`), reason);
    assert.match(page, new RegExp(`const STOP_REASONS: readonly string\\[\\] = \\[[^\\]]*"${reason}"`), reason);
  }
  // A job launchd runs is said, never signalled, and never removed from here:
  // the only thing asked of launchctl anywhere in the VM tool is its list.
  assert.match(servers, /if let label = Self\.supervisor\(of: targets, jobs: jobs\(\)\) \{ return \.supervised\(label: label\) \}\s+for target in targets \{ kill\(target\.pid, SIGTERM\) \}/);
  const asked = [...servers.matchAll(/"\/bin\/launchctl"\)\s+process\.arguments = \[([^\]]*)\]/g)].map((found) => found[1]);
  assert.deepEqual(asked, ['"list"']);
  for (const file of ["Bridge.swift", "CodingRuns.swift", "Main.swift", "Network.swift", "Preview.swift", "CodingPolicy.swift", "CodingWorktrees.swift", "LeftOver.swift"]) {
    assert.doesNotMatch(read(`local/mac/vm/Sources/agentos-vm/${file}`), /launchctl/, file);
  }
  // The job's label goes into a command the person copies: only a plain name is shown.
  assert.match(page, /const JOB_LABEL = \/\^\[A-Za-z0-9\]\[A-Za-z0-9\._-\]\{0,127\}\$\//);
  assert.match(read("src/components/chat/browser/chat-running-servers.tsx"), /launchctl remove \{job\}/);
});

test("the folder's note, its doc and the tests name one way to start a server that outlasts the run", () => {
  const note = read("apps/mastra-runtime/src/tools/mac-folder.ts");
  const line = note.match(/export const MAC_SERVER_START =\s+"([^"]+)";/)?.[1];
  assert.ok(line, "the start line is one plain string");
  // The open-source tree has no docs/ (oss/export-config.ts), so only this repository checks the doc.
  if (existsSync(path.join(root, "docs/mac-coding-folder.md"))) {
    assert.ok(read("docs/mac-coding-folder.md").includes(`\n${line}\n`), "the doc shows the same line");
  }
  assert.match(note, /Never have a server started with \\`launchctl\\`/);
  // Both coding agents send the person's Mac work to that note, and neither says how in its own words.
  for (const copy of ["src/lib/specialists/claude-code-copy.ts", "src/lib/specialists/codex-copy.ts"]) {
    const text = read(copy);
    assert.equal(text.match(/the way the note about that folder says/g)?.length, 1, copy);
    assert.doesNotMatch(text, /setsid|launchctl/, copy);
  }
});

test("the chat list asks the Mac's gh where a pull request stands, and gets only the state back", () => {
  const carrier = read("src/lib/local/github-pulls.ts");
  assert.match(bridge, /\("POST", "\/host\/github\/pulls"\)/);
  assert.match(carrier, /"\/host\/github\/pulls"/);
  // One command, `gh api repos/<owner>/<name>/pulls/<number>`, for at most six, off the shared threads.
  assert.match(bridge, /process\.arguments = \["api", path\]/);
  assert.match(bridge, /path: "repos\/\\\(pull\.repository\)\/pulls\/\\\(pull\.number\)"/);
  assert.match(bridge, /\}\.prefix\(6\)/);
  assert.match(bridge, /DispatchQueue\.global\(qos: \.utility\)\.async \{\s+continuation\.resume\(with: Result \{ try githubPulls\(body\) \}\)/);
  // What goes back is the repository, the number and the state: never what gh printed.
  assert.match(bridge, /answers\.set\(index, \["repository": pull\.repository, "number": pull\.number, "state": state\]\)/);
});

test("the agent's command, the tool that prepares it and the image agree on the marker and the relay", () => {
  const marker = ".agent-os-mac-folder.json";
  assert.match(read("apps/mastra-runtime/src/tools/mac-folder.ts"), new RegExp(`MAC_FOLDER_MARKER = "${marker.replaceAll(".", "\\.")}"`));
  assert.match(read("apps/mastra-runtime/shims/mac-folder-relay.mjs"), new RegExp(`MARKER = "${marker.replaceAll(".", "\\.")}"`));
  for (const tool of ["claude", "codex"]) {
    const front = read(`apps/mastra-runtime/shims/${tool}`);
    assert.match(front, new RegExp(`if \\[ -f \\./${marker.replaceAll(".", "\\.")} \\]; then\\s+exec node "\\$\\{AGENT_OS_SHIM_LIB:-/opt/agent-os/lib}/mac-folder-relay\\.mjs" ${tool} "\\$@"`));
  }
  const image = read("apps/mastra-runtime/Dockerfile");
  assert.match(image, /COPY --chmod=0755 shims\/codex \/opt\/agent-os\/bin\/codex/);
  assert.match(image, /COPY --chmod=0644 shims\/mac-folder-relay\.mjs \/opt\/agent-os\/lib\/mac-folder-relay\.mjs/);
  // The folder's block in a message and what the agent computer reads back from it.
  assert.match(read("apps/mastra-runtime/src/coding-thread-info.ts"), /<mac-folder>/);
});

test("the image leaves the relay where an agent's command, which is never root, can open it", () => {
  // `COPY --chmod=0644` made /opt/agent-os/lib itself 0644 in 0.343.0: root
  // read the relay, every agent command got "Cannot find module".
  const image = read("apps/mastra-runtime/Dockerfile");
  const makesDirectory = image.indexOf("RUN install -d -m 0755 /opt/agent-os/lib");
  const copiesRelay = image.indexOf("COPY --chmod=0644 shims/mac-folder-relay.mjs /opt/agent-os/lib/mac-folder-relay.mjs");
  assert.ok(makesDirectory > 0 && copiesRelay > makesDirectory, "the directory is made, with its own mode, before the relay is copied into it");
  // And the build itself proves it as the user commands run as.
  const proof = image.slice(copiesRelay).match(/RUN setpriv --reuid="\$\(id -u agentos\)" --regid="\$\(id -g agentos\)" --clear-groups \\\n\s+sh -c '([^']+)'/);
  assert.ok(proof, "the build checks the fronts and the relay as the agentos user");
  for (const check of ["test -x /opt/agent-os/bin/claude", "test -x /opt/agent-os/bin/codex", "test -r /opt/agent-os/lib/mac-folder-relay.mjs"]) {
    assert.ok(proof[1].includes(check), check);
  }
});
