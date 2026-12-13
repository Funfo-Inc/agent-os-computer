import type { WorkspaceSummary } from "@/components/settings/use-active-workspace";

/**
 * The Mac app's window, as the page sees it.
 *
 * The app marks <html> with `data-mac-app` (local/mac/AppWindow.swift). A local
 * edition opened in an ordinary browser is not the Mac app: `isLocalEdition()`
 * says where the app runs, this says what it is shown in.
 */
export function inMacApp(): boolean {
  return typeof document !== "undefined" && document.documentElement.hasAttribute("data-mac-app");
}

/**
 * What to say when the microphone was refused inside the Mac app. A browser
 * keeps that answer per site, behind an icon in its address bar. The Mac app
 * has no address bar: macOS asked about Agent OS itself, and the answer is
 * changed in System Settings. An English i18n key.
 */
export const MAC_MICROPHONE_BLOCKED =
  "The microphone is blocked. Allow Agent OS in System Settings → Privacy & Security → Microphone, then try again.";

/** The name the page reaches the Mac app's window by (`windowChannel` in AgentOS.swift). */
export const MAC_WINDOW_CHANNEL = "agentOSWindow";

type MacWindow = Window & {
  webkit?: { messageHandlers?: Record<string, { postMessage: (message: unknown) => unknown } | undefined> };
};

/** Whether there is a Mac app window to talk to. */
export function macWindowChannel(): boolean {
  return typeof window !== "undefined" && Boolean((window as MacWindow).webkit?.messageHandlers?.[MAC_WINDOW_CHANNEL]);
}

/** Sends the Mac app's window a message. False where there is no Mac app. */
export function tellMacWindow(message: unknown): boolean {
  if (typeof window === "undefined") return false;
  const channel = (window as MacWindow).webkit?.messageHandlers?.[MAC_WINDOW_CHANNEL];
  if (!channel) return false;
  channel.postMessage(message);
  return true;
}

/**
 * Has the Mac app look for a newer version of itself now, beside the release
 * check the page asks of this Mac. The app's own update comes in its own
 * window, and only when there is one. False outside the Mac app; a window
 * from before this message skips it.
 */
export function checkMacAppForUpdates(): boolean {
  return tellMacWindow({ checkForUpdates: true });
}

/**
 * What macOS lets the Mac app use: the microphone, and the sound the Mac plays
 * (a meeting's other side). The window knows and can ask; it says so by
 * marking <html> with `data-mac-permissions`, and answers every request with
 * an event that carries both states ("What macOS allows" in AppWindow.swift).
 * Settings → Overview shows them (`MacPermissions`).
 */
export const MAC_PERMISSIONS_MARK = "data-mac-permissions";
export const MAC_PERMISSIONS_EVENT = "agent-os:mac-permissions";

export type MacPermission = "microphone" | "systemAudio" | "notifications";
/** `unasked`: macOS has not put its question to the person yet. */
export type MacPermissionState = "allowed" | "refused" | "unasked" | "unknown";
/**
 * `notifications` only from an app that shows the Inbox's notifications
 * (`MAC_NOTIFICATIONS_MARK`): an older one says nothing of it, and the page
 * then shows no row for it.
 */
export type MacPermissions = Record<"microphone" | "systemAudio", MacPermissionState> & {
  notifications?: MacPermissionState;
};

export function macPermissionsAvailable(): boolean {
  return typeof document !== "undefined" && document.documentElement.hasAttribute(MAC_PERMISSIONS_MARK) && macWindowChannel();
}

/**
 * "read" the states; "ask", which has macOS put its question; or "open" System
 * Settings on the list where the answer is changed. The answer comes as a
 * `MAC_PERMISSIONS_EVENT`.
 */
export function askMacPermissions(request: { do: "read" } | { do: "ask" | "open"; what: MacPermission }): boolean {
  return tellMacWindow({ permissions: request });
}

const STATES: readonly MacPermissionState[] = ["allowed", "refused", "unasked", "unknown"];

/** What the window said, or null when it is not that. */
export function readMacPermissions(detail: unknown): MacPermissions | null {
  if (!detail || typeof detail !== "object") return null;
  const said = detail as Record<string, unknown>;
  const state = (value: unknown): MacPermissionState =>
    STATES.includes(value as MacPermissionState) ? (value as MacPermissionState) : "unknown";
  if (!("microphone" in said) && !("systemAudio" in said)) return null;
  return {
    microphone: state(said.microphone),
    systemAudio: state(said.systemAudio),
    ...("notifications" in said ? { notifications: state(said.notifications) } : {}),
  };
}

