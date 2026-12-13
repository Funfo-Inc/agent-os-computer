/**
 * The programs agents are running on a port (a dev server), as the web app
 * lists them in a chat's Browser tab. The agent computer finds them
 * (apps/mastra-runtime/src/preview-ports.ts). In the Mac app the VM tool on
 * the Mac listens on the same port there for each (local/mac/vm,
 * Preview.swift), so a program is at `localhost:<port>` on the person's own
 * Mac. In the cloud only the agent's browser reaches one, so the Browser tab
 * lists a chat's own (`programsForChat`).
 *
 * The list also holds servers running on the Mac itself from a folder the
 * person picked for a coding agent (`onMac`, local/mac/vm, MacServers.swift).
 * Only that agent's browser reaches one, at the same `localhost:<port>`
 * (apps/mastra-runtime/src/browser-loopback.ts), so a Browser tab shows only
 * its own agent's (`programsForAgent`).
 *
 * The Browser tab lists the ones running, with how long each has been
 * (`runningFor`), the memory it holds (`memoryText`) and a Stop, so a server
 * is never running unseen. One an agent's command started stops by itself
 * once nothing has used it for an hour (preview-idle-stop.ts in the agent
 * computer, MacServers.swift on the Mac); the list says when
 * (`stopsInMinutes`).
 */
export type PreviewProgram = {
  /** The port the program listens on inside the agent computer. */
  port: number;
  /** The port it answers on on this Mac: the same one unless it was taken. Null when none was free. */
  macPort: number | null;
  /** The process name (`node`, `python3`). */
  name: string;
  command: string;
  cwd: string | null;
  agentSlug: string | null;
  agentName: string | null;
  /** A server on the Mac itself, from a folder picked for `agentSlug`. */
  onMac?: boolean;
  /** When it started, in milliseconds since 1970. Null when the Mac app or the agent computer is too old to say. */
  startedAt?: number | null;
  /**
   * The chat it belongs to, for the chat list (`programChat`). Null when
   * nothing says: a server the person started in a terminal, or one an older
   * Mac app or coding run started.
   */
  threadId?: string | null;
  /**
   * The memory its processes hold, in bytes (what Stop would end). Null or
   * absent when an older agent computer or Mac app does not say.
   */
  memoryBytes?: number | null;
  /**
   * When it stops by itself if nothing uses it first, in milliseconds since
   * 1970. Null while it is in use, for one that never stops that way (the
   * person's own terminal's), and from an older agent computer or Mac app.
   */
  idleStopAt?: number | null;
};

/** One row of the list: a port can be held twice, inside the agent computer and on the Mac. */
export function programKey(program: Pick<PreviewProgram, "port" | "onMac">): string {
  return `${program.port}-${program.onMac ? "mac" : "vm"}`;
}

/** How long something has been running, in the parts a person reads: `{ minutes: 0 }` is "just started". */
export type RunningFor = { days: number; hours: number; minutes: number };

/**
 * How long a program that started at `startedAt` has been running at `now`.
 * Null when it is not known. A start in the future (two clocks that disagree
 * by a moment) is "just started", not a negative time.
 */
export function runningFor(startedAt: number | null | undefined, now: number): RunningFor | null {
  if (typeof startedAt !== "number" || !Number.isFinite(startedAt) || startedAt <= 0) return null;
  const minutes = Math.max(0, Math.floor((now - startedAt) / 60_000));
  return { days: Math.floor(minutes / 1_440), hours: Math.floor((minutes % 1_440) / 60), minutes: minutes % 60 };
}

/**
 * Memory as a person reads it: `850 MB`, `1.2 GB`. Null when not known. The
 * units are the same in every language the app speaks.
 */
export function memoryText(bytes: number | null | undefined): string | null {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return null;
  const megabytes = bytes / (1024 * 1024);
  if (megabytes < 1) return "1 MB";
  if (Math.round(megabytes) < 1000) return `${Math.round(megabytes)} MB`;
  return `${(megabytes / 1024).toFixed(1)} GB`;
}

/**
 * In how many whole minutes a server stops by itself if nothing uses it,
 * counted up: `1` is "within a minute". Null when it is in use, never stops
 * that way, or nobody said.
 */
export function stopsInMinutes(idleStopAt: number | null | undefined, now: number): number | null {
  if (typeof idleStopAt !== "number" || !Number.isFinite(idleStopAt)) return null;
  return Math.max(1, Math.ceil((idleStopAt - now) / 60_000));
}

/** A folder inside a person's own part of an agent's folder (`…/agents/<agent>/users/<person>/…`). */
const PERSON_FOLDER = /\/agents\/[^/]+\/users\/[^/]+(?:\/|$)/;

