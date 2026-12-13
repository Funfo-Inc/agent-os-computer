import { mkdir, open, readFile, rename, stat, writeFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";

import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { callAgentOsApi } from "../tool-http.js";
import { resolveContainedWorkspacePath } from "./common.js";
import {
  LINKEDIN_MAX_COMMENTARY,
  LinkedinApiError,
  createLinkedinPost,
  deleteLinkedinPost,
  editLinkedinPostText,
  fetchLinkPreview,
  fetchThumbnail,
  linkedinPostUrl,
  linkedinTextLength,
  parseLinkedinPostUrn,
  uploadLinkedinDocument,
  uploadLinkedinImage,
  uploadLinkedinVideo,
  type FetchLike,
  type LinkedinAuth,
  type LinkedinPostContent,
  type LinkedinVisibility,
} from "./linkedin-api.js";

/**
 * The LinkedIn tools: an agent publishes posts on the profile of the person
 * who connected it — text, a link card, images, a document, a video or a poll
 * — edits a post's text, and deletes posts, through LinkedIn's official API
 * (linkedin-api.ts explains why never through the website).
 *
 * What is deliberately missing, because a self-serve LinkedIn app can't do it:
 * reading the profile's posts or feed, comments, likes, reposts, messages,
 * connection requests, analytics and company Pages. Those need LinkedIn's
 * Community Management API, a reviewed product (docs/plans/
 * social-media-talents.md → LinkedIn). `linkedin_my_posts` therefore lists
 * what THIS agent published, from its own record on the volume.
 *
 * Writes execute directly. Missing authorization is requested in ordinary
 * conversation before calling a tool; no tool suspends for a card.
 */

export const LINKEDIN_ACCOUNT_TOOL_ID = "linkedin_account";
export const LINKEDIN_POST_TOOL_ID = "linkedin_post";
export const LINKEDIN_EDIT_POST_TOOL_ID = "linkedin_edit_post";
export const LINKEDIN_DELETE_POST_TOOL_ID = "linkedin_delete_post";
export const LINKEDIN_MY_POSTS_TOOL_ID = "linkedin_my_posts";

export const LINKEDIN_TOOL_IDS = [
  LINKEDIN_ACCOUNT_TOOL_ID,
  LINKEDIN_POST_TOOL_ID,
  LINKEDIN_EDIT_POST_TOOL_ID,
  LINKEDIN_DELETE_POST_TOOL_ID,
  LINKEDIN_MY_POSTS_TOOL_ID,
] as const;

/** Days before the sign-in expires when results start asking for a reconnect. */
export const LINKEDIN_RECONNECT_WARNING_DAYS = 7;

export const LINKEDIN_SYSTEM_PROMPT = [
  "Posting on LinkedIn:",
  "1. Post, edit or delete only within the person's instructions, including a task's saved instructions. If confirmation is needed, show the exact draft or change in chat, ask, and end your turn; their reply starts the next turn. Tools execute immediately with no approval card. The post goes out under the person's name: never invent facts, results, quotes, endorsements or statistics.",
  "2. Only through these tools — never post, like, comment, connect or message on linkedin.com with the browser. LinkedIn bans automating its website and restricts accounts that do.",
  "3. What LinkedIn doesn't let you do here: read the profile's posts or feed, comment, like, repost, send messages or connection requests, see analytics, or post as a company Page. Say so plainly when asked and suggest doing it by hand on LinkedIn.",
  `4. Text: plain text up to ${LINKEDIN_MAX_COMMENTARY} characters; line breaks are kept. Only the first two or three lines show before "…see more", so lead with the point. \`#word\` becomes a hashtag (a few relevant ones at the end at most). No markdown (asterisks show as asterisks) and no @mentions — write the person's or company's name.`,
  "5. One attachment kind per post: `images` (1–20), a `document` (PDF or slides, shown as a swipeable carousel), a `video` (MP4), a `link` card, or a `poll`. Files come from your workspace. For a link, prefer the `link` card over pasting the URL in the text — LinkedIn makes no preview for posts sent this way.",
  "6. If `linkedin_post` fails with a timeout or an unclear error, don't call it again straight away: the post may already be live. Ask the person to look at their profile first. `linkedin_my_posts` lists the posts you published (LinkedIn doesn't let apps read the profile itself), with links for `linkedin_edit_post` and `linkedin_delete_post`. Edits change only the text; to change an image or anything else, delete and post again.",
  `7. LinkedIn signs connected apps out after 60 days. Results say when the sign-in expires; when it's ${LINKEDIN_RECONNECT_WARNING_DAYS} days or less, tell the person and show the LinkedIn card with \`request_connection\` (lane 'linkedin') — reconnecting takes one click. If a tool says the sign-in is missing or expired, show that card and end your turn.`,
  "8. To post at a set time, set up a task with `task_manage` whose prompt carries the approved text or the brief. A task acts within its saved instructions. If permission is missing, report the question and finish. Keep a human pace: a few posts a week, never the same or nearly the same text twice.",
].join("\n");

// --- shared ------------------------------------------------------------------------

type ToolContext =
  | {
      agent?: { agentId?: unknown };
      requestContext?: { get?: (key: string) => unknown };
    }
  | undefined;

/**
 * The agent whose LinkedIn connection to use. The slug bound at resolve time
 * (`bindToolToAgentSlug`; these tools are AGENT_SCOPED) wins, so a delegated
 * run posts as the agent that owns the tools, never as its caller.
 */
export function linkedinAgentSlug(context: unknown): string | null {
  const ctx = context as ToolContext;
  const bound = ctx?.requestContext?.get?.("agent_slug");
  if (typeof bound === "string" && bound.trim()) return bound.trim();
  const slug = ctx?.agent?.agentId;
  return typeof slug === "string" && slug.trim() ? slug.trim() : null;
}

const CONNECT_HINT =
  "Call `request_connection` with lane 'linkedin' to show the LinkedIn card so the person can sign in, then end your turn.";

type TokenFetch = (agentSlug: string) => Promise<LinkedinAuth>;

/** Pull the agent's LinkedIn token from the control plane — per call, never stored. */
export const fetchLinkedinAuth: TokenFetch = async (agentSlug) => {
  const env = loadEnv();
  if (!env.agentOsApiUrl) throw new Error("The control plane isn't configured on this agent computer.");
  let res: Response;
  try {
    res = await callAgentOsApi(
      `${env.agentOsApiUrl}/api/runtime/linkedin/token`,
      env.gatewaySecret,
      { tenantId: env.tenantId, agentSlug },
      { timeoutMs: 15_000 },
    );
  } catch (err) {
    throw new Error(
      `Couldn't reach Agent OS for the LinkedIn sign-in: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (res.ok && body && typeof body.accessToken === "string" && typeof body.personUrn === "string") {
    return {
      accessToken: body.accessToken,
      personUrn: body.personUrn,
      name: typeof body.name === "string" ? body.name : null,
      expiresAt: typeof body.expiresAt === "number" ? body.expiresAt : Date.now(),
    };
  }
  const reason = body && typeof body.error === "string" ? body.error : `HTTP ${res.status}`;
  if (res.status === 404) throw new Error(`This agent isn't connected to LinkedIn yet. ${CONNECT_HINT}`);
  if (res.status === 409) throw new Error(`${reason} ${CONNECT_HINT}`);
  throw new Error(`Couldn't get the LinkedIn sign-in: ${reason}`);
};

let tokenFetch: TokenFetch = fetchLinkedinAuth;
let apiFetch: FetchLike = (url, init) => fetch(url, init);

/** Tests swap the control-plane mint and LinkedIn's HTTP for fakes. */
export function setLinkedinTestHooks(hooks: { tokenFetch?: TokenFetch; fetch?: FetchLike } | null): void {
  tokenFetch = hooks?.tokenFetch ?? fetchLinkedinAuth;
  apiFetch = hooks?.fetch ?? ((url, init) => fetch(url, init));
}

async function authFor(context: unknown, toolId: string): Promise<{ slug: string; auth: LinkedinAuth }> {
  const slug = linkedinAgentSlug(context);
  if (!slug) throw new Error(`${toolId} could not tell which agent is calling, so it can't pick the LinkedIn profile.`);
  return { slug, auth: await tokenFetch(slug) };
}

/** "Signed in until …" facts every result carries, with a nudge in the last week. */
export function linkedinExpiryNote(expiresAt: number, now = Date.now()): {
  signedInUntil: string;
  daysLeft: number;
  reconnectSoon: boolean;
} {
  const daysLeft = Math.max(0, Math.floor((expiresAt - now) / 86_400_000));
  return {
    signedInUntil: new Date(expiresAt).toISOString(),
    daysLeft,
    reconnectSoon: daysLeft <= LINKEDIN_RECONNECT_WARNING_DAYS,
  };
}

// --- the agent's own record of what it posted ----------------------------------------

export type LinkedinLedgerEntry = {
  urn: string;
  url: string;
  text: string;
  kind: "text" | "images" | "document" | "video" | "link" | "poll";
  visibility: LinkedinVisibility;
  postedAt: string;
  editedAt?: string;
  deletedAt?: string;
};

const LEDGER_LIMIT = 200;

function ledgerPath(agentSlug: string): string {
  return join(loadEnv().root, "agents", agentSlug, ".linkedin", "posts.json");
}

let ledgerPathFor: (agentSlug: string) => string = ledgerPath;

/** Tests point the ledger at a temp dir. */
export function setLinkedinLedgerPath(fn: ((agentSlug: string) => string) | null): void {
  ledgerPathFor = fn ?? ledgerPath;
}

export async function readLinkedinLedger(agentSlug: string): Promise<LinkedinLedgerEntry[]> {
  try {
    const parsed = JSON.parse(await readFile(ledgerPathFor(agentSlug), "utf8")) as unknown;
    return Array.isArray(parsed) ? (parsed as LinkedinLedgerEntry[]) : [];
  } catch {
    return [];
  }
}

async function writeLedger(agentSlug: string, entries: LinkedinLedgerEntry[]): Promise<void> {
  const path = ledgerPathFor(agentSlug);
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(entries.slice(0, LEDGER_LIMIT), null, 2));
  await rename(tmp, path);
}

/** Best effort: the post is live either way, so a failed write never fails the tool. */
async function updateLedger(
  agentSlug: string,
  change: (entries: LinkedinLedgerEntry[]) => LinkedinLedgerEntry[],
): Promise<void> {
  try {
    await writeLedger(agentSlug, change(await readLinkedinLedger(agentSlug)));
  } catch (err) {
    console.warn("[linkedin] ledger write failed", err);
  }
}

// --- linkedin_account --------------------------------------------------------------

export const linkedinAccountTool = createTool({
  id: LINKEDIN_ACCOUNT_TOOL_ID,
  description:
    "Which LinkedIn profile the agent posts on, and until when the sign-in lasts (LinkedIn signs apps out after 60 days). Also checks the sign-in still works.",
  inputSchema: z.object({}),
  outputSchema: z.object({
    name: z.string().nullable(),
    email: z.string().nullable(),
    signedInUntil: z.string(),
    daysLeft: z.number(),
    reconnectSoon: z.boolean(),
    canDo: z.array(z.string()),
    cannotDo: z.array(z.string()),
  }),
  execute: async (_input, context) => {
    const { auth } = await authFor(context, LINKEDIN_ACCOUNT_TOOL_ID);
    const res = await apiFetch("https://api.linkedin.com/v2/userinfo", {
      method: "GET",
      headers: { Authorization: `Bearer ${auth.accessToken}`, Accept: "application/json" },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 401) {
      throw new LinkedinApiError(
        `LinkedIn no longer accepts this agent's sign-in (it expired, or the person removed the app at linkedin.com). ${CONNECT_HINT}`,
        401,
        true,
      );
    }
    const me = res.ok ? ((await res.json().catch(() => ({}))) as { name?: string; email?: string }) : {};
    return {
      name: me.name ?? auth.name,
      email: me.email ?? null,
      ...linkedinExpiryNote(auth.expiresAt),
      canDo: [
        "post on this profile: text, a link card, 1–20 images, a document (PDF or slides), a video, or a poll",
        "edit the text of a post it published",
        "delete a post it published",
      ],
      cannotDo: [
        "read the profile's posts, feed or other people's posts",
        "comment, like or repost",
        "send messages or connection requests",
        "see post analytics",
        "post as a company Page",
      ],
    };
  },
});

// --- linkedin_post -----------------------------------------------------------------

const IMAGE_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
};
const DOCUMENT_TYPES: Record<string, string> = {
  ".pdf": "application/pdf",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
};
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_DOCUMENT_BYTES = 100 * 1024 * 1024;
const MAX_VIDEO_BYTES = 500 * 1024 * 1024;
const MIN_VIDEO_BYTES = 75 * 1024;

const POLL_DURATIONS = ["ONE_DAY", "THREE_DAYS", "SEVEN_DAYS", "FOURTEEN_DAYS"] as const;

export const linkedinPostInput = z.object({
  text: z
    .string()
    .describe(
      `The post exactly as the person approved it, up to ${LINKEDIN_MAX_COMMENTARY} characters. Plain text: line breaks are kept and #word becomes a hashtag; no markdown, no @mentions.`,
    ),
  visibility: z
    .enum(["PUBLIC", "CONNECTIONS"])
    .nullish()
    .describe("PUBLIC (default): anyone on or off LinkedIn. CONNECTIONS: only the person's connections."),
  images: z
    .array(z.string())
    .nullish()
    .describe("1–20 JPG, PNG or GIF images, as workspace-relative paths. One shows full width; more show as a gallery."),
  image_alt_texts: z
    .array(z.string())
    .nullish()
    .describe("Alt text per image, same order — short descriptions for people using screen readers."),
  document: z
    .object({
      path: z.string().describe("Workspace path of a PDF, PPT/PPTX or DOC/DOCX file (up to 100 MB, 300 pages)."),
      title: z.string().describe("The title shown on the document."),
    })
    .nullish()
    .describe("A document shown as a swipeable carousel — a slide deck or a PDF guide."),
  video: z
    .object({
      path: z.string().describe("Workspace path of an MP4 (3 seconds to 30 minutes, up to 500 MB)."),
      title: z.string().nullish().describe("Optional video title."),
    })
    .nullish(),
  link: z
    .object({
      url: z.string().describe("The page to link (https://…)."),
      title: z.string().nullish().describe("Card title; read from the page when left out."),
      description: z.string().nullish().describe("Card description; read from the page when left out."),
      thumbnail: z
        .string()
        .nullish()
        .describe("Workspace path of a JPG/PNG to use as the card image; the page's own image when left out."),
    })
    .nullish()
    .describe("A link card. LinkedIn makes no preview for posts sent this way, so the card is built from the page."),
  poll: z
    .object({
      question: z.string().describe("Up to 140 characters."),
      options: z.array(z.string()).describe("2–4 answers, up to 30 characters each."),
      duration: z.enum(POLL_DURATIONS).nullish().describe("How long it runs (default SEVEN_DAYS)."),
    })
    .nullish()
    .describe("A poll. Can't be edited after posting."),
  disable_reshare: z.boolean().nullish().describe("Stop others from resharing the post."),
});

export type LinkedinPostInput = z.infer<typeof linkedinPostInput>;

type AttachmentKind = Exclude<LinkedinLedgerEntry["kind"], "text">;

function attachmentKinds(input: LinkedinPostInput): AttachmentKind[] {
  const kinds: AttachmentKind[] = [];
  if (input.images?.length) kinds.push("images");
  if (input.document) kinds.push("document");
  if (input.video) kinds.push("video");
  if (input.link) kinds.push("link");
  if (input.poll) kinds.push("poll");
  return kinds;
}

/** Why LinkedIn would reject this post, or null. Checked before the approval card. */
export function linkedinPostProblem(input: LinkedinPostInput): string | null {
  const text = input.text ?? "";
  if (!text.trim()) return "`text` is empty — a LinkedIn post needs text.";
  const length = linkedinTextLength(text);
  if (length > LINKEDIN_MAX_COMMENTARY) {
    return `The post is ${length} characters; LinkedIn allows ${LINKEDIN_MAX_COMMENTARY}. Shorten it.`;
  }
  const kinds = attachmentKinds(input);
  if (kinds.length > 1) {
    return `A LinkedIn post carries one kind of attachment; this one has ${kinds.join(" + ")}. Pick one.`;
  }
  if (input.images?.length) {
    if (input.images.length > 20) return "LinkedIn takes up to 20 images in one post.";
    const bad = input.images.find((path) => !IMAGE_TYPES[extname(path).toLowerCase()]);
    if (bad) return `\`${bad}\` isn't an image LinkedIn accepts. Use JPG, PNG or GIF.`;
    if ((input.image_alt_texts?.length ?? 0) > input.images.length) {
      return "There are more alt texts than images.";
    }
  }
  if (input.document) {
    if (!DOCUMENT_TYPES[extname(input.document.path).toLowerCase()]) {
      return `\`${input.document.path}\` isn't a document LinkedIn accepts. Use PDF, PPT, PPTX, DOC or DOCX.`;
    }
    if (!input.document.title.trim()) return "A document needs a `title`.";
  }
  if (input.video && extname(input.video.path).toLowerCase() !== ".mp4") {
    return `\`${input.video.path}\` isn't an MP4. LinkedIn takes MP4 videos.`;
  }
  if (input.link) {
    let url: URL;
    try {
      url = new URL(input.link.url);
    } catch {
      return "`link.url` isn't a valid address.";
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") return "`link.url` must start with https://.";
    if (input.link.thumbnail && !IMAGE_TYPES[extname(input.link.thumbnail).toLowerCase()]) {
      return "`link.thumbnail` must be a JPG, PNG or GIF.";
    }
  }
  if (input.poll) {
    const question = input.poll.question.trim();
    if (!question) return "The poll needs a question.";
    if (question.length > 140) return `The poll question is ${question.length} characters; LinkedIn allows 140.`;
    const options = input.poll.options.map((option) => option.trim());
    if (options.length < 2 || options.length > 4) return "A LinkedIn poll has 2 to 4 answers.";
    const long = options.find((option) => option.length > 30);
    if (long) return `The poll answer "${long}" is ${long.length} characters; LinkedIn allows 30.`;
    if (options.some((option) => !option)) return "A poll answer is empty.";
    if (new Set(options.map((option) => option.toLowerCase())).size !== options.length) {
      return "Two poll answers are the same.";
    }
  }
  return null;
}

function agentRoot(agentSlug: string): string {
  return join(loadEnv().root, "agents", agentSlug);
}

async function checkedFile(
  agentSlug: string,
  path: string,
  limits: { max: number; min?: number; label: string },
): Promise<{ abs: string; size: number }> {
  const abs = resolveContainedWorkspacePath(agentRoot(agentSlug), path);
  const info = await stat(abs).catch(() => null);
  if (!info?.isFile()) throw new Error(`No file at \`${path}\`. Paths are relative to your workspace.`);
  if (info.size > limits.max) {
    throw new Error(
      `\`${path}\` is ${(info.size / 1024 / 1024).toFixed(1)} MB; LinkedIn takes ${limits.label} up to ${Math.round(limits.max / 1024 / 1024)} MB.`,
    );
  }
  if (limits.min && info.size < limits.min) {
    throw new Error(`\`${path}\` is too small for LinkedIn (under ${Math.round(limits.min / 1024)} KB).`);
  }
  return { abs, size: info.size };
}

async function readImage(agentSlug: string, path: string): Promise<{ bytes: Uint8Array; mime: string }> {
  const { abs } = await checkedFile(agentSlug, path, { max: MAX_IMAGE_BYTES, label: "images" });
  return { bytes: new Uint8Array(await readFile(abs)), mime: IMAGE_TYPES[extname(path).toLowerCase()]! };
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let mediaSettleMs = 3_000;

/** Tests skip the settle pause after uploads. */
export function setLinkedinMediaSettleMs(ms: number): void {
  mediaSettleMs = ms;
}

/** Upload whatever the post carries and return LinkedIn's `content` block. */
async function buildContent(
  agentSlug: string,
  auth: LinkedinAuth,
  input: LinkedinPostInput,
): Promise<LinkedinPostContent | undefined> {
  if (input.images?.length) {
    const ids: string[] = [];
    for (const path of input.images) {
      ids.push(await uploadLinkedinImage(auth, await readImage(agentSlug, path), apiFetch));
    }
    // A token with only w_member_social can't read an image's processing
    // status back, so give LinkedIn a moment before the post references it.
    await pause(mediaSettleMs);
    const alt = (index: number) => input.image_alt_texts?.[index]?.trim() || undefined;
    if (ids.length === 1) return { media: { id: ids[0]!, ...(alt(0) ? { altText: alt(0) } : {}) } };
    return { multiImage: { images: ids.map((id, index) => ({ id, ...(alt(index) ? { altText: alt(index) } : {}) })) } };
  }
  if (input.document) {
    const { abs } = await checkedFile(agentSlug, input.document.path, { max: MAX_DOCUMENT_BYTES, label: "documents" });
    const id = await uploadLinkedinDocument(
      auth,
      { bytes: new Uint8Array(await readFile(abs)), mime: DOCUMENT_TYPES[extname(abs).toLowerCase()]! },
      apiFetch,
    );
    await pause(mediaSettleMs);
    return { media: { id, title: input.document.title.trim() } };
  }
  if (input.video) {
    const { abs, size } = await checkedFile(agentSlug, input.video.path, {
      max: MAX_VIDEO_BYTES,
      min: MIN_VIDEO_BYTES,
      label: "videos",
    });
    const handle = await open(abs, "r");
    try {
      const id = await uploadLinkedinVideo(
        auth,
        {
          size,
          readPart: async (first, last) => {
            const buffer = Buffer.alloc(last - first + 1);
            await handle.read(buffer, 0, buffer.length, first);
            return new Uint8Array(buffer);
          },
        },
        apiFetch,
      );
      const title = input.video.title?.trim();
      return { media: { id, ...(title ? { title } : {}) } };
    } finally {
      await handle.close();
    }
  }
  if (input.link) {
    const url = input.link.url.trim();
    const needsPage = !input.link.title?.trim() || !input.link.description?.trim() || !input.link.thumbnail;
    const page = needsPage ? await fetchLinkPreview(url, apiFetch) : null;
    const title = input.link.title?.trim() || page?.title || new URL(url).hostname;
    const description = input.link.description?.trim() || page?.description || undefined;
    let thumbnail: string | undefined;
    const image = input.link.thumbnail
      ? await readImage(agentSlug, input.link.thumbnail)
      : page?.imageUrl
        ? await fetchThumbnail(page.imageUrl, apiFetch)
        : null;
    if (image) {
      thumbnail = await uploadLinkedinImage(auth, image, apiFetch);
      await pause(mediaSettleMs);
    }
    return {
      article: {
        source: url,
        title: title.slice(0, 400),
        ...(description ? { description: description.slice(0, 4000) } : {}),
        ...(thumbnail ? { thumbnail } : {}),
      },
    };
  }
  if (input.poll) {
    return {
      poll: {
        question: input.poll.question.trim(),
        options: input.poll.options.map((option) => ({ text: option.trim() })),
        settings: { duration: input.poll.duration ?? "SEVEN_DAYS" },
      },
    };
  }
  return undefined;
}

function isTimeout(err: unknown): boolean {
  return err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
}

export type LinkedinPostResult = {
  urn: string;
  url: string;
  visibility: LinkedinVisibility;
  signedInUntil: string;
  daysLeft: number;
  reconnectSoon: boolean;
};

/** Upload the attachment, publish, and record the post. Never retries the publish. */
export async function publishLinkedinPost(
  agentSlug: string,
  auth: LinkedinAuth,
  input: LinkedinPostInput,
): Promise<LinkedinPostResult> {
  const problem = linkedinPostProblem(input);
  if (problem) throw new Error(problem);
  const visibility: LinkedinVisibility = input.visibility ?? "PUBLIC";
  const content = await buildContent(agentSlug, auth, input);
  let urn: string;
  try {
    urn = await createLinkedinPost(
      auth,
      { text: input.text, visibility, ...(content ? { content } : {}), disableReshare: input.disable_reshare === true },
      apiFetch,
    );
  } catch (err) {
    if (isTimeout(err)) {
      throw new Error(
        "LinkedIn didn't answer in time, so the post MAY be live. Don't post again: ask the person to check their profile first.",
      );
    }
    throw err;
  }
  const url = linkedinPostUrl(urn);
  const kind = attachmentKinds(input)[0] ?? "text";
  await updateLedger(agentSlug, (entries) => [
    { urn, url, text: input.text, kind, visibility, postedAt: new Date().toISOString() },
    ...entries.filter((entry) => entry.urn !== urn),
  ]);
  return { urn, url, visibility, ...linkedinExpiryNote(auth.expiresAt) };
}

export const linkedinPostTool = createTool({
  id: LINKEDIN_POST_TOOL_ID,
  description:
    "Publish a post on the connected person's LinkedIn profile through LinkedIn's official API: text, optionally with 1–20 images, a document (PDF/slides carousel), an MP4 video, a link card or a poll. Use only within the person's instructions; ask in chat first if confirmation is needed. Returns the live post's link.",
  inputSchema: linkedinPostInput,
  outputSchema: z.object({
    urn: z.string(),
    url: z.string(),
    visibility: z.enum(["PUBLIC", "CONNECTIONS"]),
    signedInUntil: z.string(),
    daysLeft: z.number(),
    reconnectSoon: z.boolean(),
  }),
  // A person approves every post. A post LinkedIn would reject anyway (too
  // long, two attachment kinds, a bad poll) skips the card and fails at
  // execute without reaching LinkedIn, so nobody approves what can't go out.
  execute: async (input, context) => {
    const problem = linkedinPostProblem(input);
    if (problem) throw new Error(problem);
    const { slug, auth } = await authFor(context, LINKEDIN_POST_TOOL_ID);
    return publishLinkedinPost(slug, auth, input);
  },
});

// --- linkedin_edit_post ------------------------------------------------------------

const linkedinEditInput = z.object({
  post: z.string().describe("The post's link or URN, as `linkedin_post` / `linkedin_my_posts` returned it."),
  text: z.string().describe(`The new text, exactly as approved (up to ${LINKEDIN_MAX_COMMENTARY} characters).`),
});

export function linkedinEditProblem(input: z.infer<typeof linkedinEditInput>): string | null {
  if (!parseLinkedinPostUrn(input.post)) {
    return "`post` must be the link or URN of a post (…/feed/update/urn:li:share:… or urn:li:ugcPost:…), as `linkedin_post` or `linkedin_my_posts` returned it.";
  }
  if (!input.text.trim()) return "`text` is empty.";
  const length = linkedinTextLength(input.text);
  if (length > LINKEDIN_MAX_COMMENTARY) {
    return `The text is ${length} characters; LinkedIn allows ${LINKEDIN_MAX_COMMENTARY}.`;
  }
  return null;
}

export const linkedinEditPostTool = createTool({
  id: LINKEDIN_EDIT_POST_TOOL_ID,
  description:
    "Replace the text of a LinkedIn post the agent published. Use only within the person's instructions; ask in chat first if confirmation is needed. Only the text can change — to change an image, document or poll, delete the post and publish again.",
  inputSchema: linkedinEditInput,
  outputSchema: z.object({ urn: z.string(), url: z.string(), edited: z.boolean() }),
  execute: async (input, context) => {
    const problem = linkedinEditProblem(input);
    if (problem) throw new Error(problem);
    const urn = parseLinkedinPostUrn(input.post)!;
    const { slug, auth } = await authFor(context, LINKEDIN_EDIT_POST_TOOL_ID);
    await editLinkedinPostText(auth, urn, input.text, apiFetch);
    await updateLedger(slug, (entries) =>
      entries.map((entry) =>
        entry.urn === urn ? { ...entry, text: input.text, editedAt: new Date().toISOString() } : entry,
      ),
    );
    return { urn, url: linkedinPostUrl(urn), edited: true };
  },
});

// --- linkedin_delete_post ----------------------------------------------------------

export const linkedinDeletePostTool = createTool({
  id: LINKEDIN_DELETE_POST_TOOL_ID,
  description:
    "Delete a LinkedIn post the agent published, by its link or URN. Use only within the person's instructions; ask in chat first if confirmation is needed. Can't be undone.",
  inputSchema: z.object({
    post: z.string().describe("The post's link or URN, as `linkedin_post` / `linkedin_my_posts` returned it."),
    reason: z.string().nullish().describe("Why it should come down, in one sentence — shown to the person approving."),
  }),
  outputSchema: z.object({ urn: z.string(), deleted: z.boolean() }),
  execute: async ({ post }, context) => {
    const urn = parseLinkedinPostUrn(post);
    if (!urn) {
      throw new Error(
        "`post` must be the link or URN of a post (…/feed/update/urn:li:share:… or urn:li:ugcPost:…), as `linkedin_post` or `linkedin_my_posts` returned it.",
      );
    }
    const { slug, auth } = await authFor(context, LINKEDIN_DELETE_POST_TOOL_ID);
    await deleteLinkedinPost(auth, urn, apiFetch);
    await updateLedger(slug, (entries) =>
      entries.map((entry) => (entry.urn === urn ? { ...entry, deletedAt: new Date().toISOString() } : entry)),
    );
    return { urn, deleted: true };
  },
});

// --- linkedin_my_posts -------------------------------------------------------------

export const linkedinMyPostsTool = createTool({
  id: LINKEDIN_MY_POSTS_TOOL_ID,
  description:
    "List the LinkedIn posts this agent published (newest first) with their links, from the agent's own record — LinkedIn doesn't let apps read a profile's posts, so posts made on LinkedIn directly aren't here. Use it before editing or deleting, and to avoid repeating a recent post.",
  inputSchema: z.object({
    limit: z.number().int().min(1).max(100).nullish().describe("How many to return (default 20)."),
    include_deleted: z.boolean().nullish().describe("Also list posts that were deleted."),
  }),
  outputSchema: z.object({
    posts: z.array(
      z.object({
        urn: z.string(),
        url: z.string(),
        text: z.string(),
        kind: z.string(),
        visibility: z.string(),
        postedAt: z.string(),
        editedAt: z.string().nullable(),
        deletedAt: z.string().nullable(),
      }),
    ),
    note: z.string(),
  }),
  execute: async ({ limit, include_deleted }, context) => {
    const slug = linkedinAgentSlug(context);
    if (!slug) throw new Error(`${LINKEDIN_MY_POSTS_TOOL_ID} could not tell which agent is calling.`);
    const entries = (await readLinkedinLedger(slug))
      .filter((entry) => include_deleted || !entry.deletedAt)
      .slice(0, limit ?? 20);
    return {
      posts: entries.map((entry) => ({
        urn: entry.urn,
        url: entry.url,
        text: entry.text.length > 600 ? `${entry.text.slice(0, 600)}…` : entry.text,
        kind: entry.kind,
        visibility: entry.visibility,
        postedAt: entry.postedAt,
        editedAt: entry.editedAt ?? null,
        deletedAt: entry.deletedAt ?? null,
      })),
      note: "Only posts this agent published. LinkedIn doesn't let apps read the profile, so likes, comments and views aren't available here.",
    };
  },
});