/**
 * The Inbox's notifications as macOS notifications, and its unread count on
 * the Dock icon (local/mac/Notifications.swift). The app marks <html> with
 * `data-mac-notifications`. Every half minute it fires a
 * `MAC_NOTIFICATIONS_EVENT` with `{ do: "check" }`, and the page answers with
 * what is unread (`tellMacInbox`): the app keeps the clock, because the page
 * of a window closed to the menu bar has its own timers slowed. A click on a
 * banner comes back as `{ do: "open", path, id }`. `useMacNotifications`
 * does both.
 */
export const MAC_NOTIFICATIONS_MARK = "data-mac-notifications";
export const MAC_NOTIFICATIONS_EVENT = "agent-os:mac-notifications";

/** One unread notification, worded as its Inbox row. */
export type MacInboxNote = {
  id: string;
  /** When it was made, by the server's clock (ms). */
  at: number;
  title: string;
  body: string;
  /** The page that opens it, from the web app's root. */
  path: string;
};

/** What is unread in this page's Inbox, newest first. */
export type MacInboxReport = {
  /** Which Inbox: the agent computer's slug. Two windows on one count once. */
  scope: string;
  /** Its name, for a banner when the app shows more than one Inbox. */
  name: string | null;
  unread: number;
  /** The server's clock when it answered (ms): where "new" starts. */
  now: number;
  /** The Inbox's own page, which a banner for several opens. */
  inbox: string;
  /** "{count} new notifications", in the person's language. */
  several: string;
  items: MacInboxNote[];
};

export type MacNotificationsRequest = { do: "check" } | { do: "open"; path: string; id: string | null };

export function macNotificationsAvailable(): boolean {
  return typeof document !== "undefined" && document.documentElement.hasAttribute(MAC_NOTIFICATIONS_MARK) && macWindowChannel();
}

/** What the window asked, or null when it is not that. */
export function readMacNotificationsRequest(detail: unknown): MacNotificationsRequest | null {
  if (!detail || typeof detail !== "object") return null;
  const said = detail as Record<string, unknown>;
  if (said.do === "check") return { do: "check" };
  if (said.do === "open" && typeof said.path === "string" && said.path.startsWith("/") && !said.path.startsWith("//")) {
    return { do: "open", path: said.path, id: typeof said.id === "string" ? said.id : null };
  }
  return null;
}

/** Answers the window's check. False outside the Mac app. */
export function tellMacInbox(report: MacInboxReport): boolean {
  return tellMacWindow({ notifications: report });
}

/**
 * What to say when the Mac's sound is not allowed. The list has two parts, and
 * the one for an app that only listens is the second.
 */
export const MAC_SYSTEM_AUDIO_BLOCKED =
  "This Mac's sound is blocked. Turn Agent OS on in System Settings → Privacy & Security → Screen & System Audio Recording, in the list “System Audio Recording Only”, then try again.";

/**
 * The folders on this Mac a coding agent may work in (Claude Code Cody, Codex
 * Ada; docs/mac-coding-folder.md). The window keeps the list, because the only
 * way a folder gets on it is the window's own Finder dialog: the page can ask
 * for the dialog, never name a folder itself. It marks <html> with
 * `data-mac-coding-folders` and answers every request with an event that
 * carries every agent's folders ("Folders for coding agents" in AppWindow.swift).
 * A Mac app from before this has no mark, and the page then offers nothing.
 */
export const MAC_CODING_FOLDERS_MARK = "data-mac-coding-folders";
export const MAC_CODING_FOLDERS_EVENT = "agent-os:mac-coding-folders";

export type MacCodingFolders = {
  /** Each agent's folders, newest first, by the agent's slug. */
  agents: Record<string, string[]>;
  /** After the dialog: what the person just chose, and for which agent. */
  chosen?: { agent: string; folder: string };
};

export function macCodingFoldersAvailable(): boolean {
  return typeof document !== "undefined" && document.documentElement.hasAttribute(MAC_CODING_FOLDERS_MARK) && macWindowChannel();
}

/**
 * "read" the list; "choose", which opens the Finder dialog for one agent (the
 * words are the page's, so the dialog speaks the person's language); or
 * "remove" one folder. The answer comes as a `MAC_CODING_FOLDERS_EVENT`.
 */
