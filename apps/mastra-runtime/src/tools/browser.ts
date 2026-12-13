import { AgentBrowser } from "@mastra/agent-browser";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, readlinkSync, unlinkSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join, resolve as resolvePath } from "node:path";

import { agentBrowserProfile, legacyBrowserProfile, loadEnv } from "../config.js";
import {
  applyTakeoverInput,
  isBlankTakeoverPage,
  takeoverStartUrl,
  type BrowserWatch,
  type PageShaper,
  type TakeoverBrowserHold,
  type TakeoverPageLike,
} from "../browser-takeover.js";
import {
  createSharedHands,
  reportsPersonTouch,
  usesPointerOrKeys,
  withPersonTouchNote,
  type SharedHands,
} from "../browser-shared-hands.js";
import { browserDensity } from "./browser-sharp.js";
import type { AgentOsEdition } from "../edition.js";
import {
  BROWSER_DOWNLOAD_TOOL_ID,
  makeBrowserDownloadTool,
  type BrowserManagerLike,
} from "./browser-download.js";
import {
  BROWSER_UPLOAD_TOOL_ID,
  makeBrowserUploadTool,
  type UploadManagerLike,
} from "./browser-upload.js";
import { uploadVideoForChat } from "./media-common.js";
import { DISPATCH_TRIGGER_KIND } from "./common.js";
import {
  RECORD_LIMITS,
  resolveFfmpeg,
  startClipRecording,
  type RecorderPageLike,
  type RecordingHandle,
} from "./browser-record.js";
import {
  allBrowserCredentialValues,
  credentialLabelSegment,
  listBrowserCredentialLabels,
  loadRuntimeSecretStore,
  readBrowserCredential,
  readBrowserCredentialMeta,
} from "../secrets.js";
import { allowedSignInSites, pageSiteHost, signInSiteHost } from "../browser-signin-sites.js";
import {
  withPasswordRedaction,
  type PasswordPageLike,
  type RedactionSources,
} from "./browser-redact.js";
import { RUNTIME_LIMITS } from "../runtime-limits.js";
import { BROWSER_PARK_LIMITS, BrowserParking, shouldParkBrowser, type ParkPage } from "./browser-park.js";
import { isWebAddress, WEB_ADDRESSES_ONLY_NOTE } from "./browser-url-guard.js";
import { createMacReach, type MacReach, type OwnProgram, type ReachContext, type ReachPage } from "./browser-mac-reach.js";
import { turnActsForThePerson } from "./mac-folder.js";
import { callAgentOsApi } from "../tool-http.js";
import {
  threadKey,
  ThreadTabRegistry,
  toolCallThreadId,
  type SharedTabManager,
  type TabPage,
} from "./browser-thread-tabs.js";
import { chatFileAppName, rememberTurnScreenshot } from "../chat-files.js";
import { channelTurn, channelTurnKey } from "../reply-buttons.js";

// The browser-automation toolset contributed by the AgentBrowser provider
// (@mastra/agent-browser, Playwright-backed). The agent drives a real Chromium:
// navigate, click, type, snapshot the accessibility tree, screenshot, etc. The
// Chromium binary is BAKED INTO the runtime image (see apps/mastra-runtime/Dockerfile);
// these tools only work on a box sized for it — the control-plane "Browser"
// integration bumps the tenant to an 8 GB plan when it attaches them.
//
// IDs mirror @mastra/agent-browser's BROWSER_TOOLS map verbatim. We keep our own
// copy (rather than importing it) so the catalog + known-id set stay static and
// don't force the provider to be constructed at module load.
export const BROWSER_CATALOG: ReadonlyArray<{ id: string; label: string; description: string }> = [
  { id: "browser_goto", label: "Browser: go to URL", description: "Navigate the browser to a URL." },
  { id: "browser_snapshot", label: "Browser: snapshot", description: "Capture the page's accessibility tree (element refs the other browser tools target)." },
  { id: "browser_click", label: "Browser: click", description: "Click an element by its snapshot ref." },
  { id: "browser_type", label: "Browser: type", description: "Type text into an input by its snapshot ref." },
  { id: "browser_fill_secret", label: "Browser: fill saved credential", description: "Type one of this agent's saved sign-in credentials into a field by label, without the value passing through the model." },
  { id: "browser_request_signin", label: "Browser: request a sign-in", description: "Show a secure input card in the chat asking the user to save a website sign-in (email/username and password) — the values go straight to the encrypted store, never through the conversation." },
  { id: "browser_request_takeover", label: "Browser: hand control to the user", description: "Bring this agent's browser in front of the user for a step only a person can do — a bot check, an SMS code, an authenticator code: in the Browser tab beside the chat, or with a Take control button where that tab can't be shown." },
  { id: "browser_press", label: "Browser: press key", description: "Press a keyboard key (e.g. Enter, Tab)." },
  { id: "browser_select", label: "Browser: select option", description: "Choose an option in a <select> dropdown." },
  { id: "browser_scroll", label: "Browser: scroll", description: "Scroll the page or an element." },
  { id: "browser_close", label: "Browser: close", description: "Close this conversation's browser tabs (the browser itself closes once no other conversation is using it)." },
  { id: "browser_hover", label: "Browser: hover", description: "Hover the pointer over an element." },
  { id: "browser_back", label: "Browser: back", description: "Navigate back in history." },
  { id: "browser_dialog", label: "Browser: dialog", description: "Accept or dismiss a JS dialog (alert/confirm/prompt)." },
  { id: "browser_wait", label: "Browser: wait", description: "Wait for a condition or timeout." },
  { id: "browser_tabs", label: "Browser: tabs", description: "List, open, switch, or close this conversation's browser tabs." },
  { id: "browser_drag", label: "Browser: drag", description: "Drag from one element to another." },
  { id: "browser_screenshot", label: "Browser: screenshot", description: "Capture a screenshot of the current page." },
  { id: "browser_record", label: "Browser: record clip", description: "Record a short video clip of the browser session, with automatic zoom toward clicks and typing." },
  { id: "browser_evaluate", label: "Browser: evaluate", description: "Run a JS expression in the page and return the result." },
  { id: "browser_download", label: "Browser: download file", description: "Download a file the page serves (click a download link, or fetch a direct URL with the browser's session) and save it into the current user's workspace." },
  { id: "browser_upload", label: "Browser: upload file", description: "Attach files from the current user's workspace (a chat attachment, a saved or downloaded file) to a file field or upload button on the page." },
] as const;

export const BROWSER_TOOL_IDS: ReadonlySet<string> = new Set(BROWSER_CATALOG.map((t) => t.id));

/**
 * What a browsing agent is told about screenshots, on every agent computer:
 * one when the person asks, never one per step. In the Agent OS app (the Mac
 * app and the web app alike) the Browser tab beside the chat shows the
 * agent's browser live and comes to the front when it starts browsing
 * (browser-takeover.ts, `runBrowserWatch`), so a picture of every step is a
 * second copy of what the person can already look at. Where nobody can see
 * the browser (a chat app, a task nobody watches) the agent says in words
 * what it did, and the person asks for a picture when they want one.
 */
const SCREENSHOTS_WHEN_ASKED = `Do not take a screenshot of every step. In the Agent OS app the Browser tab beside the chat shows your browser live and comes to the front when you start browsing, so the person can watch it there. Call \`browser_screenshot\` only when the person asks to see the page, or the task you were given asks for one. In a message from a chat app such as Slack or Lark, call \`browser_link\` once in a turn where you browsed: it puts a button under your reply that opens your browser live in Agent OS, where the person watches and can step in. Where nobody watches (a task that runs on its own), say in words what you did and what the page shows: they can ask for a screenshot.`;

const BROWSER_TOOLS_SYSTEM_PROMPT_TEXT = `## Browser
You can drive a real web browser with the \`browser_*\` tools. Typical loop: \`browser_goto\` a URL, then \`browser_snapshot\` to read the page and get element refs, then \`browser_click\` / \`browser_type\` / \`browser_press\` against those refs. When the element you need has no ref (a clickable row, card or line of text that isn't a button), take the snapshot again with \`clickable: true\` instead of guessing or handing the browser to the user. ${SCREENSHOTS_WHEN_ASKED} The capture is shown to the user in chat automatically; don't paste the image or its URL into your reply. To read a page yourself, use \`browser_snapshot\`, not a screenshot. The browser is YOURS: you have your own, with its own cookies and saved logins, separate from every other agent's. It keeps that session between runs, so once you've signed into a site you stay signed in — don't re-enter credentials unless asked. The flip side is that another agent signing in somewhere does nothing for you: if you land on a sign-in wall, it's yours to get through, so ask the user rather than assuming a colleague's session carries over. Each conversation you are in has its own tabs in that browser, with the same logins: \`browser_tabs\` lists and switches only this conversation's tabs, and a page you opened in another chat or task is not here — open it again.

For reusable account passwords at a sign-in wall, use \`browser_fill_secret\`: it types a saved credential by label from the encrypted store without exposing the value to the model. Call it with no arguments to list labels and their saved username/email; type the username with \`browser_type\`. If the reusable password is missing, call \`browser_request_signin\` with a label and the site to show the secure input card, then end your turn. If no chat surface is available, point the user to your Connections tab or Settings → Keychain. Never ask for reusable passwords in chat. For one-time codes and document-specific temporary passwords, follow the shared ONE-TIME CODES & DOCUMENT PASSWORDS instructions: authorized Gmail retrieval and \`browser_type\` input are allowed without a dedicated secret handoff tool. Avoid screenshots and recordings while sensitive values are visible. For a link the user must open or scan, use \`show_qr\`, not the browser.

You can save files from the web into the user's workspace with \`browser_download\`. For a link or button that downloads a file, pass its \`ref\` from the latest snapshot; for a direct file link — or a file the browser opened in its viewer instead of downloading, common for PDFs — pass the \`url\` (it is fetched with your browser's cookies, so files behind your signed-in session work). The tool returns the saved file's workspace path: cite that path in backticks in your reply so the user gets a clickable preview card. For data you extracted yourself from a page (a table, a list), don't screenshot it — write it as a real file (CSV, Markdown) with the workspace file tools under the current thread's outputs folder, and cite that path the same way.

The other direction is \`browser_upload\`: when a page asks for a file (a receipt, a résumé, a CSV to import), pass the \`ref\` of its file input or its "Choose file" / "Upload" button or dropzone, and the workspace \`paths\` of the files — a file the user attached in chat (its \`raw\` path), or one you saved or downloaded. Never click a file button with \`browser_click\`: that opens a file dialog you can't operate. Attaching usually doesn't send anything yet, so press the form's own upload/submit button afterwards and snapshot to confirm. If the user wants a file uploaded that isn't on this agent computer, ask them to attach it in chat.

Printing is disabled in this browser: a page's "print" / "printable version" link opens no dialog and produces nothing, so don't rely on it. To keep a copy of a page, use \`browser_download\` when the site offers a PDF or file link; otherwise open the printable view and take \`browser_screenshot\` with \`fullPage: true\`.

When the person asks to see a multi-step interaction as motion — filling a long form, a checkout, a sign-up flow — record a short clip rather than a string of screenshots: call \`browser_record\` with \`{"action":"start"}\`, do the steps, then \`{"action":"stop"}\`. The clip is encoded with an automatic zoom that follows where you click and type, and it is shown to the user in chat like a screenshot — don't paste the path or a link into your reply. Recording covers the tab you started it on and stops by itself after the cap, so keep clips focused on one flow.

For web search, use DuckDuckGo: \`browser_goto\` \`https://duckduckgo.com/?q=<query>\` and read the results from the snapshot. Don't search on Google or Bing — they serve automated browsers a verification/"unusual traffic" page instead of results. (If a \`brave_web_search\` tool is attached, prefer it for quick lookups and use the browser to open the results.)

When a page blocks you with something only a person can finish — a bot check (a CAPTCHA, "verify you are human", a security check the page silently refuses to advance past), a one-time code sent to the user's phone, an authenticator app code or approval — never try to defeat or guess it. Call \`browser_request_takeover\` with the page URL and one line on what needs finishing. In the Agent OS app this brings your browser to the front in the Browser tab beside the chat, where they do the step themselves; where that tab can't be shown (a phone, a group or project discussion) they get a Take control button in the chat instead. Then say in your reply, in one short sentence, what they need to do in your browser and to send a message when it is done, and end your turn: their next message tells you when. Then take a fresh \`browser_snapshot\` and continue from whatever page the browser is on; whatever they signed into stays signed in for you.

Passkeys never work in your browser: the user's passkeys live on their own phone or computer and can't reach it, not even while they use your browser, so a passkey screen ("Use your passkey", a spinner waiting for one) just waits forever. When a sign-in asks for a passkey, choose the page's other option yourself — "Use another method", "Try another way", "Use password" — and carry on from there. If you hand the browser over before that choice appears (for the user to type their password, say), tell them in your reply, and in \`reason\`, to pick another method (password, authenticator app, SMS or backup code) if the site asks for a passkey. If the account has no other way in, tell the user it can only sign in with a passkey, which your browser can't use.`;