/**
 * In the cloud: the servers a chat's Browser tab lists. Only its own agent's,
 * and of those, what this person may see: one in this chat's folder, one in
 * another chat's folder that they may open (`openChats`), and one in no
 * person's folder (the agent's own, a Project's). One in some person's folder
 * but no chat's (a channel's work) is that person's, and is left out.
 */
export function programsForChat<T extends Pick<PreviewProgram, "agentSlug" | "cwd" | "threadId">>(
  programs: T[],
  input: { agentSlug: string; threadId: string; openChats: ReadonlySet<string> },
): T[] {
  const chat = input.threadId.toLowerCase();
  return programs.filter((program) => {
    if (program.agentSlug !== input.agentSlug) return false;
    const own = program.threadId?.toLowerCase() ?? null;
    if (own) return own === chat || input.openChats.has(own);
    return !program.cwd || !PERSON_FOLDER.test(program.cwd);
  });
}

/**
 * What one agent's browser reaches: every program in the agent computer (as
 * before), and the servers on the Mac from that agent's own folders.
 */
export function programsForAgent<T extends Pick<PreviewProgram, "agentSlug" | "onMac">>(
  programs: T[],
  agentSlug: string,
): T[] {
  return programs.filter((program) => !program.onMac || program.agentSlug === agentSlug);
}

const CHAT_ID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** A chat's own folder inside the agent computer: `…/agents/<agent>/users/<person>/workspace/<chat>`. */
const CHAT_FOLDER = new RegExp(`/agents/([^/]+)/users/[^/]+/workspace/(${CHAT_ID})(?:/|$)`, "i");

/**
 * The chat a program belongs to, so the chat list can show a server on the
 * chat it serves. Only shown: Open, Stop and what the agent's browser reaches
 * go by the agent and the folder, never by this.
 *
 *   - Inside the agent computer, a command runs in its chat's own folder, so
 *     the working directory names the chat (when it is that agent's).
 *   - On the Mac, the Mac app reads the chat from the mark the coding run
 *     left on what it started (`threadId`, MacServers.swift). Many chats work
 *     in the same folder there, so the folder says nothing about which one.
 */
export function programChat(program: {
  cwd?: string | null;
  agentSlug?: string | null;
  onMac?: boolean;
  threadId?: string | null;
}): string | null {
  if (program.onMac) {
    return typeof program.threadId === "string" && new RegExp(`^${CHAT_ID}$`, "i").test(program.threadId)
      ? program.threadId.toLowerCase()
      : null;
  }
  const match = program.cwd ? CHAT_FOLDER.exec(program.cwd) : null;
  return match && match[1] === program.agentSlug ? match[2]!.toLowerCase() : null;
}

/** The programs of each chat, by chat id, in port order. */
export function programsByChat<T extends Pick<PreviewProgram, "port" | "threadId">>(programs: T[]): Map<string, T[]> {
  const byChat = new Map<string, T[]>();
  for (const program of [...programs].sort((a, b) => a.port - b.port)) {
    if (!program.threadId) continue;
    const id = program.threadId.toLowerCase();
    byChat.set(id, [...(byChat.get(id) ?? []), program]);
  }
  return byChat;
}

export type PreviewAnswer = {
  /** False where nothing carries the ports: not the Mac app, or an older one. */
  supported: boolean;
  programs: PreviewProgram[];
};

/**
 * Why Stop did not stop a server on the Mac, when the Mac app says so
 * (local/mac/vm, MacServers.swift, `StopOutcome`):
 *
 *   - `supervised`: macOS's launchd runs it as a job (`launchctl submit`) and
 *     would start it again at once, so the Mac app sent it nothing. `label`
 *     is the job's.
 *   - `restarted`: it ended, and something started it again on the same port.
 *   - `running`: it was asked, then ended, and is still there.
 *
 * A Mac app from before this answers only `stopped`, as soon as it has asked.
 */
export type StopReason = "supervised" | "restarted" | "running";

export type StopResult = { stopped: boolean; reason?: StopReason; label?: string };

const STOP_REASONS: readonly string[] = ["supervised", "restarted", "running"];
/** A launchd job's label as it may be shown, and put in a command the person copies: no space, quote or shell sign. */
const JOB_LABEL = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/**
 * The Mac app's answer to Stop, read with nothing taken on trust: a reason
 * only beside `stopped: false`, one of the three it can be, and a label only
 * for a job, in a form that is safe to show in a command.
 */
export function readStopResult(said: unknown): StopResult {
  const answer = (said && typeof said === "object" ? said : {}) as { stopped?: unknown; reason?: unknown; label?: unknown };
  if (answer.stopped === true) return { stopped: true };
  const reason = typeof answer.reason === "string" && STOP_REASONS.includes(answer.reason) ? (answer.reason as StopReason) : undefined;
  const label = reason === "supervised" && typeof answer.label === "string" && JOB_LABEL.test(answer.label) ? answer.label : undefined;
  return { stopped: false, ...(reason ? { reason } : {}), ...(label ? { label } : {}) };
}