export function askMacCodingFolders(
  request:
    | { do: "read" }
    | { do: "choose"; agent: string; message: string; prompt: string; tooWideTitle: string; tooWideText: string }
    | { do: "remove"; agent: string; path: string },
): boolean {
  return tellMacWindow({ codingFolders: request });
}

/** What the window said, or null when it is not that. */
export function readMacCodingFolders(detail: unknown): MacCodingFolders | null {
  if (!detail || typeof detail !== "object") return null;
  const said = detail as { agents?: unknown; chosen?: unknown };
  if (!said.agents || typeof said.agents !== "object" || Array.isArray(said.agents)) return null;
  const agents: Record<string, string[]> = {};
  for (const [agent, folders] of Object.entries(said.agents as Record<string, unknown>)) {
    if (!Array.isArray(folders)) continue;
    const paths = folders.filter((folder): folder is string => typeof folder === "string");
    if (paths.length > 0) agents[agent] = paths;
  }
  const chosen = said.chosen as { agent?: unknown; folder?: unknown } | undefined;
  return chosen && typeof chosen.agent === "string" && typeof chosen.folder === "string"
    ? { agents, chosen: { agent: chosen.agent, folder: chosen.folder } }
    : { agents };
}

/**
 * This Mac and Agent OS Cloud: a window of the Mac app shows one of the two at
 * a time, and switches between them itself (`go(to:)` in AppWindow.swift). It
 * marks <html> with `data-mac-places`, and with `data-mac-place` for which of
 * the two this page is; the page asks for the other with `{ place }`. The
 * window refuses while the page records a meeting or holds the microphone,
 * and says why. A Mac app from before this has neither mark, and the page then
 * offers no switch.
 *
 * The cloud's page is the newest web app while the Mac app around it may be
 * an older one: anything new asked of the window needs a mark of its own.
 */
export const MAC_PLACES_MARK = "data-mac-places";
export const MAC_PLACE_MARK = "data-mac-place";

export type MacPlace = "mac" | "cloud";

/** Which copy this page is in the Mac app's window, or null outside one that switches. */
export function macPlace(): MacPlace | null {
  if (typeof document === "undefined") return null;
  const root = document.documentElement;
  if (!root.hasAttribute(MAC_PLACES_MARK) || !macWindowChannel()) return null;
  const place = root.getAttribute(MAC_PLACE_MARK);
  return place === "mac" || place === "cloud" ? place : null;
}

/**
 * Asks the Mac app to show a copy. An app that keeps a window for each copy
 * brings that copy's window forward (or opens one) and leaves this one as it
 * is; an older one turns this window. `leave`: the person is done with this
 * copy here (Back to This Mac after linking it), so this window closes once
 * the other one is in front, or turns when there is none. An older app
 * ignores it and turns this window, as before. False where there is no such
 * window.
 */
export function showMacPlace(place: MacPlace, options: { leave?: boolean } = {}): boolean {
  return tellMacWindow(options.leave ? { place, leave: true } : { place });
}

export type MacCloudComputerList =
  | { state: "ready"; origin: string; computers: WorkspaceSummary[]; canCreateWorkspace?: boolean }
  | { state: "signed-out" | "unavailable" | "unsupported" };

/** The dedicated WebKit handler replies to this document using the cloud window's sign-in. */
export async function readMacCloudComputers(): Promise<MacCloudComputerList> {
  const channel = macPlace() === "mac"
    ? (window as MacWindow).webkit?.messageHandlers?.agentOSCloudComputers
    : undefined;
  if (!channel) return { state: "unsupported" };
  try {
    return await channel.postMessage("list") as MacCloudComputerList;
  } catch {
    return { state: "unavailable" };
  }
}

/**
 * This Mac's own agent computers, for Agent OS Cloud's menu in the Mac app's
 * window. The cloud's page cannot read them, so the window does
 * (MacComputerList.swift) and replies with the fields a row shows. "ready"
 * carries the list as it is now. While this Mac's copy is starting or
 * stopped, or its list could not be read, the computers are the ones read
 * last, so the menu still names them. A Mac app from before this has no such
 * handler: "unsupported", and the menu offers This Mac as one plain row.
 */