/**
 * On a person's Mac, `localhost` in the agent's browser goes through the
 * agent computer's loopback proxy (browser-loopback.ts), so a port where
 * nothing listens fails with a SOCKS error rather than "connection refused".
 */
export const LOCALHOST_ON_THE_MAC = `On this Mac, \`localhost\` in your browser reaches a server your own commands run here, then a server running on the Mac from a folder the person picked for you (a dev server the coding CLI started there), then this agent computer's own port. \`net::ERR_SOCKS_CONNECTION_FAILED\` at a \`localhost\` address means nothing answers on that port in any of those places: the server is not running (yet), or it listens on another port. Servers on the Mac open only in a chat the person started in the Agent OS app: in a chat from a chat app, a visitor's or another product's, \`localhost\` reaches only programs your own commands run here, and any other \`localhost\` address shows a page saying it is not opened in this chat.`;

/**
 * The person uses the agent's browser too, from the Browser tab beside the
 * chat, while the agent works (browser-shared-hands.ts): on a person's own
 * computer and in the web app alike. The agent has to know two things: that
 * the page can change under it, and how it is told.
 */
export const SHARED_BROWSER = `The person can use your browser too: in the Browser tab beside the chat in the Agent OS app they click, scroll and type in the same page while you work, and nothing is handed over or back. When they clicked, typed or went to another page since your last step, your next browser tool result says so in \`userActivity\`. Take a fresh \`browser_snapshot\` then, before you act: refs from an earlier snapshot may no longer hold. Do not undo what they did unless they ask.`;

/**
 * The browser guidance for this agent computer: the shared text, and that the
 * person uses the browser too. A local edition's adds what `localhost`
 * reaches there.
 */
export function browserToolsSystemPrompt(edition: AgentOsEdition): string {
  if (edition !== "local") return `${BROWSER_TOOLS_SYSTEM_PROMPT_TEXT}\n\n${SHARED_BROWSER}`;
  return `${BROWSER_TOOLS_SYSTEM_PROMPT_TEXT}\n\n${SHARED_BROWSER}\n\n${LOCALHOST_ON_THE_MAC}`;
}

// --- Per-agent browser sessions ---------------------------------------------
//
// ONE BROWSER PER AGENT, not per tenant. Each browsing agent gets its own
// AgentBrowser driving its own Chromium against its own profile dir
// (`agents/<slug>/.config/browser/profile`), matching how every other per-agent
// credential on this runtime is scoped (lark/gws/gh/codex config homes in
// config.ts). Two consequences, both wanted:
//
//   - Isolation: one agent signing into a site does not sign the others in.
//   - Concurrency: Chromium locks a user-data-dir to a single process, so the
//     previous one-profile-per-tenant layout meant the second agent to browse
//     had its launch REFUSED ("The profile appears to be in use by another
//     Chromium process"). Separate dirs, separate locks, no collision.
//
// `scope: 'shared'` is still right WITHIN an agent: all of that agent's threads
// share its one browser, so a login it performs in one conversation is there in
// the next. Thread scope would fan out to one Chromium per conversation against
// the same profile path (the provider hands every thread manager the same
// `profile`), i.e. the collision again, one level down. What threads do NOT
// share is tabs: each conversation drives its own tabs in that one browser
// (browser-thread-tabs.ts), so two of them browsing at once don't steer each
// other's page.
//
// Sessions are keyed by slug and built at most once per process: `buildAgents`
// re-runs on every agent edit and membership push, and re-instantiating here
// would leak an AgentBrowser (and eventually a Chromium) per rebuild.
type BrowserSession = {
  slug: string;
  /** Chromium user-data-dir this session launches against; its `SingletonLock` names the live pid. */
  profile: string;
  provider: AgentOsAgentBrowser;
  tools: Record<string, ReturnType<typeof createTool>>;
  /** Wall-clock of the last tool call, for LRU eviction. */
  lastUsedAt: number;
  /** Tool calls currently executing against this browser (never evict a busy one). */
  inFlight: number;
  /** Active `browser_record` captures by thread key (any one counts as busy for eviction). */
  recordings: Map<string, RecordingHandle>;
  /**
   * A person is driving this browser (`browser_request_takeover`). Held as
   * in-flight for eviction, and the agent's own browser tools refuse until it
   * is handed back — two drivers on one page is worse than a short wait.
   */
  takeover: { startedAt: number } | null;
  /** The thread that last asked for a takeover: its tab is the one a person is handed. */
  takeoverThread: string | null;
  /**
   * The agent and a person using this browser at the same time, from the Mac
   * app's Browser tab (browser-shared-hands.ts). Nothing but a watch with
   * hands ever changes it, so everywhere else it does nothing.
   */
  hands: SharedHands;
  /**
   * Which of this agent's conversations may open servers on the person's
   * Mac (browser-mac-reach.ts): only those whose turns act for the person.
   * Does nothing where no proxy reaches a Mac.
   */
  reach: MacReach;
  /** The blank tab put in front of this browser while nobody uses it (browser-park.ts). */
  parking: BrowserParking;
  /** When a view (the Browser tab) last asked for this browser's page; 0 for never. */
  lastWatchedAt: number;
};

const sessions = new Map<string, BrowserSession>();

/**
 * Whether an agent runs a program in its own sandbox on a port: set by the
 * server once the proxy the agents' browsers send `localhost` through is
 * listening (server.ts, browser-loopback.ts). Null until then, and always in
 * the cloud, where no browser reaches a Mac and nothing is guarded.
 */
let ownLoopbackProgram: OwnProgram | null = null;

export function setBrowserOwnPrograms(find: OwnProgram | null): void {
  ownLoopbackProgram = find;
}

/** Key for callers with no agent identity (standalone/dev tool resolution). */
const UNBOUND_KEY = "";

/** One place for the browser's CSS viewport — the recorder needs it too. */
const BROWSER_VIEWPORT = { width: 1280, height: 800 } as const;

/**
 * How far a person looking at the browser may change the page's shape
 * (`pageShaper`). Its height only: 500 is a short, wide panel, and 2000 is the
 * panel at its narrowest in a tall window (560 by 875 points), which is two
 * and a half times the pixels the browser draws otherwise and as much as is
 * worth drawing. A panel outside that range gets the nearest page, with a
 * band beside it. `restoreMs` is how long after the last look the page keeps
 * the shape: taking the controls closes one socket and opens another, and
 * the page should not jump back and forth in between.
 */
export const PAGE_SHAPE_LIMITS = { minHeight: 500, maxHeight: 2000, restoreMs: 2_500 } as const;

type ShapedPage = TakeoverPageLike & {
  setViewportSize(size: { width: number; height: number }): Promise<void>;
};

/** Pages some session has given a shape to: who holds each, and its way back. */
const shapedPages = new WeakMap<object, { holders: Set<symbol>; restore?: NodeJS.Timeout }>();

/**
 * One session's way of giving the agent's page the shape of the panel it is
 * shown in (see `PageShaper`). The page stays as wide as it is, so a site
 * lays out as the agent knows it, and becomes as tall as the panel.
 *
 * It is the agent's own page that changes, while the agent may be using it.
 * A page taking a new height is something every site handles (it is a window
 * being resized), and the refs a snapshot gave stay good. Not while a clip
 * is being filmed in this browser, though: a clip has one size from its first
 * frame to its last. And once nobody shapes a page it goes back to the
 * browser's own size, so what an agent's screenshot looks like does not
 * depend on who looked at its browser last week. Exported for the unit test.
 */
export function pageShaper(
  recording: () => boolean,
  limits: { minHeight: number; maxHeight: number; restoreMs: number } = PAGE_SHAPE_LIMITS,
): PageShaper {
  const me = Symbol("shape");
  return {
    reshape: async (page, height) => {
      if (recording() || page.isClosed()) return null;
      const target = {
        width: BROWSER_VIEWPORT.width,
        height: Math.round(Math.min(limits.maxHeight, Math.max(limits.minHeight, height))),
      };
      const entry = shapedPages.get(page) ?? { holders: new Set<symbol>() };
      clearTimeout(entry.restore);
      entry.restore = undefined;
      entry.holders.add(me);
      shapedPages.set(page, entry);
      const now = page.viewportSize?.() ?? null;
      if (now?.width !== target.width || now.height !== target.height) {
        await (page as ShapedPage).setViewportSize(target);
      }
      return target;
    },
    release: (page) => {
      const entry = shapedPages.get(page);
      if (!entry) return;
      entry.holders.delete(me);
      if (entry.holders.size > 0 || entry.restore) return;
      entry.restore = setTimeout(() => {
        entry.restore = undefined;
        if (entry.holders.size > 0) return;
        shapedPages.delete(page);
        if (page.isClosed() || recording()) return;
        void (page as ShapedPage).setViewportSize({ ...BROWSER_VIEWPORT }).catch(() => undefined);
      }, limits.restoreMs);
      entry.restore.unref?.();
    },
  };
}

/**
 * Page-level guard installed into every page the browser opens.
 *
 * `window.print()` is the one call a page can make that wedges a HEADED
 * Chromium: it opens a native, modal print dialog that blocks the renderer's
 * main thread, so every later CDP call against that page (a click, a
 * screenshot, even `page.title()`) waits forever — the agent can't dismiss a
 * native dialog, and neither can we. Seen live on a "print this receipt"
 * link, which froze an agent's browser and, through the per-thread run lock,
 * its whole chat thread. There is no printer here, so stubbing it out costs
 * nothing the agent could use; the system prompt points at `browser_download`
 * / `browser_screenshot` for keeping a copy of a page instead. Exported for
 * the unit test.
 */
export const BROWSER_PAGE_GUARD_SCRIPT = `(() => {
  try {
    const suppressed = () => {
      try { console.warn("[agent-os] window.print() suppressed: printing is disabled in this browser"); } catch {}
    };
    Object.defineProperty(window, "print", { value: suppressed, configurable: true, writable: true });
  } catch {}
})();`;

type InitScriptContext = { addInitScript?: (script: string) => Promise<void> };

/**
 * Install the page guard on the launched context. Playwright applies an init
 * script to every page created or navigated afterwards, which covers the
 * initial about:blank page's first navigation too. Returns whether it was
 * installed. Exported for the unit test.
 */
export async function installPageGuards(manager: unknown): Promise<boolean> {
  const ctx = (manager as { getContext?: () => InitScriptContext | null } | null)?.getContext?.();
  if (!ctx?.addInitScript) return false;
  try {
    await ctx.addInitScript(BROWSER_PAGE_GUARD_SCRIPT);
    return true;
  } catch (err) {
    console.warn("[browser] could not install page guards; native print dialogs stay possible", err);
    return false;
  }
}

type ProviderManager = Awaited<ReturnType<AgentBrowser["getManagerForThread"]>>;

/** `browser_snapshot`'s input: upstream's, plus `clickable` (makeSnapshotTool). */
type SnapshotToolInput = Parameters<AgentBrowser["snapshot"]>[0] & { clickable?: boolean };

/**
 * `browser_snapshot` rebuilt with a `clickable` option. Not a wrapper around
 * upstream's tool: Mastra validates input against the schema a tool was
 * built with, so an added field would be stripped before it got here. Same
 * thread handling as upstream's `createSnapshotTool`.
 */
function makeSnapshotTool(provider: AgentOsAgentBrowser): ReturnType<typeof createTool> {
  return createTool({
    id: "browser_snapshot",
    description:
      "Get the page's accessibility tree, with element refs like @e1 that the other browser tools target. If something you need to click has no ref — a row, card or line of text a site made clickable without making it a button (a calendar's date-and-time line, a custom dropdown) — call again with clickable: true, which also lists those elements as `clickable` with refs browser_click accepts.",
    inputSchema: z.object({
      interactiveOnly: z.boolean().optional().describe("Only include interactive elements (default: true)"),
      maxDepth: z.number().optional().describe("Maximum depth of the tree to return"),
      clickable: z
        .boolean()
        .optional()
        .describe(
          "Also give refs to elements with a pointer cursor, an onclick handler or a tabindex that have no button or link role (default: false). Use it when the element you need is missing from a normal snapshot.",
        ),
    }),
    execute: async (input, context) => {
      const threadId = (context as { agent?: { threadId?: string } } | undefined)?.agent?.threadId;
      provider.setCurrentThread(threadId);
      await provider.ensureReady();
      return provider.snapshot(input, threadId);
    },
  });
}