/** `localhost:5173`, or null when the program has no port on this Mac. */
export function programAddress(program: Pick<PreviewProgram, "macPort">): string | null {
  return program.macPort ? `localhost:${program.macPort}` : null;
}

/**
 * `localhost`, not `127.0.0.1`: the web app itself is at 127.0.0.1, and a
 * browser keeps one set of cookies per host whatever the port, so a previewed
 * program opened in an ordinary browser must not share the app's.
 */
export function programUrl(program: Pick<PreviewProgram, "macPort">): string | null {
  const address = programAddress(program);
  return address ? `http://${address}` : null;
}

/**
 * The address on the person's own computer for a page an agent's browser
 * shows. A server an agent runs answers at `localhost:<port>` inside the agent
 * computer and at the same address on the Mac, unless that port was taken
 * there and the Mac gave it the next free one (`macPort`). Every other
 * address is the same everywhere. Null when there is nothing to open: no
 * page, not a web address, or a port nothing on this computer carries.
 */
export function addressOnThisComputer(
  url: string,
  programs: Pick<PreviewProgram, "port" | "macPort">[],
): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const port = loopbackPort(url);
  if (port === null) return parsed.toString();
  const program = programs.find((candidate) => candidate.port === port);
  const mine = program ? programUrl(program) : null;
  return mine ? `${mine}${parsed.pathname}${parsed.search}${parsed.hash}` : null;
}

/** Tools worth naming, in the order to look for them in a command line. */
const KNOWN_TOOLS: [pattern: RegExp, label: string][] = [
  [/(^|[\s/])next(-server)?(\s|$)/, "Next.js"],
  [/(^|[\s/])vite(\s|$)/, "Vite"],
  [/(^|[\s/])astro(\s|$)/, "Astro"],
  [/(^|[\s/])nuxt(\s|$)/, "Nuxt"],
  [/(^|[\s/])remix(-serve)?(\s|$)/, "Remix"],
  [/storybook/, "Storybook"],
  [/(^|[\s/])webpack(-dev-server)?(\s|$)/, "webpack"],
  [/(^|[\s/])expo(\s|$)/, "Expo"],
  [/(^|[\s/])streamlit(\s|$)/, "Streamlit"],
  [/(^|[\s/])uvicorn(\s|$)/, "Uvicorn"],
  [/(^|[\s/])gunicorn(\s|$)/, "Gunicorn"],
  [/(^|[\s/])flask(\s|$)/, "Flask"],
  [/manage\.py\s+runserver/, "Django"],
  [/(^|[\s/])jupyter(-lab|-notebook)?(\s|$)/, "Jupyter"],
  [/-m\s+http\.server/, "Python http.server"],
  [/(^|[\s/])(http-server|serve)(\s|$)/, "Static server"],
  [/(^|[\s/])rails(\s|$)/, "Rails"],
];

/** A name for the row: the tool when its command names one, the process otherwise. */
export function programLabel(program: Pick<PreviewProgram, "name" | "command">): string {
  for (const [pattern, label] of KNOWN_TOOLS) {
    if (pattern.test(program.command) || pattern.test(program.name)) return label;
  }
  // `next-server (v1` and the like: the process name is cut at 15 characters.
  return program.name.replace(/\s*\(.*$/, "").trim() || "Program";
}

/**
 * How a chat's Browser tab groups the servers its agent's browser reaches:
 * the ones this chat's work started first, then the rest (another chat's, or
 * one started outside Agent OS in the agent's folders or their worktrees),
 * each in port order. One group with everything when either side is empty.
 */
export function serversForChat<T extends Pick<PreviewProgram, "port" | "threadId">>(
  programs: T[],
  threadId: string | null,
): { thisChat: T[]; others: T[] } {
  const chat = threadId?.toLowerCase() ?? null;
  const sorted = [...programs].sort((a, b) => a.port - b.port);
  const thisChat = chat ? sorted.filter((program) => program.threadId?.toLowerCase() === chat) : [];
  return { thisChat, others: sorted.filter((program) => !thisChat.includes(program)) };
}

/** The port of a page on this computer's loopback address, or null for a page anywhere else. */
export function loopbackPort(url: string): number | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (parsed.hostname !== "localhost" && parsed.hostname !== "127.0.0.1" && parsed.hostname !== "[::1]") return null;
  return Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80));
}

/**
 * The folder a server on the Mac runs from, by its last name
 * (`acme-app-dark-mode`): which checkout it is when several worktrees of a
 * picked folder each run one. Null inside the agent computer, where the
 * folder is the chat's own and its name says nothing.
 */
export function programFolderName(program: Pick<PreviewProgram, "cwd" | "onMac">): string | null {
  if (!program.onMac || !program.cwd) return null;
  return program.cwd.replace(/\/+$/, "").split("/").pop() || null;
}