export type MacLocalComputerList =
  | { state: "ready"; origin: string; computers: WorkspaceSummary[] }
  | { state: "starting" | "stopped" | "unavailable"; computers: WorkspaceSummary[] }
  | { state: "unsupported" };

/** Only the cloud's page asks: this Mac's own page reads its computers itself. */
export async function readMacLocalComputers(): Promise<MacLocalComputerList> {
  const channel = macPlace() === "cloud"
    ? (window as MacWindow).webkit?.messageHandlers?.agentOSMacComputers
    : undefined;
  if (!channel) return { state: "unsupported" };
  try {
    const list = await channel.postMessage("list") as MacLocalComputerList | null;
    if (list && list.state !== "unsupported" && Array.isArray(list.computers)) return list;
  } catch {
    // The window refused, or its reader ended: no names, and This Mac still opens.
  }
  return { state: "unavailable", computers: [] };
}

/**
 * More than one window: the Mac app opens another beside this one, so this
 * Mac's copy and an agent computer in the cloud (or two in the cloud) can be
 * on screen together (AppWindow.swift). It marks <html> with
 * `data-mac-windows`; the page asks with `{ openWindow: { place, address } }`,
 * where the address is a page of that copy's web app (an agent computer in
 * the menu) or left out for the copy's first page. The window this page is in
 * stays as it is. A Mac app from before this has no mark, and the page then
 * offers no new window.
 */
export const MAC_WINDOWS_MARK = "data-mac-windows";

export function macWindowsAvailable(): boolean {
  return macPlace() !== null && document.documentElement.hasAttribute(MAC_WINDOWS_MARK);
}

/** Asks the app for another window on a copy. False where it opens none. */
export function openMacWindow(place: MacPlace, address?: string): boolean {
  if (!macWindowsAvailable()) return false;
  return tellMacWindow({ openWindow: address ? { place, address } : { place } });
}

/**
 * Agent OS Cloud in the Mac app's window opens on the app, not the landing
 * page: a person who is signed out is asked to sign in (`/app` sends them to
 * `/login`), and one who is signed in sees their agent computer. The window
 * asks for `/app` itself (`firstPage` in Places.swift), but one from before
 * that (0.370.0 among them) asks for `/`, so the landing page sends the
 * window on with this script. It runs as the page is read, before it is
 * drawn: the window marks <html> at document start. A browser has no mark and
 * stays on the landing page.
 */
export const MAC_CLOUD_FIRST_PAGE = "/app";
export const MAC_CLOUD_LEAVES_LANDING =
  `if(document.documentElement.getAttribute("${MAC_PLACE_MARK}")==="cloud")location.replace("${MAC_CLOUD_FIRST_PAGE}")`;

/**
 * Files the Mac app's window saves (a Download button, a link that downloads):
 * the window puts each one in the Downloads folder itself, so the page never
 * learns that it arrived. It marks <html> with `data-mac-downloads` and tells
 * the page how each one goes with an event: "started", "saved" or "failed",
 * with the name the file got there ("Downloads" in AppWindow.swift). The page
 * can ask for a saved one to be shown in Finder, by the id the event gave:
 * the window shows no file it did not save itself. A Mac app from before this
 * has no mark and says nothing, and the page then shows nothing either.
 */
export const MAC_DOWNLOADS_MARK = "data-mac-downloads";
export const MAC_DOWNLOAD_EVENT = "agent-os:mac-download";

export type MacDownload = { id: string; name: string; state: "started" | "saved" | "failed" };

export function macDownloadsAvailable(): boolean {
  return typeof document !== "undefined" && document.documentElement.hasAttribute(MAC_DOWNLOADS_MARK) && macWindowChannel();
}

const DOWNLOAD_STATES: readonly MacDownload["state"][] = ["started", "saved", "failed"];

/** What the window said, or null when it is not that. */
export function readMacDownload(detail: unknown): MacDownload | null {
  if (!detail || typeof detail !== "object") return null;
  const said = detail as Record<string, unknown>;
  const { id, name, state } = said;
  if (typeof id !== "string" || !id || typeof name !== "string" || !name) return null;
  if (!DOWNLOAD_STATES.includes(state as MacDownload["state"])) return null;
  return { id, name, state: state as MacDownload["state"] };
}

/** Asks the window to show a file it saved in Finder. False where there is no Mac app. */
export function showMacDownload(id: string): boolean {
  return tellMacWindow({ download: { do: "show", id } });
}