/**
 * The provider, with the page guard installed the moment its Chromium is up
 * and every conversation on its own tabs: wherever upstream asks for a
 * thread's manager or page, it gets that thread's `ThreadTabs`.
 */
export class AgentOsAgentBrowser extends AgentBrowser {
  readonly threadTabs: ThreadTabRegistry;

  /** Called once a new Chromium is up, and once one closed (browser-mac-reach.ts). */
  onRelaunch: (() => Promise<void>) | null = null;

  constructor(
    config: ConstructorParameters<typeof AgentBrowser>[0],
    isThreadBusy: (key: string) => boolean = () => false,
    prepareTab?: (key: string, page: TabPage) => Promise<void>,
  ) {
    super(config);
    this.threadTabs = new ThreadTabRegistry(
      () => this.sharedManager as unknown as SharedTabManager | null,
      { isBusy: isThreadBusy, prepare: prepareTab },
    );
    // Upstream declares `getPage` private, so TypeScript won't let it be
    // overridden; an own property shadows the prototype method all the same,
    // and every provider tool reaches its page through it.
    Object.defineProperty(this, "getPage", {
      value: (threadId?: string) => this.threadTabs.view(threadId).ensurePage(),
      configurable: true,
      writable: true,
    });
  }

  override async getManagerForThread(threadId?: string): Promise<ProviderManager> {
    return this.threadTabs.view(threadId) as unknown as ProviderManager;
  }

  /**
   * `browser_snapshot` with `clickable`: the same snapshot, plus refs for
   * elements a site made clickable without a button role — a pointer cursor,
   * an onclick handler or a tabindex (agent-browser's `cursor` option). Google
   * Calendar's date-and-time line in a task dialog is one: without this it
   * has no ref, `browser_click` takes refs only, and the agent cannot set a
   * task's time. Those refs carry a CSS selector, which `getLocatorFromRef`
   * resolves directly.
   */
  override async snapshot(input: SnapshotToolInput, threadId?: string): ReturnType<AgentBrowser["snapshot"]> {
    if (!input?.clickable) return super.snapshot(input, threadId);
    const tabs = this.threadTabs.view(threadId);
    tabs.snapshotExtras = { cursor: true };
    try {
      return await super.snapshot(input, threadId);
    } finally {
      tabs.snapshotExtras = null;
    }
  }

  /** The thread's active tab URL; null (never a new tab) when it has none. */
  override async getCurrentUrl(threadId?: string): Promise<string | null> {
    if (!this.isBrowserRunning()) return null;
    const tabs = this.threadTabs.peek(threadId);
    try {
      return tabs?.hasPages() ? tabs.getPage().url() : null;
    } catch {
      return null;
    }
  }

  protected override async doLaunch(): Promise<void> {
    // A launch is a new Chromium: whatever tabs the last one had are gone.
    this.threadTabs.reset();
    await super.doLaunch();
    await installPageGuards(this.sharedManager);
    await this.onRelaunch?.();
  }

  protected override async doClose(): Promise<void> {
    try {
      await super.doClose();
    } finally {
      this.threadTabs.reset();
      await this.onRelaunch?.().catch(() => undefined);
    }
  }

  /** The running Chromium's browser context, or null. */
  browserContext(): unknown {
    const manager = this.sharedManager as unknown as { getContext?: () => unknown } | null;
    return manager?.getContext?.() ?? null;
  }
}

/**
 * The agent browsing with this profile, for the proxy the agents' browsers
 * send `localhost` through (browser-loopback.ts): only an agent's own
 * session, never the unbound one.
 */
export function browserAgentForProfile(browser: { profile: string }): string | null {
  const profile = resolvePath(browser.profile);
  for (const session of sessions.values()) {
    if (session.slug !== UNBOUND_KEY && resolvePath(session.profile) === profile) return session.slug;
  }
  return null;
}

/**
 * The browser tools for ONE agent, lazily instantiated. Returns the full
 * toolset; callers pick the ids the agent opted into via `tool_names`.
 *
 * `agentSlug` selects (and, first time, creates) that agent's session. Omitting
 * it — standalone/dev callers with no agent in hand — falls back to the legacy
 * tenant-shared profile rather than inventing an identity.
 *
 * Persistence ("keep logins"): Chromium's `profile` (user-data-dir) lives on the
 * durable per-tenant volume. It writes cookies, localStorage, and IndexedDB there
 * and reloads them on next launch, so a logged-in session survives scale-to-zero
 * and image re-pulls. The volume is the store; nothing extra to save.
 */
export function browserTools(agentSlug?: string): Record<string, ReturnType<typeof createTool>> {
  const key = agentSlug || UNBOUND_KEY;
  const existing = sessions.get(key);
  if (existing) return existing.tools;

  const env = loadEnv();
  const profile = key === UNBOUND_KEY
    ? legacyBrowserProfile(env.root)
    : agentBrowserProfile(env.root, key);
  // Chromium creates the user-data-dir itself, but not always its parents, and a
  // launch failure here surfaces to the agent as an opaque Playwright error.
  try {
    mkdirSync(profile, { recursive: true });
  } catch {
    // Non-fatal: let the launch produce the real diagnostic.
  }
  // Clear a lock left behind by a container that no longer exists — see
  // `sweepStaleProfileLock`. Done once per agent per process, BEFORE the first
  // launch, which is the only moment we can be sure no Chromium of ours holds it.
  sweepStaleProfileLock(profile);

  const recordings = new Map<string, RecordingHandle>();
  const provider = new AgentOsAgentBrowser(
    {
      // Run headed (real Chromium UI) rather than the headless shell: many login
      // pages fingerprint and block headless Chrome, so headed gets through more
      // of them. There's no physical display in the container — the runtime
      // entrypoint starts an Xvfb virtual display and exports DISPLAY, which
      // Chromium draws into. (Google/Bing still detect automation; the prompt
      // above steers agents to DuckDuckGo for browser-based search.)
      headless: false,
      // Shared across THIS agent's threads — see the note above.
      scope: "shared",
      viewport: BROWSER_VIEWPORT,
      profile,
      // The bundled Chromium at double pixel density, so the live view is as
      // sharp as the person's screen (browser-sharp.ts). Undefined only in an
      // image without the launcher: the bundled one, plain.
      executablePath: browserDensity(env).executablePath,
    },
    // A conversation whose tab is being filmed keeps its tabs.
    (thread) => recordings.get(thread)?.isActive() ?? false,
    (thread, page) => reach.prepare(thread, page as unknown as ReachPage),
  );
  const reach = createMacReach({
    agent: key,
    ownProgram: () => (key === UNBOUND_KEY ? null : ownLoopbackProgram),
    context: () => provider.browserContext() as ReachContext | null,
    conversationOf: (page) => provider.threadTabs.keyOf(page as unknown as TabPage),
    allTabs: () => provider.threadTabs.allPages() as unknown as ReachPage[],
    tabsOf: (thread) => (provider.threadTabs.peek(thread)?.getPages() ?? []) as unknown as ReachPage[],
  });
  provider.onRelaunch = () => reach.relaunched();
  const session: BrowserSession = {
    slug: key,
    profile,
    provider,
    tools: {},
    lastUsedAt: Date.now(),
    inFlight: 0,
    recordings,
    takeover: null,
    takeoverThread: null,
    hands: createSharedHands(),
    reach,
    parking: new BrowserParking({
      newPage: async () => {
        const context = provider.browserContext() as { newPage?: () => Promise<ParkPage> } | null;
        return provider.isBrowserRunning() && context?.newPage ? context.newPage() : null;
      },
      reserve: (page) => provider.threadTabs.reserve(page),
      front: (threadId) => {
        const tabs = provider.threadTabs.peek(threadId);
        const view = tabs?.hasPages() ? tabs : provider.threadTabs.mostRecent();
        return view?.hasPages() ? (view.getPage() as unknown as ParkPage) : null;
      },
      log: (message) => console.log(`[browser] '${key}' ${message}`),
    }),
    lastWatchedAt: 0,
  };
  const raw = provider.getTools() as unknown as Record<string, ReturnType<typeof createTool>>;
  // Rebuilt with the `clickable` option before the redaction wrap below, so
  // the scrubbing applies to it like to upstream's.
  if (raw.browser_snapshot) raw.browser_snapshot = makeSnapshotTool(provider);
  const screenshot = raw.browser_screenshot;
  if (screenshot) raw.browser_screenshot = withOffloadedScreenshot(screenshot);
  const rawType = raw.browser_type;
  if (rawType) raw.browser_type = withoutTypedValueEcho(rawType);
  // `browser_fill_secret` types into the field itself, on the element it
  // checked the site of (`fillFieldOnTab`), and goes through the admission
  // wrapper below like every other tool.
  raw.browser_fill_secret = makeFillSecretTool(key, (ref, context) => fillFieldOnTab(provider, ref, context));
  // Passwords never reach the model through a tool RESULT either: a full
  // snapshot shows a password field's real value, and a script can read it
  // (browser-redact.ts). The readers (snapshot, evaluate) and the typers
  // (type, fill_secret, whose error text can quote what was typed) get their
  // output scrubbed of password-field values and saved sign-in passwords.
  const redaction: RedactionSources = {
    page: (context) => {
      const tabs = provider.threadTabs.peek(toolCallThreadId(context));
      return tabs?.hasPages() ? (tabs.getPage() as unknown as PasswordPageLike) : null;
    },
    savedPasswords: async () => allBrowserCredentialValues(await loadRuntimeSecretStore(loadEnv())),
  };
  for (const id of ["browser_snapshot", "browser_evaluate", "browser_type", BROWSER_FILL_SECRET_TOOL_ID]) {
    const tool = raw[id];
    if (tool) raw[id] = withPasswordRedaction(tool, redaction);
  }
  raw[BROWSER_REQUEST_SIGNIN_TOOL_ID] = makeRequestSigninTool(key);
  raw[BROWSER_REQUEST_TAKEOVER_TOOL_ID] = makeRequestTakeoverTool(session);
  raw[BROWSER_RECORD_TOOL_ID] = makeRecordTool(session);
  raw[BROWSER_CLOSE_TOOL_ID] = makeCloseTool(session);
  // The download tool drives the SAME tabs as the click/type tools: ensure
  // the browser is up (admission below gates the launch), then hand it the
  // calling thread's tabs, whose pages carry the profile's cookies.
  raw.browser_download = makeBrowserDownloadTool(async (threadId) => {
    await provider.ensureReady();
    const tabs = provider.threadTabs.view(threadId);
    await tabs.ensurePage();
    return tabs as unknown as BrowserManagerLike;
  }, key);
  // The upload tool is the same bridge in reverse, on the same tabs.
  raw[BROWSER_UPLOAD_TOOL_ID] = makeBrowserUploadTool(async (threadId) => {
    await provider.ensureReady();
    const tabs = provider.threadTabs.view(threadId);
    await tabs.ensurePage();
    return tabs as unknown as UploadManagerLike;
  }, key);
  // Every tool goes through the admission wrapper, not just `browser_goto`: any
  // of them can be the call that triggers the lazy launch. Three exceptions:
  // `browser_close` only ever RELEASES a browser, so making it wait on a launch
  // slot (or evict a peer to get one) would be backwards; `browser_request_signin`
  // never touches Chromium at all (it just puts a card in the chat), so it must
  // not launch one as a side effect — likewise `browser_request_takeover` (the
  // launch, if any, happens when the user's socket arrives) — and
  // `browser_record` refuses to run without an already-open page (recording
  // an about:blank launch is useless), so it never launches either.
  // The takeover guard is SEPARATE from admission and wraps everything. Those
  // exemptions are about not acquiring a launch slot; they were never meant to
  // opt out of "a person is holding this browser". While the guard lived inside
  // the admission wrapper they did both, which left `browser_close` able to
  // close the browser under the user's hands and `browser_record` able to film
  // the sign-in screen they were told never reaches the model.
  for (const [id, rawTool] of Object.entries(raw)) {
    // The tools that take an address open web addresses only: the browser is
    // outside the command sandbox, so `file://…` would read this computer's
    // disk for the agent (tools/browser-url-guard.ts). Checked before
    // admission, so a refused address never launches a browser.
    const guarded = URL_TAKING_TOOL_IDS.has(id) ? withWebAddressesOnly(rawTool) : rawTool;
    // Inside admission: a step shares the page with the person only while it
    // runs, not while it waits for a browser to launch.
    const tool = withSharedHands(withMacReach(guarded, session), session);
    const admitted =
      id === "browser_close" ||
      id === BROWSER_REQUEST_SIGNIN_TOOL_ID ||
      id === BROWSER_REQUEST_TAKEOVER_TOOL_ID ||
      id === BROWSER_RECORD_TOOL_ID
        ? tool
        : withBrowserAdmission(tool, session);
    session.tools[id] = withTakeoverGuard(admitted, session);
  }
  sessions.set(key, session);
  startParkSweep();
  return session.tools;
}

/**
 * Drop a Chromium `SingletonLock` that no live process can be holding.
 *
 * Chromium guards a user-data-dir with `SingletonLock`, a symlink whose target
 * is `<hostname>-<pid>`. The profile lives on the durable volume but the process
 * does not, so every container replacement (redeploy, scale-to-zero wake, OOM
 * restart) leaves a lock naming a host that no longer exists. Chromium will not
 * break a lock from a DIFFERENT host — it can't check whether that pid is alive
 * over there — so it refuses to launch:
 *
 *   The profile appears to be in use by another Chromium process (53) on
 *   another computer (<slug>-7bb7b65dd8-zj2lq).
 *
 * which surfaced to users as the browser being permanently "locked by another
 * session" after any redeploy. (Same host + dead pid, Chromium already
 * self-heals; we handle it identically so both paths behave the same.)
 *
 * Deliberately conservative: a lock held by a LIVE pid on THIS host is left
 * alone. That is a real second Chromium — letting a second process into the same
 * profile is what corrupts it.
 *
 * Exported for the unit test.
 */
export function sweepStaleProfileLock(profileDir: string): void {
  let target: string;
  try {
    target = readlinkSync(join(profileDir, "SingletonLock"));
  } catch {
    return; // absent, or not a symlink — nothing to clear
  }
  const split = target.lastIndexOf("-");
  if (split <= 0) return; // unrecognised shape; leave it to Chromium
  const lockHost = target.slice(0, split);
  const lockPid = Number(target.slice(split + 1));
  if (lockHost === hostname() && Number.isFinite(lockPid) && lockPid > 0 && isPidAlive(lockPid)) {
    return;
  }
  for (const name of ["SingletonLock", "SingletonSocket", "SingletonCookie"]) {
    try {
      unlinkSync(join(profileDir, name));
    } catch {
      // Best-effort: a partial sweep must not stop the launch.
    }
  }
  console.log(
    `[browser] cleared stale profile lock (${target}) in ${profileDir}; this host is ${hostname()}`,
  );
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM = the process exists but belongs to another user.
    return (err as NodeJS.ErrnoException)?.code === "EPERM";
  }
}

// --- Admission ---------------------------------------------------------------
//
// A headed Chromium is the heaviest thing on the box (~0.6 GiB resident with a
// real page loaded) and, unlike a sandbox command, it stays resident between
// turns. One per agent means N browsing agents = N Chromiums, so launches are
// capped at `RUNTIME_LIMITS.browserConcurrency`.
//
// Over-cap CLOSES the least-recently-used idle browser rather than rejecting the
// call: a closed browser costs a relaunch, not a session — the profile (cookies,
// logins) is on the volume and the next call brings it straight back. Only when
// every live browser is mid-call is there nothing safe to reclaim, and the
// launch fails with a retryable message.

/** Serializes admissions so two first-launches can't both pass the cap check. */
let admissionChain: Promise<void> = Promise.resolve();

/**
 * Hard ceiling on ONE browser tool call.
 *
 * Every provider tool carries a `timeout` for the action it performs (the
 * click, the navigation), but not for the bookkeeping around it — the
 * `page.title()` in a tab listing, the `page.url()` after a click — and a page
 * whose main thread is blocked answers none of those. Seen live: a "print this
 * receipt" link opened Chromium's native print dialog, the renderer froze,
 * `browser_tabs` hung in `page.title()` for 40 minutes, and because a hung
 * tool never returns, neither Stop nor the run's abort signal could end the
 * run (see `consumeRunStream`). The ceiling turns that into a structured
 * timeout the agent can act on, and `resetWedgedBrowser` makes the next call
 * work again. Sized above the longest legitimate action: a tool's own
 * `timeout` is honored plus a grace.
 */
const BROWSER_TOOL_CALL_TIMEOUT_MS = (() => {
  const raw = Number.parseInt(process.env.MASTRA_BROWSER_TOOL_TIMEOUT_MS ?? "", 10);
  return Number.isFinite(raw) && raw >= 5_000 ? Math.min(raw, 600_000) : 60_000;
})();
const BROWSER_TOOL_CALL_GRACE_MS = 15_000;
const BROWSER_TOOL_CALL_MAX_MS = 600_000;
export const BROWSER_TOOL_TIMEOUT_CODE = "timeout";

/**
 * Per-tool floors above the default. `browser_download` legitimately outlives
 * a page action: after its 30 s wait for the download to START it streams up
 * to `MAX_DOWNLOAD_BYTES` to disk, and a slow origin can take minutes. Exported
 * for the unit test.
 */
export function browserToolFloorMs(toolId: string): number {
  if (toolId === BROWSER_DOWNLOAD_TOOL_ID) {
    return Math.max(BROWSER_TOOL_CALL_TIMEOUT_MS, 300_000);
  }
  return BROWSER_TOOL_CALL_TIMEOUT_MS;
}

/**
 * Deadline for one call: the floor, or the tool's own `timeout` plus a grace,
 * capped so a typo in `timeout` can't hold a run for an hour. Exported for
 * the unit test.
 */
export function browserToolDeadlineMs(
  input: unknown,
  floorMs: number = BROWSER_TOOL_CALL_TIMEOUT_MS,
): number {
  const args = fillToolArgs<{ timeout?: unknown }>(input);
  const requested =
    typeof args.timeout === "number" && Number.isFinite(args.timeout) && args.timeout > 0
      ? args.timeout
      : 0;
  return Math.min(
    BROWSER_TOOL_CALL_MAX_MS,
    Math.max(floorMs, requested + BROWSER_TOOL_CALL_GRACE_MS),
  );
}

export type DeadlineOutcome<T> = { timedOut: false; value: T } | { timedOut: true };

/**
 * Race `work` against a timer. On timeout the work is NOT cancelled (a wedged
 * Playwright call can't be) — it is simply no longer waited for. Exported for
 * the unit test.
 */
export async function withDeadline<T>(work: Promise<T>, ms: number): Promise<DeadlineOutcome<T>> {
  let timer: NodeJS.Timeout | undefined;
  const expiry = new Promise<DeadlineOutcome<T>>((resolve) => {
    timer = setTimeout(() => resolve({ timedOut: true }), ms);
  });
  try {
    return await Promise.race([
      work.then((value): DeadlineOutcome<T> => ({ timedOut: false, value })),
      expiry,
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * The structured result a timed-out browser tool call returns to the model —
 * the same `{ success, code, message, recoveryHint, canRetry }` shape the
 * provider uses for its own action timeouts. Exported for the unit test.
 */
export function browserToolTimeoutResult(toolId: string, deadlineMs: number): Record<string, unknown> {
  const seconds = Math.round(deadlineMs / 1000);
  return {
    success: false,
    code: BROWSER_TOOL_TIMEOUT_CODE,
    message: `${toolId} did not finish within ${seconds}s: the page stopped responding (a native dialog such as print or a file chooser blocks it). The browser has been reset; your logins are kept.`,
    recoveryHint:
      "Call browser_goto to reopen the page and continue. Avoid links that open a print dialog; use browser_download or browser_screenshot to keep a copy of a page.",
    canRetry: true,
  };
}

/**
 * Refuse every browser tool while a person is driving this browser.
 *
 * Outermost and applied to ALL of them, including the four that skip admission.
 * Requesting a takeover ends the agent's turn, so a call landing here is a
 * stray one from somewhere else running the same agent — a scheduled task,
 * another thread, a dispatched teammate. Refuse softly rather than queue: a
 * queued click would fire the instant the person hands back, under whatever
 * page they left open.
 */
/** Browser tools whose input names an address to open or fetch (`url`). */
const URL_TAKING_TOOL_IDS: ReadonlySet<string> = new Set(["browser_goto", "browser_tabs", "browser_download"]);

/**
 * Refuse a call whose `url` is not a web address, before the tool runs.
 * See tools/browser-url-guard.ts for why.
 */
export function withWebAddressesOnly<T extends ReturnType<typeof createTool>>(tool: T): T {
  const execute = tool.execute?.bind(tool);
  if (!execute) return tool;
  const wrapped = async (...args: unknown[]) => {
    const input = fillToolArgs<{ url?: unknown }>(args[0]);
    if (!isWebAddress(input.url)) {
      return { success: false, error: WEB_ADDRESSES_ONLY_NOTE, note: WEB_ADDRESSES_ONLY_NOTE };
    }
    return (execute as (...a: unknown[]) => Promise<unknown>)(...args);
  };
  return Object.assign(Object.create(Object.getPrototypeOf(tool) as object) as T, tool, {
    execute: wrapped as T["execute"],
  });
}

export function withTakeoverGuard<T extends ReturnType<typeof createTool>>(
  tool: T,
  session: BrowserSession,
): T {
  const execute = tool.execute?.bind(tool);
  if (!execute) return tool;
  const wrapped = async (...args: unknown[]) => {
    if (session.takeover) {
      return {
        success: false,
        note:
          "The user is controlling this browser right now, in the view the browser_request_takeover card opens. Wait for their hand-back message before using browser tools. Do not retry in a loop.",
      };
    }
    return (execute as (...a: unknown[]) => Promise<unknown>)(...args);
  };
  return Object.assign(Object.create(Object.getPrototypeOf(tool) as object) as T, tool, {
    execute: wrapped as T["execute"],
  });
}

/**
 * Let one of the agent's browser tools share the page with a person who is
 * using the same browser (browser-shared-hands.ts): a tool that moves the
 * pointer or types runs as one piece, and whichever tool runs next after the
 * person clicked or typed says so in its result (`userActivity`), so the
 * agent reads the page again before it acts on what it read before.
 */
export function withSharedHands<T extends ReturnType<typeof createTool>>(
  tool: T,
  session: Pick<BrowserSession, "hands">,
): T {
  const execute = tool.execute?.bind(tool);
  if (!execute) return tool;
  const wrapped = async (...args: unknown[]) => {
    const run = () => (execute as (...a: unknown[]) => Promise<unknown>)(...args);
    const result = usesPointerOrKeys(tool.id) ? await session.hands.agentActs(run) : await run();
    if (!reportsPersonTouch(tool.id)) return result;
    const touch = session.hands.takeTouch(threadKey(toolCallThreadId(args[1])));
    return withPersonTouchNote(result, touch, tool.id);
  };
  return Object.assign(Object.create(Object.getPrototypeOf(tool) as object) as T, tool, {
    execute: wrapped as T["execute"],
  });
}

/**
 * Tell the agent's browser whose turn a step is for (browser-mac-reach.ts):
 * a turn that does not act for the person at this Mac (a chat app's message,
 * a visitor, another product's conversation) closes its conversation to the
 * servers on the Mac before the step touches a page.
 */
export function withMacReach<T extends ReturnType<typeof createTool>>(
  tool: T,
  session: Pick<BrowserSession, "reach">,
): T {
  const execute = tool.execute?.bind(tool);
  if (!execute) return tool;
  const wrapped = async (...args: unknown[]) => {
    const context = args[1];
    const rc =
      context && typeof context === "object" && "requestContext" in context
        ? (context.requestContext as { get?: (key: string) => unknown } | undefined)
        : undefined;
    const leave = await session.reach.enter(threadKey(toolCallThreadId(context)), turnActsForThePerson(rc));
    try {
      return await (execute as (...a: unknown[]) => Promise<unknown>)(...args);
    } finally {
      void leave();
    }
  };
  return Object.assign(Object.create(Object.getPrototypeOf(tool) as object) as T, tool, {
    execute: wrapped as T["execute"],
  });
}

function withBrowserAdmission<T extends ReturnType<typeof createTool>>(
  tool: T,
  session: BrowserSession,
): T {
  const execute = tool.execute?.bind(tool);
  if (!execute) return tool;
  const wrapped = async (...args: unknown[]) => {
    await admitBrowser(session);
    session.lastUsedAt = Date.now();
    session.inFlight += 1;
    // The calling conversation's tabs are in use: another conversation opening
    // a tab must not close them as idle mid-call (browser-thread-tabs.ts).
    const releaseTabs = session.provider.threadTabs.hold(toolCallThreadId(args[1]));
    const deadlineMs = browserToolDeadlineMs(args[0], browserToolFloorMs(tool.id));
    try {
      // A browser left unused went behind a blank tab: the calling
      // conversation's tab comes back in front before the step acts on it.
      await session.parking.unpark(toolCallThreadId(args[1]), tool.id);
      const outcome = await withDeadline(
        (execute as (...a: unknown[]) => Promise<unknown>)(...args),
        deadlineMs,
      );
      if (!outcome.timedOut) return outcome.value;
      console.warn(
        `[browser] ${tool.id} on '${session.slug}' did not return within ${deadlineMs}ms; resetting that browser`,
      );
      void resetWedgedBrowser(session, `${tool.id} timed out`);
      return browserToolTimeoutResult(tool.id, deadlineMs);
    } finally {
      releaseTabs();
      session.inFlight -= 1;
      session.lastUsedAt = Date.now();
    }
  };
  return Object.assign(Object.create(Object.getPrototypeOf(tool) as object) as T, tool, {
    execute: wrapped as T["execute"],
  });
}

/**
 * Bring a wedged browser down so the next tool call relaunches a fresh one on
 * the same profile. Graceful close first (Playwright asks Chromium to quit);
 * if the process is still alive after a short grace — a renderer stuck in a
 * native dialog can keep it that way — SIGKILL it by the pid Chromium records
 * in the profile's `SingletonLock`. Logins survive: they live in the profile
 * on the volume, not in the process.
 */
async function resetWedgedBrowser(session: BrowserSession, reason: string): Promise<void> {
  const pid = profileLockPid(session.profile);
  disposeRecordings(session);
  const closed = await withDeadline(session.provider.close().catch(() => undefined), 10_000);
  if (closed.timedOut) {
    console.warn(`[browser] graceful close of '${session.slug}' timed out (${reason})`);
  }
  if (pid != null && isPidAlive(pid)) {
    try {
      process.kill(pid, "SIGKILL");
      console.warn(`[browser] killed Chromium pid ${pid} of '${session.slug}' (${reason})`);
    } catch {
      // Already gone, or not ours to kill — either way the next launch decides.
    }
  }
}

/**
 * The pid Chromium recorded in the profile's `SingletonLock` (`<host>-<pid>`),
 * when the lock names THIS host — null otherwise (no lock, a lock left by a
 * previous container, an unparseable target). Exported for the unit test.
 */
export function profileLockPid(profileDir: string): number | null {
  let target: string;
  try {
    target = readlinkSync(join(profileDir, "SingletonLock"));
  } catch {
    return null;
  }
  const split = target.lastIndexOf("-");
  if (split <= 0 || target.slice(0, split) !== hostname()) return null;
  const pid = Number(target.slice(split + 1));
  return Number.isFinite(pid) && pid > 0 ? pid : null;
}

/** The admission decision, pure so it can be unit-tested without a Chromium. */
export type AdmissionPlan<S> = {
  /** Browsers to close, coldest first, to get back under the cap. */
  evict: S[];
  /** How many slots we still couldn't free — non-zero means refuse the launch. */
  short: number;
};

/**
 * Decide what to close so one more browser may launch.
 *
 * `live` is every OTHER session whose browser is currently running. Only idle
 * ones (no tool call in flight) are eligible — evicting a browser mid-action
 * would kill the page a working agent is standing on. Exported for the test.
 */
export function planAdmission<S extends { lastUsedAt: number; inFlight: number }>(
  live: readonly S[],
  cap: number,
): AdmissionPlan<S> {
  if (live.length < cap) return { evict: [], short: 0 };
  const needed = live.length - cap + 1;
  const idle = [...live]
    .filter((s) => s.inFlight === 0)
    .sort((a, b) => a.lastUsedAt - b.lastUsedAt);
  const evict = idle.slice(0, needed);
  return { evict, short: needed - evict.length };
}

async function admitBrowser(session: BrowserSession): Promise<void> {
  // Already launched: this call adds no browser, so the cap doesn't apply.
  if (isRunning(session)) return;
  const run = admissionChain.then(async () => {
    if (isRunning(session)) return;
    const cap = RUNTIME_LIMITS.browserConcurrency;
    // An in-progress `browser_record` capture counts as busy: the agent is
    // between tool calls, but evicting its browser would truncate the clip.
    const live = [...sessions.values()]
      .filter((s) => s !== session && isRunning(s))
      .map((s) => ({
        session: s,
        lastUsedAt: s.lastUsedAt,
        inFlight: s.inFlight + ([...s.recordings.values()].some((r) => r.isActive()) ? 1 : 0),
      }));
    const { evict, short } = planAdmission(live, cap);
    for (const victim of evict) {
      await victim.session.provider.close().catch(() => undefined);
      console.log(`[browser] closed idle session '${victim.session.slug}' to stay under cap ${cap}`);
    }
    if (short > 0) {
      throw new Error(
        `This agent computer already has ${live.length} agent browsers open (limit ${cap}) and all of them are mid-action, so a new one can't start right now. Retry in a moment, or ask one of the other browsing agents to finish or call browser_close.`,
      );
    }
  });
  // Keep the chain alive but un-rejected, so one failed admission doesn't poison
  // every later one.
  admissionChain = run.then(
    () => undefined,
    () => undefined,
  );
  await run;
}

function isRunning(session: BrowserSession): boolean {
  try {
    return session.provider.isBrowserRunning();
  } catch {
    return false;
  }
}

// --- Parking (browser-park.ts) -------------------------------------------------

function parkCandidate(session: BrowserSession) {
  return {
    running: isRunning(session),
    inFlight: session.inFlight,
    recording: isRecording(session),
    takeover: session.takeover !== null,
    lastUsedAt: session.lastUsedAt,
    lastWatchedAt: session.lastWatchedAt,
    hasTabs: session.provider.threadTabs.allPages().length > 0,
    parked: session.parking.isParked(),
  };
}

/**
 * Put a blank tab in front of every browser nobody has used for
 * `BROWSER_PARK_LIMITS.afterMs` and nobody is watching. The sweep runs it
 * every `sweepMs`.
 */
async function parkIdleBrowsers(now: number = Date.now()): Promise<void> {
  await Promise.all(
    [...sessions.values()].map(async (session) => {
      if (!shouldParkBrowser(parkCandidate(session), now)) return;
      const done = await session.parking.park(() => shouldParkBrowser(parkCandidate(session), Date.now()));
      if (!done) return;
      const idleMin = Math.round((Date.now() - session.lastUsedAt) / 60_000);
      console.log(
        `[browser] '${session.slug}' unused for ${idleMin} min and nobody watching: a blank tab is in front, so its pages stop drawing until it is used again`,
      );
    }),
  );
}

let parkSweep: NodeJS.Timeout | null = null;

function startParkSweep(): void {
  if (parkSweep || BROWSER_PARK_LIMITS.afterMs <= 0) return;
  parkSweep = setInterval(() => {
    void parkIdleBrowsers().catch((err) => {
      console.warn(`[browser] parking sweep failed: ${err instanceof Error ? err.message : String(err)}`);
    });
  }, BROWSER_PARK_LIMITS.sweepMs);
  parkSweep.unref?.();
}

/**
 * Close every live browser. Called from the server's SIGTERM/SIGINT handler: a
 * Chromium that outlives this process holds its profile's SingletonLock under a
 * live pid on this host, which `sweepStaleProfileLock` will not break.
 */
export async function closeAllBrowserSessions(): Promise<void> {
  await Promise.all(
    [...sessions.values()].map((s) => {
      disposeRecordings(s);
      return s.provider.close().catch(() => undefined);
    }),
  );
}

function disposeRecordings(session: BrowserSession): void {
  for (const recording of session.recordings.values()) recording.dispose();
  session.recordings.clear();
}

export const BROWSER_CLOSE_TOOL_ID = "browser_close";

/**
 * `browser_close` for one conversation. Upstream's closes the whole shared
 * browser, which would pull every other conversation's tabs out from under it;
 * this closes the caller's tabs, and the browser itself only when no other
 * conversation has a tab open — the single-conversation case, which still
 * frees the Chromium as before.
 *
 * Not admission-wrapped (it only ever releases a browser), but takeover-guarded
 * like every other browser tool.
 */
function makeCloseTool(session: BrowserSession): ReturnType<typeof createTool> {
  return createTool({
    id: BROWSER_CLOSE_TOOL_ID,
    description:
      "Close your browser tabs for this conversation. Only use when done with all browsing. Your logins are kept, and a new tab opens on your next browser call.",
    inputSchema: z.object({}),
    execute: async (_input: unknown, context: unknown) => {
      const threadId = toolCallThreadId(context);
      const key = threadKey(threadId);
      session.recordings.get(key)?.dispose();
      session.recordings.delete(key);
      if (!isRunning(session)) {
        return { success: true, hint: "The browser is already closed." };
      }
      const tabs = session.provider.threadTabs;
      if (tabs.othersWithTabs(threadId) === 0) {
        session.provider.markBrowserCloseReason("agent");
        disposeRecordings(session);
        await session.provider.close();
        return { success: true, hint: "Browser closed. It will be re-launched automatically on next use." };
      }
      await tabs.view(threadId).closeAll();
      return {
        success: true,
        hint: "Closed this conversation's tabs. Other conversations are still using the browser; a new tab opens on your next browser call.",
      };
    },
  }) as ReturnType<typeof createTool>;
}

// --- Screenshot offload -----------------------------------------------------
// The provider's `browser_screenshot` returns the PNG inline as base64 and its
// `toModelOutput` hands that to the model as a vision media part. Both are
// expensive: the blob is persisted into the thread's message history (memory-DB
// bloat) and interactive chats replay the last 30 messages, so every recent
// screenshot re-enters the model context on every turn. Screenshots exist so
// the USER can follow along (the agent reads pages via `browser_snapshot`), so
// we offload the bytes: upload the PNG to R2 through the control plane and
// return only a small `{ imagePath, url, title }` — the chat UI fetches the
// image from `imagePath` (a stable control-plane route). If the control plane
// is unreachable or the upload fails, fall back to the inline-base64 result so
// the capture is never lost.

type ProviderScreenshotResult = {
  base64?: unknown;
  url?: unknown;
  title?: unknown;
  message?: unknown;
};

/**
 * Upload one PNG to R2: mint a presigned PUT (+ the stable serving path) from
 * the control plane, then PUT the bytes straight to the bucket. Returns the
 * serving path, or null on any failure (caller falls back to inline base64).
 */
async function uploadScreenshot(base64: string): Promise<string | null> {
  const env = loadEnv();
  if (!env.agentOsApiUrl) return null;
  try {
    const mint = await callAgentOsApi(
      `${env.agentOsApiUrl}/api/runtime/browser-screenshots`,
      env.gatewaySecret,
      { tenantId: env.tenantId },
      { timeoutMs: 10_000 },
    );
    if (!mint.ok) {
      console.warn(`[browser_screenshot] presign mint failed (HTTP ${mint.status}); keeping inline base64`);
      return null;
    }
    const body = (await mint.json().catch(() => null)) as
      | { uploadUrl?: unknown; imagePath?: unknown }
      | null;
    if (typeof body?.uploadUrl !== "string" || typeof body?.imagePath !== "string") return null;
    const put = await fetch(body.uploadUrl, {
      method: "PUT",
      headers: { "Content-Type": "image/png" },
      body: Buffer.from(base64, "base64"),
      signal: AbortSignal.timeout(30_000),
    });
    if (!put.ok) {
      console.warn(`[browser_screenshot] R2 upload failed (HTTP ${put.status}); keeping inline base64`);
      return null;
    }
    return body.imagePath;
  } catch (err) {
    console.warn("[browser_screenshot] upload errored; keeping inline base64", err);
    return null;
  }
}

/**
 * Upload one `browser_record` webm to R2, same shape as `uploadScreenshot`:
 * mint a presigned PUT (+ stable serving path) from the control plane, PUT the
 * bytes, return the serving path. Null on any failure — unlike screenshots
 * there is NO inline fallback (a multi-megabyte base64 blob in the thread is
 * exactly what the offload exists to avoid), so the caller reports the miss.
 */
async function uploadRecording(filePath: string): Promise<string | null> {
  return uploadVideoForChat(filePath, "browser_record");
}

export const BROWSER_RECORD_TOOL_ID = "browser_record";

/**
 * Record a short clip of the agent's browser session — the moving-picture
 * sibling of `browser_screenshot`.
 *
 * Two-call protocol on ONE tool id: `{action:"start"}` begins a CDP screencast
 * capture of the current page, the agent performs its ordinary actions, and
 * `{action:"stop"}` encodes + uploads the webm. Everything in between is
 * observation only: injected listeners report where clicks/typing land, and
 * the encoder turns those into the zoom-follows-the-action effect (see
 * browser-record.ts). The clip goes to R2 via `uploadRecording`; the tool
 * result carries only the small serving path, which the chat UI renders as a
 * video player.
 *
 * Deliberately NOT admission-wrapped: it refuses to run without an
 * already-launched browser (recording a blank launch is useless), so it can
 * never be the call that needs a slot.
 */
function makeRecordTool(session: BrowserSession): ReturnType<typeof createTool> {
  return createTool({
    id: BROWSER_RECORD_TOOL_ID,
    description:
      'Record a short video clip of your browser session. Call with {"action":"start"} BEFORE a multi-step interaction (the browser must already be on a page), perform the steps with the ordinary browser_* tools, then call {"action":"stop"} to finish. The clip zooms in on where you click and type automatically, marks each click with a visible ripple, and is displayed to the user in chat — don\'t paste the path or a link into your reply. Recording follows the tab it started on and auto-stops after max_seconds. The result names a workspace copy of the clip you can narrate and caption with `text_to_speech` + `video_merge_audio` + `video_subtitle` when those tools are attached.',
    inputSchema: z.object({
      action: z.enum(["start", "stop"]).describe("start a new recording, or stop the active one."),
      max_seconds: z
        .number()
        .optional()
        .describe("start only: auto-stop cap in seconds (5–120, default 60)."),
      zoom: z
        .boolean()
        .optional()
        .describe("start only: pass false to disable the automatic zoom-to-action effect."),
    }),
    execute: async (input: unknown, context: unknown) => {
      const ctx = fillToolArgs<{ action?: string; max_seconds?: number; zoom?: boolean }>(input);
      // One recording per conversation, of that conversation's tab: another
      // thread's stop must never collect (and post) this thread's clip.
      const threadId = toolCallThreadId(context);
      const key = threadKey(threadId);
      if (ctx.action === "start") {
        if (session.recordings.get(key)?.isActive()) {
          return {
            success: false,
            note: 'A recording is already running — call {"action":"stop"} to finish it first.',
          };
        }
        if (!resolveFfmpeg()) {
          return { success: false, note: "Video recording is unavailable on this runtime (no ffmpeg). Use browser_screenshot instead." };
        }
        const tabs = session.provider.threadTabs.peek(threadId);
        if (!isRunning(session) || !tabs?.hasPages()) {
          return {
            success: false,
            note: "No browser page is open yet — browser_goto a page first, then start recording.",
          };
        }
        // A stale handle (auto-stopped capture the agent never collected) is
        // replaced: starting fresh is the clearer intent than resuming it.
        session.recordings.get(key)?.dispose();
        session.recordings.delete(key);
        const maxMs = Math.min(
          Math.max((ctx.max_seconds ?? RECORD_LIMITS.defaultDurationMs / 1000) * 1000, 5_000),
          RECORD_LIMITS.maxDurationMs,
        );
        try {
          // Behind a blank tab the page draws nothing, and the clip would be empty.
          await session.parking.unpark(threadId, BROWSER_RECORD_TOOL_ID);
          const page = tabs.getPage() as unknown as RecorderPageLike;
          session.recordings.set(
            key,
            await startClipRecording(page, BROWSER_VIEWPORT, {
              maxMs,
              zoomEnabled: ctx.zoom !== false,
            }),
          );
        } catch (err) {
          return {
            success: false,
            note: `Could not start recording: ${err instanceof Error ? err.message : String(err)}`,
          };
        }
        session.lastUsedAt = Date.now();
        return {
          success: true,
          note: `Recording started (auto-stops after ${Math.round(maxMs / 1000)}s). Perform the steps, then call {"action":"stop"} to finish and show the clip to the user.`,
        };
      }

      const recording = session.recordings.get(key);
      if (!recording) {
        return {
          success: false,
          note: 'No recording in progress — call {"action":"start"} first.',
        };
      }
      session.recordings.delete(key);
      session.lastUsedAt = Date.now();
      try {
        const clip = await recording.stop();
        if (!clip) {
          return { success: false, note: "Nothing was captured — the page never painted a frame." };
        }
        // Keep a copy in the agent's own workspace so the post-production
        // tools (video_merge_audio, video_subtitle) can work on the clip —
        // the chat upload below leaves nothing behind on this disk.
        let workspacePath: string | null = null;
        if (session.slug) {
          try {
            const stamp = new Date().toISOString().replace(/\.\d+Z$/, "").replace(/[-:]/g, "").replace("T", "-");
            const rel = `recordings/clip-${stamp}.webm`;
            const abs = join(loadEnv().root, "agents", session.slug, rel);
            mkdirSync(dirname(abs), { recursive: true });
            copyFileSync(clip.file, abs);
            workspacePath = rel;
          } catch {
            // Best-effort: the clip still uploads and displays without it.
          }
        }
        const videoPath = await uploadRecording(clip.file);
        if (!videoPath) {
          return {
            success: false,
            note: workspacePath
              ? `The clip could not be uploaded for chat display, but a copy is saved at '${workspacePath}' in your workspace.`
              : "The clip was recorded but could not be uploaded, so it was discarded. Fall back to browser_screenshot.",
          };
        }
        const url = await session.provider.getCurrentUrl(threadId).catch(() => null);
        return {
          success: true,
          videoPath,
          workspacePath: workspacePath ?? undefined,
          url: url ?? undefined,
          durationSeconds: Math.round(clip.durationMs / 100) / 10,
          actions: clip.actionCount,
          clickMarkers: clip.rippleCount,
          zoom: clip.zoomApplied,
          note: workspacePath
            ? `The clip is displayed to the user in chat automatically — no need to paste the path or a link. A copy is saved at '${workspacePath}' for post-production (video_merge_audio / video_subtitle).`
            : "The clip is displayed to the user in chat automatically — no need to paste the path or a link.",
        };
      } catch (err) {
        return {
          success: false,
          note: `Encoding the clip failed: ${err instanceof Error ? err.message : String(err)}. Fall back to browser_screenshot.`,
        };
      } finally {
        recording.dispose();
      }
    },
  }) as ReturnType<typeof createTool>;
}

export const BROWSER_FILL_SECRET_TOOL_ID = "browser_fill_secret";

/**
 * Type a SAVED credential into a field without the value passing through the
 * model.
 *
 * The problem this exists for: the only way an agent could sign in was for
 * someone to give it the password in chat. That single act writes the password
 * into the thread, into the agent-run span, and into the prompt sent to the
 * model provider — none of which we can unwind, and the trace archive keeps it
 * for the full retention window. Redaction cannot fix it, because by the time
 * a value reaches the model it has already left the building.
 *
 * So the value takes a different path entirely. The user saves it once (the
 * Connections card writes `BROWSER_CRED__<SLUG>__<LABEL>` into the encrypted
 * runtime secret store); the agent names the label; the runtime reads the value
 * here, hands it to the same type tool, and returns nothing but success. The
 * span records the LABEL — and `credential` is on `SensitiveDataFilter`'s
 * exact-match list anyway, so a value mistakenly passed there is redacted
 * rather than stored.
 *
 * Calling it with no `credential` lists what this agent has saved, which is how
 * the agent discovers its own options without a second tool.
 */
/**
 * The parsed args of a fill tool call. Mastra core passes them AS the first
 * `execute` parameter (`execute(input, context)`) — the shape every
 * @mastra/agent-browser tool and `makeRequestSigninTool` read. The legacy
 * `{ context: args }` wrapper is tolerated as a fallback for direct callers,
 * but it must not be the primary read: treating it as the shape is what made
 * every real `browser_fill_secret` call look argument-less, so the tool
 * listed labels forever and never filled the field.
 *
 * Exported for the unit tests.
 */
export function fillToolArgs<T extends object>(input: unknown): T {
  if (!input || typeof input !== "object") return {} as T;
  const record = input as Record<string, unknown>;
  // `context` is not a field of any fill tool's input schema, so an object
  // there can only be the legacy wrapper.
  const legacy = record.context;
  if (legacy && typeof legacy === "object" && !Array.isArray(legacy)) {
    return legacy as T;
  }
  return record as T;
}

/**
 * The field a fill would type into, pinned to the element its `ref` named
 * when it was looked up. Typing goes into THAT element: had the page gone to
 * another address in between, the element is gone with it and nothing is
 * typed, rather than the same ref being looked up again on the new page.
 */
export type FillField = {
  /**
   * The address of the document the field is in, as the browser reports it
   * for the field's own frame (not what the page's scripts say it is).
   */
  url: string | null;
  /** The field sits in a frame inside the page rather than in the page itself. */
  inFrame: boolean;
  /** Type into exactly this element; throws when it has left the page. */
  type(text: string, clear: boolean): Promise<void>;
  /** Let go of the element. */
  release?(): Promise<void>;
};

export type FillFieldLookup =
  | { ok: true; field: FillField }
  | { ok: false; error: string; hint: string };

/** Finds the field a ref names on the calling conversation's tab. */
export type FillFields = (ref: string, context: unknown) => Promise<FillFieldLookup>;

/**
 * Did this run come from a chat with a person, where a card can be shown?
 * The same surfaces as `ask_user` (ask-user.ts) minus Slack: a run with a
 * session and a user, that is not a channel turn, a dispatched task (its own
 * thread nobody opens) or a test run. Everywhere else the fill's answer names
 * Settings → Keychain instead.
 */
function chatSurface(context: unknown): boolean {
  const rc =
    context && typeof context === "object" && "requestContext" in context
      ? (context.requestContext as { get?: (key: string) => unknown } | undefined)
      : undefined;
  const sessionId = requestContextString(rc?.get?.("session_id") ?? rc?.get?.("sessionId"));
  const userId = requestContextString(rc?.get?.("user_id"));
  if (!sessionId || !userId) return false;
  if (channelTurn(rc)) return false;
  if (requestContextString(rc?.get?.("trigger_kind")) === DISPATCH_TRIGGER_KIND) return false;
  if (rc?.get?.("eval_real_run") === true || rc?.get?.("assessment_mode") === true) return false;
  return true;
}

/** What a failed type says, without the value typed. */
function typeFailure(error: unknown, value: string, ref: string): { error: string; hint: string } {
  const raw = error instanceof Error ? error.message : String(error);
  const message = value ? raw.split(value).join("[saved password]") : raw;
  if (/not attached|detached|context was destroyed|Target (page, context or browser )?(has been )?closed|frame was detached/i.test(message)) {
    return {
      error: "page_changed",
      hint: "The page changed before the password was typed, so nothing was typed. Take a new snapshot and call browser_fill_secret again with the field's new ref.",
    };
  }
  if (/not an <input>|not an input|Cannot type|not focusable|not editable/i.test(message)) {
    return {
      error: "not_focusable",
      hint: `Element ${ref} is not a text input field. Take a new snapshot and look for elements with role "textbox".`,
    };
  }
  return { error: "type_failed", hint: `Couldn't type into ${ref}: ${message.slice(0, 300)}` };
}

/**
 * Type a SAVED credential into a field without the value passing through the
 * model.
 *
 * Exported for the unit tests — reached in production via `browserTools`,
 * with `fields` reading the calling conversation's tab (`fillFieldOnTab`).
 *
 * A sign-in is typed only into a page whose host is on its allowed sites
 * (browser-signin-sites.ts). On any other page nothing is typed: in a chat,
 * the answer carries `site_approval`, which the chat draws as a card asking
 * the agent's owner to allow the site (browser-site-allow-card.tsx); where no
 * one is watching, it says how the owner can allow it in Settings → Keychain.
 */
export function makeFillSecretTool(agentSlug: string, fields: FillFields): ReturnType<typeof createTool> {
  return createTool({
    id: BROWSER_FILL_SECRET_TOOL_ID,
    description:
      "Type one of THIS agent's saved sign-in credentials into a field, by label. The value is read from the encrypted store and typed straight into the page — you never see it, and it is never recorded. Call with no `credential` to list the labels available (with their saved usernames). If the reusable account password label you need isn't saved, call `browser_request_signin` to ask for it with a secure card; never ask the user to paste a reusable account password into the chat.",
    inputSchema: z.object({
      ref: z
        .string()
        .optional()
        .describe("Element ref from the latest snapshot (e.g. @e5). Omit to just list labels."),
      credential: z
        .string()
        .optional()
        .describe("Label of the saved credential to type. Omit to list what's available."),
      clear: z.boolean().optional().describe("Clear the field before typing (default: true)."),
    }),
    execute: async (input: unknown, context?: unknown) => {
      const ctx = fillToolArgs<{ ref?: string; credential?: string; clear?: boolean }>(input);
      const env = loadEnv();
      const store = await loadRuntimeSecretStore(env);
      const saved = listBrowserCredentialLabels(store, agentSlug);
      const labels = saved.map((row) => row.label);
      // Usernames are identifiers, not secrets: the agent types them into the
      // email/username field itself with `browser_type`.
      const described = saved
        .map((row) => (row.username ? `${row.label} (username: ${row.username})` : row.label))
        .join(", ");

      if (!ctx.credential || !ctx.ref) {
        return {
          success: false,
          available: labels,
          hint: labels.length
            ? `Saved credentials: ${described}. Call again with both \`credential\` and the field's \`ref\`.`
            : "No credentials are saved for this agent yet. Call `browser_request_signin` to ask the user for one with a secure card — don't ask them to type a password into the chat.",
        };
      }

      const value = readBrowserCredential(store, agentSlug, ctx.credential);
      if (value === null) {
        return {
          success: false,
          available: labels,
          hint: `No saved credential called "${ctx.credential}". ${
            labels.length ? `Available: ${described}.` : "Nothing is saved for this agent yet."
          } Call \`browser_request_signin\` to ask the user for it.`,
        };
      }

      // The sign-in's own name as saved, for the card and the hints.
      const segment = credentialLabelSegment(ctx.credential);
      const label = saved.find((row) => credentialLabelSegment(row.label) === segment)?.label ?? ctx.credential;

      const lookup = await fields(ctx.ref, context);
      if (!lookup.ok) return { success: false, credential: label, error: lookup.error, hint: lookup.hint };
      const field = lookup.field;
      try {
        // The page the field is on: an http(s) address whose host this
        // sign-in may be typed on (browser-signin-sites.ts). Checked on the
        // field's own document, so a field in a frame answers for the
        // frame's site, not the page around it.
        const host = pageSiteHost(field.url);
        if (!host) {
          return {
            success: false,
            credential: label,
            error: "not_a_website",
            hint: `The ${field.inFrame ? "frame the field is in" : "page"} is not a website address (${(field.url || "no address").slice(0, 80)}), so nothing was typed. Open the site's sign-in page first.`,
          };
        }
        const meta = readBrowserCredentialMeta(store, agentSlug, label);
        if (!allowedSignInSites(meta).includes(host)) {
          const savedHost = signInSiteHost(meta.site);
          const savedFor = savedHost
            ? ` It was saved for ${savedHost}; if that is the site you meant, open it and sign in there.`
            : "";
          if (chatSurface(context) && agentSlug !== UNBOUND_KEY) {
            return {
              success: false,
              credential: label,
              error: "site_not_allowed",
              site_approval: {
                request_id: randomUUID(),
                agent_slug: agentSlug,
                label,
                username: meta.username,
                saved_site: meta.site,
                host,
              },
              hint: `"${label}" is not allowed on ${host} yet, so nothing was typed.${savedFor} A card in this chat now asks the agent's owner whether to allow it on ${host}. End your turn: the next message says whether it was allowed. If it was, take a new snapshot and call browser_fill_secret again. Never ask for the password itself, and don't try another way to type it.`,
            };
          }
          return {
            success: false,
            credential: label,
            error: "site_not_allowed",
            hint: `"${label}" is not allowed on ${host} yet, so nothing was typed.${savedFor} Only the agent's owner can allow it: in Settings → Keychain, on the sign-in "${label}", add ${host} to its allowed sites. Say so in your reply. Never ask for the password itself, and don't try another way to type it.`,
          };
        }

        try {
          await field.type(value, ctx.clear ?? true);
        } catch (error) {
          return { success: false, credential: label, ...typeFailure(error, value, ctx.ref) };
        }
        return {
          success: true,
          credential: label,
          url: field.url,
          hint: "Take a new snapshot if you need to interact with more elements.",
        };
      } finally {
        await field.release?.().catch(() => undefined);
      }
    },
  }) as ReturnType<typeof createTool>;
}

type FillElementHandle = {
  ownerFrame(): Promise<{ url(): string } | null>;
  fill(value: string, options?: { timeout?: number }): Promise<void>;
  dispose(): Promise<void>;
};
type FillLocator = { elementHandle(options?: { timeout?: number }): Promise<FillElementHandle | null> };

const FILL_TIMEOUT_MS = 10_000;

/**
 * `browser_fill_secret`'s field: the element the ref names on the calling
 * conversation's tab, held as a handle so the check and the typing are on the
 * same element in the same document. Never opens a browser or a tab: with no
 * page there is nothing to sign in to.
 */
async function fillFieldOnTab(provider: AgentOsAgentBrowser, ref: string, context: unknown): Promise<FillFieldLookup> {
  const threadId = toolCallThreadId(context);
  const noPage: FillFieldLookup = {
    ok: false,
    error: "no_page",
    hint: "No page is open in this conversation's browser. Open the site's sign-in page and take a snapshot first.",
  };
  if (!provider.isBrowserRunning()) return noPage;
  provider.setCurrentThread(threadId);
  const tabs = provider.threadTabs.peek(threadId);
  if (!tabs?.hasPages()) return noPage;
  const locator = tabs.getLocatorFromRef(ref) as FillLocator | null;
  if (!locator) {
    return {
      ok: false,
      error: "stale_ref",
      hint: `Ref ${ref} not found. The page has changed. Take a new snapshot to see the current page state and get fresh refs.`,
    };
  }
  let handle: FillElementHandle | null;
  try {
    handle = await locator.elementHandle({ timeout: FILL_TIMEOUT_MS });
  } catch {
    handle = null;
  }
  if (!handle) {
    return {
      ok: false,
      error: "element_not_found",
      hint: `Element ${ref} was not found on the page. Take a new snapshot and use the field's new ref.`,
    };
  }
  const element = handle;
  const page = tabs.getPage() as unknown as { mainFrame(): unknown };
  const frame = await element.ownerFrame().catch(() => null);
  return {
    ok: true,
    field: {
      url: frame ? frame.url() : null,
      inFrame: frame !== null && frame !== page.mainFrame(),
      type: async (text, clear) => {
        if (clear) await element.fill("", { timeout: FILL_TIMEOUT_MS });
        await element.fill(text, { timeout: FILL_TIMEOUT_MS });
      },
      release: () => element.dispose(),
    },
  };
}

export const BROWSER_REQUEST_SIGNIN_TOOL_ID = "browser_request_signin";

/**
 * Put a secure sign-in input card in the chat, instead of sending the user
 * away to the agent's Connections tab.
 *
 * The tool itself moves no secret: it only announces "a sign-in named LABEL is
 * needed" — the chat UI renders the card from this call's args, the user's
 * entry goes browser → control plane → encrypted runtime store (the exact
 * write path the Connections card uses), and the agent learns of completion
 * from the user's next message. Two-turn pattern like `ask_user`
 * (docs/plans/ask-user-tool.md): no suspend/resume, so the card can sit
 * unanswered across runtime sleeps.
 *
 * Same surface gate as `ask_user`: channel runs (Lark/LINE) have no card UI,
 * so without a chat session the tool refuses softly and the agent falls back
 * to pointing at the Connections tab / Settings → Keychain.
 */
function makeRequestSigninTool(agentSlug: string): ReturnType<typeof createTool> {
  return createTool({
    id: BROWSER_REQUEST_SIGNIN_TOOL_ID,
    description:
      "Ask the user to save a website sign-in for you, as a secure input card right in this chat. What they enter (email/username and password) goes straight to the encrypted store — it never appears in the conversation and you never see it. After calling this, END YOUR TURN: the user's next message confirms the sign-in is saved, then you continue with `browser_fill_secret`. Use this for reusable account passwords, not one-time codes or document-specific temporary passwords. Never ask for a reusable account password in plain chat instead.",
    inputSchema: z.object({
      label: z
        .string()
        .min(1)
        .max(80)
        .describe('Short name for the sign-in, e.g. the site ("acme"). The same label you will pass to `browser_fill_secret`.'),
      site: z
        .string()
        .max(400)
        .optional()
        .describe("URL of the sign-in page, so the user knows exactly which account is being asked for."),
      reason: z
        .string()
        .max(300)
        .optional()
        .describe("One short line shown on the card: what you need this sign-in for."),
    }),
    outputSchema: z.object({
      ok: z.boolean(),
      agent_slug: z.string().optional(),
      label: z.string().optional(),
      note: z.string(),
    }),
    execute: async (input, context) => {
      const rc =
        context && typeof context === "object" && "requestContext" in context
          ? (context.requestContext as { get?: (key: string) => unknown } | undefined)
          : undefined;
      const sessionId = requestContextString(rc?.get?.("session_id") ?? rc?.get?.("sessionId"));
      const userId = requestContextString(rc?.get?.("user_id"));

      if (!agentSlug) {
        // Unbound (standalone/dev) sessions have no Connections tab to write to.
        return {
          ok: false,
          note: "No agent identity on this run — saved sign-ins are per agent, so the card can't be shown here.",
        };
      }
      if (!sessionId || !userId) {
        // Channel / system runs: no interactive chat surface to hang a card on.
        return {
          ok: false,
          note: "No interactive chat surface here — ask the user to add the sign-in from your Connections tab (or Settings → Keychain) instead. Never ask for the password itself in this channel.",
        };
      }

      const label = input.label.trim();
      return {
        ok: true,
        agent_slug: agentSlug,
        label,
        note: `The sign-in card for "${label}" is now showing in this chat. End your turn — the user's next message will confirm once it is saved, then continue with \`browser_fill_secret\`.`,
      };
    },
  });
}

function requestContextString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

export const BROWSER_REQUEST_TAKEOVER_TOOL_ID = "browser_request_takeover";

/**
 * Put a "take control of my browser" card in the chat.
 *
 * The moving-hands sibling of `browser_request_signin`: where that card
 * collects a password the agent then types, this one hands the person the
 * browser itself for the steps no agent can do — a bot check, an SMS code, an
 * authenticator code. (Not a passkey: the person's passkeys live on their own
 * devices and can't reach this browser even at the controls, so the prompt
 * steers the agent to the site's other sign-in method instead.) The tool
 * moves nothing: it only vouches for the card the chat renders from its args; the actual takeover is the control plane minting a
 * scoped socket token (agent access re-checked there) and the user's browser
 * connecting to `/browser/takeover` (browser-takeover.ts). Two-turn like
 * `ask_user`: the agent ends its turn and the hand-back arrives as the next
 * user message, so nothing is suspended across runtime sleeps.
 *
 * Same surface gate as the sign-in card: channel runs (Lark/LINE) have no
 * card UI, so without a chat session the tool refuses softly.
 */
export function makeRequestTakeoverTool(session: BrowserSession): ReturnType<typeof createTool> {
  return createTool({
    id: BROWSER_REQUEST_TAKEOVER_TOOL_ID,
    description:
      "Ask the user to do a step in your browser by hand. In the Agent OS app it brings your browser to the front in the Browser tab beside the chat; where that tab can't be shown (a phone, a group or project discussion), the chat shows a Take control button instead. Use it when a page needs something only a person can finish — a bot check / CAPTCHA / \"verify you are human\" step, a one-time code sent to their phone, an authenticator app code or approval. Not for a passkey: the user's passkeys can't reach your browser even when they take the controls, so at a passkey prompt choose the page's other sign-in method (\"Use another method\", \"Try another way\") first; if you hand over before that choice appears, say in your reply and in `reason` to pick another method if the site asks for a passkey. Call it, then say in your reply, in one short sentence, what they need to do in your browser and to send a message when it is done, and END YOUR TURN: their next message tells you when. Do not use it for ordinary clicks or typing you can do yourself.",
    inputSchema: z.object({
      reason: z
        .string()
        .min(1)
        .max(300)
        .describe("One short line on what the user needs to finish (e.g. \"Complete the reCAPTCHA on Mercari's login page\"). Shown on the Take control button's card where there is one; say it in your reply too."),
      url: z
        .string()
        .max(2000)
        .optional()
        .describe("The page the browser is on. Defaults to the current page; pass it so the card can name the site even if the browser is closed."),
    }),
    outputSchema: z.object({
      ok: z.boolean(),
      agent_slug: z.string().optional(),
      url: z.string().optional(),
      note: z.string(),
    }),
    execute: async (input, context) => {
      const rc =
        context && typeof context === "object" && "requestContext" in context
          ? (context.requestContext as { get?: (key: string) => unknown } | undefined)
          : undefined;
      const sessionId = requestContextString(rc?.get?.("session_id") ?? rc?.get?.("sessionId"));
      const userId = requestContextString(rc?.get?.("user_id"));
      const args = fillToolArgs<{ reason?: string; url?: string }>(input);

      if (!session.slug) {
        return {
          ok: false,
          note: "No agent identity on this run — a takeover is per agent browser, so the card can't be shown here.",
        };
      }
      if (!sessionId || !userId) {
        return {
          ok: false,
          note: "No interactive chat surface here — tell the user which step is blocking you and ask them to open this conversation in the agent computer chat, where they can take control of your browser.",
        };
      }
      const threadId = toolCallThreadId(context);
      // The person is handed THIS conversation's tab, not whichever thread
      // browsed last (acquireBrowserForTakeover).
      session.takeoverThread = threadKey(threadId);
      let url = typeof args.url === "string" ? args.url.trim() : "";
      if (!url && isRunning(session)) {
        url = (await session.provider.getCurrentUrl(threadId).catch(() => null)) ?? "";
      }
      return {
        ok: true,
        agent_slug: session.slug,
        ...(url ? { url } : {}),
        note: "Your browser is in front of the person now: in the Browser tab beside the chat, or behind a Take control button where that tab can't be shown. In your reply, say in one short sentence what they need to do there and to send a message when it is done, then end your turn. Their next message tells you it is done: take a fresh browser_snapshot and continue from the page it is on.",
      };
    },
  }) as ReturnType<typeof createTool>;
}

type NavigablePage = {
  url(): string;
  goto(url: string, options?: Record<string, unknown>): Promise<unknown>;
};

/**
 * Point a blank page at `requestedUrl`. Best-effort: a navigation that fails
 * (offline, the site refusing, a slow load) still leaves a usable browser, and
 * the person can see the address the stream reports.
 */
export async function navigateBlankPageForTakeover(
  page: unknown,
  requestedUrl: string | null | undefined,
): Promise<boolean> {
  const target = takeoverStartUrl(requestedUrl);
  if (!target) return false;
  const navigable = page as NavigablePage;
  try {
    if (!isBlankTakeoverPage(navigable.url())) return false;
    await navigable.goto(target, { waitUntil: "domcontentloaded", timeout: 30_000 });
    return true;
  } catch (err) {
    console.warn(
      `[browser-takeover] could not open ${target} for the takeover:`,
      err instanceof Error ? err.message : err,
    );
    return false;
  }
}

/**
 * Hand an agent's browser to a takeover session: launch it if needed (through
 * the same admission as a tool call, so the fleet cap holds), mark the session
 * taken over — held as in-flight so eviction and the agent's own tools keep
 * off it — and expose the active page. `release` gives it back; idempotent.
 *
 * Launching here is deliberate: the agent may have been evicted or the runtime
 * restarted since it asked, and a person arriving to help should find a
 * browser, not an error. The profile is the same, so a launch is the agent's
 * browser in every way that matters (cookies, logins) — but NOT its open page,
 * which is why `requestedUrl` exists: a launched-for-the-takeover Chromium
 * opens blank, and the view has no address bar to rescue it with.
 *
 * The page handed over is the active tab of the conversation that asked
 * (`takeoverThread`) — each conversation has its own tabs. A request from
 * before a runtime restart has no recorded thread; then it's the thread that
 * browsed last, or a fresh tab.
 */
export async function acquireBrowserForTakeover(
  agentSlug: string,
  requestedUrl?: string | null,
  /**
   * The conversation whose tab to hand over, when the person names one: they
   * took the controls from that chat's Browser tab, with no card from the
   * agent to say which.
   */
  threadId?: string | null,
): Promise<TakeoverBrowserHold> {
  if (!agentSlug) throw new Error("a takeover needs an agent");
  browserTools(agentSlug);
  const session = sessions.get(agentSlug);
  if (!session) throw new Error("no browser session for this agent");
  if (session.takeover) throw new Error("this browser is already being controlled");
  await admitBrowser(session);
  const threadTabs = session.provider.threadTabs;
  const named = typeof threadId === "string" && threadId.trim() ? threadId.trim() : null;
  const thread = named ?? session.takeoverThread ?? threadTabs.mostRecent()?.key ?? null;
  session.takeover = { startedAt: Date.now() };
  session.inFlight += 1;
  session.lastUsedAt = Date.now();
  const releaseTabs = threadTabs.hold(thread);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    releaseTabs();
    session.takeover = null;
    session.inFlight = Math.max(0, session.inFlight - 1);
    session.lastUsedAt = Date.now();
  };
  try {
    await session.provider.ensureReady();
    await session.parking.unpark(thread, "a person took the controls");
    const tabs = threadTabs.view(thread);
    const page = (await tabs.ensurePage()) as unknown as TakeoverPageLike;
    // A browser that had to be launched for this takeover opens on a blank
    // page: the agent's Chromium does not outlive a redeploy or a
    // scale-to-zero, only its profile does. Handing someone a blank window and
    // no address bar is a dead end, so steer it to the page the agent asked
    // about. ONLY when blank — if the agent left it mid-flow on a real page,
    // a navigation would throw away the very form state they came to finish.
    await navigateBlankPageForTakeover(page, requestedUrl);
    return {
      page,
      viewport: { ...BROWSER_VIEWPORT },
      shaper: pageShaper(() => isRecording(session)),
      fallbackPage: () => {
        try {
          return tabs.getPage() as unknown as TakeoverPageLike;
        } catch {
          return null;
        }
      },
      release,
    };
  } catch (err) {
    release();
    throw err;
  }
}

/** Whether a clip is being filmed in this agent's browser right now. */
function isRecording(session: BrowserSession): boolean {
  for (const recording of session.recordings.values()) if (recording.isActive()) return true;
  return false;
}

/**
 * An agent's browser as a watch sees it (browser-takeover.ts): the active tab
 * of ONE conversation, looked up again each time it is asked for, so the
 * watch follows the agent from tab to tab and finds the browser gone when it
 * is closed or evicted.
 *
 * Asking never changes anything. It opens no browser and no tab (`peek`, not
 * `view`), holds nothing, and counts for nothing in eviction: an agent nobody
 * has asked to browse stays without a Chromium however long its tab is
 * looked at.
 *
 * Only the named conversation's tabs. An agent's other conversations may be
 * other people's, and their pages are not this person's to see.
 */
export function watchBrowser(
  agentSlug: string,
  threadId?: string | null,
  /**
   * `hands`: what the person clicks and types in the view reaches the tab,
   * and they may open the browser when it is closed. A person's own computer
   * only (server.ts), where the view is the Browser tab of their own app.
   */
  options: { hands?: boolean } = {},
): BrowserWatch {
  if (!agentSlug) throw new Error("a watch needs an agent");
  browserTools(agentSlug);
  const session = sessions.get(agentSlug);
  if (!session) throw new Error("no browser session for this agent");
  const thread = threadKey(threadId);
  return {
    viewport: { ...BROWSER_VIEWPORT },
    shaper: pageShaper(() => isRecording(session)),
    page: () => {
      // A view asks every 0.7 s while it is open: this browser is on
      // someone's screen, so it does not go behind a blank tab, and one put
      // up before they looked comes down.
      session.lastWatchedAt = Date.now();
      if (!session.provider.isBrowserRunning()) return null;
      const tabs = session.provider.threadTabs.peek(threadId);
      if (!tabs?.hasPages()) return null;
      if (session.parking.isParked()) void session.parking.unpark(threadId, "a person is watching");
      return tabs.getPage() as unknown as TakeoverPageLike;
    },
    ...(options.hands
      ? {
          hands: {
            touch: async (page, input) => {
              if (input.type === "size" || input.type === "open" || input.type === "end") return;
              const verdict = session.hands.person(input, thread);
              if (verdict === "drop") return;
              // In use: the least recently used browser is the one closed when another agent needs the room.
              session.lastUsedAt = Date.now();
              if (verdict === "release") {
                // Their button comes up where the pointer is now: moving it
                // would move it under the agent's step.
                if (input.type === "mouse") await page.mouse.up({ button: input.button, clickCount: input.clickCount });
                return;
              }
              await applyTakeoverInput(page, input);
            },
            open: (url) => openBrowserForPerson(session, threadId, url),
            letGo: () => session.hands.letGo(),
          },
        }
      : {}),
  };
}

/**
 * Open an agent's browser because the person asked to, from the view that
 * shows it: launch it when it is closed (through the same admission as a tool
 * call, so the cap on browsers holds), give this conversation a tab when it
 * has none, and point a blank tab at `url`. The same browser the agent finds
 * on its next step, the same profile and sign-ins. Nothing is held afterwards.
 */
async function openBrowserForPerson(
  session: BrowserSession,
  threadId: string | null | undefined,
  url: string | null,
): Promise<void> {
  await admitBrowser(session);
  session.inFlight += 1;
  session.lastUsedAt = Date.now();
  const releaseTabs = session.provider.threadTabs.hold(threadId);
  try {
    await session.provider.ensureReady();
    await session.parking.unpark(threadId, "a person opened it");
    const page = await session.provider.threadTabs.view(threadId).ensurePage();
    await navigateBlankPageForTakeover(page, url);
  } finally {
    releaseTabs();
    session.inFlight = Math.max(0, session.inFlight - 1);
    session.lastUsedAt = Date.now();
  }
}

/**
 * Drop the `value` the provider's type tool echoes back.
 *
 * It reads the field after filling (`locator.inputValue()`) and returns what it
 * finds. Playwright returns the REAL value of an `input[type=password]`, not
 * the masked dots the page shows — so a password typed with `browser_type`
 * landed in the tool's OUTPUT as well as its input, and both are recorded
 * verbatim in the observability span: Mastra's `SensitiveDataFilter` redacts by
 * exact field NAME, and neither `text` nor `value` is on its list.
 *
 * The echo has no consumer. The agent already knows what it asked to type, and
 * `browser_snapshot` is how it checks what the page actually holds. Removing it
 * halves the exposure at zero cost. (The input side is what
 * `browser_fill_secret` exists to solve — see below.)
 */
function withoutTypedValueEcho(
  original: ReturnType<typeof createTool>,
): ReturnType<typeof createTool> {
  const originalExecute = original.execute?.bind(original);
  if (!originalExecute) return original;
  return {
    ...original,
    execute: async (...args: unknown[]) => {
      const result = await (originalExecute as (...a: unknown[]) => Promise<unknown>)(...args);
      if (!result || typeof result !== "object") return result;
      const { value: _dropped, ...rest } = result as Record<string, unknown>;
      return rest;
    },
  } as ReturnType<typeof createTool>;
}

/** Exported for tests. */
export function withOffloadedScreenshot(
  original: ReturnType<typeof createTool>,
): ReturnType<typeof createTool> {
  const originalExecute = original.execute?.bind(original);
  if (!originalExecute) return original;
  const originalToModelOutput = (
    original as unknown as { toModelOutput?: (output: unknown) => unknown }
  ).toModelOutput;
  const wrapped = {
    ...original,
    execute: async (...args: unknown[]) => {
      const result = (await (originalExecute as (...a: unknown[]) => Promise<unknown>)(
        ...args,
      )) as ProviderScreenshotResult;
      if (typeof result?.base64 !== "string" || result.base64.length === 0) return result;
      // A chat app that takes files (chat-files.ts: WeChat) never shows the
      // capture by itself: keep it for `chat_send_file`, and say so.
      const requestContext = (args[1] as { requestContext?: { get?: (key: string) => unknown } } | undefined)
        ?.requestContext;
      const chatApp = chatFileAppName(channelTurn(requestContext)?.platform);
      const turnKey = chatApp ? channelTurnKey(requestContext) : null;
      if (turnKey) {
        rememberTurnScreenshot(turnKey, {
          bytes: Buffer.from(result.base64, "base64"),
          url: typeof result.url === "string" ? result.url : null,
          title: typeof result.title === "string" ? result.title : null,
        });
      }
      const imagePath = await uploadScreenshot(result.base64);
      if (!imagePath) return turnKey ? { ...result, chatApp } : result;
      return { imagePath, url: result.url, title: result.title, ...(turnKey ? { chatApp } : {}) };
    },
    toModelOutput: (output: unknown) => {
      const r = output as { imagePath?: unknown; url?: unknown; title?: unknown; chatApp?: unknown };
      const page = typeof r?.url === "string" && r.url ? r.url : "the current page";
      const title = typeof r?.title === "string" && r.title ? ` ("${r.title}")` : "";
      if (typeof r?.chatApp === "string") {
        return {
          type: "content",
          value: [
            {
              type: "text",
              text: `Screenshot captured of ${page}${title}. The person can't see it in ${r.chatApp} unless you send it: when they asked to see the page, or it really helps, call \`chat_send_file\` with \`screenshot: true\`. Don't send every screenshot.`,
            },
          ],
        };
      }
      if (typeof r?.imagePath === "string") {
        return {
          type: "content",
          value: [
            {
              type: "text",
              text: `Screenshot captured of ${page}${title} — it is displayed to the user in chat.`,
            },
          ],
        };
      }
      // Fallback results still carry base64 — keep the provider's media-part
      // behavior so the capture reaches the user even when R2 is unavailable.
      return originalToModelOutput
        ? originalToModelOutput(output)
        : { type: "content", value: [{ type: "text", text: "Screenshot captured." }] };
    },
  };
  return wrapped as unknown as ReturnType<typeof createTool>;
}
