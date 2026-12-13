// Pictures from the local edition's Drive, sent to the model as bytes.
//
// On a person's own computer Drive is a file store on that computer
// (127.0.0.1:55331 in the Mac app, local/mac/vm/README.md). A picture sent in
// chat reaches the agent as a signed link into it: the same shape web chat
// sends in the cloud, where the provider downloads the file from R2 itself.
// No provider can reach 127.0.0.1. OpenAI's Codex lane answered such a request
// with an error and no output ("Agent stream finished with finishReason
// "other" without producing any output", Mac app, 2026-12-02), and since the
// link stays in the conversation, every later message there failed the same
// way.
//
// So in the local edition this agent computer puts the bytes in the request
// itself, at the provider boundary. The stored message keeps its link: memory,
// attachment chips and history are unchanged. Mastra's own downloader does
// this for a link the model says it cannot fetch, but it refuses private
// addresses on purpose, so it cannot be used for this one.
//
// Where the bytes come from. The turn's attachment manifest lists every file
// of the chat with this turn's links, and a part is matched to its entry by
// the stored file its link points at, whatever signature it carries:
//   1. The smaller copy the control plane made for models, when the picture
//      is over a provider's hard limits (`model_url` then points somewhere
//      else than `download_url`; src/lib/drive/model-rendition.ts). Read over
//      the manifest's fresh link. The staged original is never sent in its
//      place: the provider would refuse it and the reply with it.
//   2. Otherwise the copy staged in the chat's folder (attachment-staging.ts).
//      It needs no network and no signature: the link in a stored message
//      stops working after 7 days, the file on disk does not.
//   3. Otherwise a link: the manifest's, then the part's own (a chat app's
//      picture has no manifest entry; an agent may have deleted the staged
//      file). Only links into the local file store are followed: a loopback
//      address with a `/storage/v1/` path. The runtime never follows an
//      address just because a message carried it (context-budget.ts).
//
// What a link costs a cloud request is nothing; bytes are sent again with
// every model call for as long as the picture is in the history. So one
// request carries at most LOCAL_ATTACHMENT_REQUEST_BYTES of them, newest
// first, the rule ContextBudget applies to what tools return (a 41 MB request
// took an agent computer down on 2026-11-12). A picture that is left out, or
// cannot be read at all, becomes a line that says so, with the path of the
// staged copy when there is one, so the agent can still open it with its
// tools. Nothing here fails the reply.

import { join } from "node:path";

import type {
  ProcessLLMRequestArgs,
  ProcessLLMRequestResult,
  Processor,
} from "@mastra/core/processors";

import { readRawAttachmentRecords } from "./agent-request-context.js";
import type { RawAttachmentRecord } from "./attachment-staging.js";
import { TOOL_MEDIA_TURN_BYTES } from "./context-budget.js";
import { readStagedAttachment } from "./staged-attachment-read.js";
import { resolveWorkspaceIdentity } from "./workspace-scope.js";

type Prompt = ProcessLLMRequestArgs["prompt"];
type RequestContext = ProcessLLMRequestArgs["requestContext"];
type Loaded = { data: Uint8Array; mediaType: string | null };
/**
 * `null`: cannot be read at all. `leftOut`: there, but not sent. `"room"` did
 * not fit beside the newer pictures, which ends the walk; `"alone"` cannot go
 * in any request, so only this one is left out.
 */
type LoadResult = Loaded | { leftOut: "room" | "alone" } | null;

/** Bytes of pictures one model request carries, the same number tool output gets. */
export const LOCAL_ATTACHMENT_REQUEST_BYTES = TOOL_MEDIA_TURN_BYTES;
const FETCH_TIMEOUT_MS = 15_000;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const FILE_STORE_PATH = "/storage/v1/";

/** The part's link when it points into the local file store, else null. */
export function localFileStoreUrl(data: unknown): URL | null {
  let url: URL;
  if (data instanceof URL) {
    url = data;
  } else if (typeof data === "string" && /^https?:\/\//i.test(data)) {
    try {
      url = new URL(data);
    } catch {
      return null;
    }
  } else {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!LOOPBACK_HOSTS.has(url.hostname)) return null;
  // WHATWG URL parsing has already resolved `..` and `%2e%2e` segments.
  if (!url.pathname.startsWith(FILE_STORE_PATH)) return null;
  return url;
}

/** One stored file, whatever signature the link to it carries. */
function fileKey(url: URL): string {
  return `${url.origin}${url.pathname}`;
}

/**
 * The file's bytes over its link, up to `maxBytes`. `cap` is what a whole
 * request holds: a file the store says is larger than that fits in none.
 * Never throws.
 */
export async function fetchLocalAttachment(
  url: URL,
  maxBytes: number,
  fetchImpl: typeof fetch = fetch,
  cap: number = maxBytes,
): Promise<LoadResult> {
  try {
    // No redirects: a link into the file store must answer from the file store.
    const res = await fetchImpl(url, { redirect: "error", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok || !res.body) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    const declared = Number(res.headers.get("content-length"));
    if (Number.isFinite(declared) && declared > maxBytes) {
      await res.body.cancel().catch(() => {});
      return { leftOut: declared > cap ? "alone" : "room" };
    }
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { leftOut: "room" };
      }
      chunks.push(value);
    }
    if (total === 0) return null;
    const data = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      data.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const type = res.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() || null;
    return { data, mediaType: type };
  } catch {
    return null;
  }
}

/** The name a person would recognise: the manifest's, the part's own, or the one the link downloads as. */
function attachmentName(part: { filename?: unknown }, url: URL, record: RawAttachmentRecord | undefined): string {
  if (record?.filename.trim()) return record.filename.trim();
  if (typeof part.filename === "string" && part.filename.trim()) return part.filename.trim();
  const disposition = url.searchParams.get("response-content-disposition") ?? "";
  const quoted = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition)?.[1];
  if (quoted) {
    try {
      return decodeURIComponent(quoted);
    } catch {
      return quoted;
    }
  }
  return "attached file";
}

/**
 * The type of the bytes that are sent. What the source says about them wins
 * when it is the same kind of file (a model copy of a picture may be another
 * image format than the part declared, and a part may only say `image/*`).
 */
function resolvedMediaType(declared: string, known: string | null | undefined): string {
  const exact = known?.trim().toLowerCase();
  if (!exact || exact.includes("*")) return declared;
  const kind = declared.slice(0, declared.indexOf("/") + 1).toLowerCase();
  return kind && exact.startsWith(kind) ? exact : declared;
}

type Candidate = {
  message: number;
  part: number;
  url: URL;
  key: string;
  record: RawAttachmentRecord | undefined;
};

export type LocalAttachmentBytesOptions = {
  /** The agent computer's data root and this agent's slug: where staged copies live. */
  root: string;
  slug: string;
  maxRequestBytes?: number;
  fetch?: typeof fetch;
};

export class LocalAttachmentBytes implements Processor<"local-attachment-bytes"> {
  readonly id = "local-attachment-bytes" as const;
  readonly name = "LocalAttachmentBytes";

  constructor(private readonly options: LocalAttachmentBytesOptions) {}

  async processLLMRequest({ prompt, state, requestContext }: ProcessLLMRequestArgs): Promise<ProcessLLMRequestResult> {
    const candidates: Candidate[] = [];
    let manifest: Map<string, RawAttachmentRecord> | undefined;
    prompt.forEach((message, messageIndex) => {
      if (message.role !== "user" || !Array.isArray(message.content)) return;
      message.content.forEach((part, partIndex) => {
        if (part.type !== "file") return;
        const url = localFileStoreUrl(part.data);
        if (!url) return;
        manifest ??= manifestByFile(requestContext);
        const key = fileKey(url);
        candidates.push({ message: messageIndex, part: partIndex, url, key, record: manifest.get(key) });
      });
    });
    if (candidates.length === 0) return;

    // Request-scoped: a turn's tool steps read each file once, and nothing
    // read for one person's turn is kept for another's.
    const known = (state.localAttachments ??= {}) as Record<string, Loaded | null>;
    const cap = this.options.maxRequestBytes ?? LOCAL_ATTACHMENT_REQUEST_BYTES;
    const replacements = new Map<Candidate, Loaded | string>();
    let spent = 0;
    let full = false;
    // Newest first. Once one does not fit, older ones go without being read.
    for (const candidate of [...candidates].reverse()) {
      const name = attachmentName(
        prompt[candidate.message]!.content[candidate.part] as { filename?: unknown },
        candidate.url,
        candidate.record,
      );
      if (full) {
        replacements.set(candidate, leftOutNote(name, candidate.record));
        continue;
      }
      // One picture is one entry, whichever of its links a message kept.
      const cacheKey = candidate.record ? `drive:${candidate.record.drive_object_id}` : candidate.key;
      let loaded: LoadResult | undefined = cacheKey in known ? known[cacheKey] : undefined;
      if (loaded === undefined) {
        loaded = await this.load(candidate, cap, cap - spent, requestContext);
        if (loaded === null || "data" in loaded) known[cacheKey] = loaded;
      }
      if (loaded === null) {
        replacements.set(candidate, `[Attachment unavailable: ${name}]`);
      } else if ("data" in loaded && spent + loaded.data.byteLength <= cap) {
        spent += loaded.data.byteLength;
        replacements.set(candidate, loaded);
      } else {
        if ("data" in loaded || loaded.leftOut === "room") full = true;
        replacements.set(candidate, leftOutNote(name, candidate.record));
      }
    }

    const next = [...prompt];
    for (const [candidate, replacement] of replacements) {
      const message = next[candidate.message]!;
      const content = [...(message.content as unknown[])];
      const part = content[candidate.part] as { mediaType: string };
      content[candidate.part] = typeof replacement === "string"
        ? { type: "text", text: replacement }
        : {
            ...part,
            data: replacement.data,
            mediaType: resolvedMediaType(part.mediaType, replacement.mediaType ?? candidate.record?.mime_type),
          };
      next[candidate.message] = { ...message, content } as Prompt[number];
    }
    return { prompt: next as Prompt };
  }

  /** The bytes a model should read of this picture, within `room` of a request that holds `cap`. */
  private async load(candidate: Candidate, cap: number, room: number, requestContext: RequestContext): Promise<LoadResult> {
    if (room <= 0) return { leftOut: "room" };
    const fetchLink = (url: URL) => fetchLocalAttachment(url, room, this.options.fetch, cap);
    const record = candidate.record;
    if (!record) return fetchLink(candidate.url);

    const original = localFileStoreUrl(record.download_url);
    const forModel = localFileStoreUrl(record.model_url);
    if (forModel && original && fileKey(forModel) !== fileKey(original)) {
      // The original is over a provider's limits. If its model copy cannot be
      // read, the picture is left out and the reply goes on without it.
      return (await fetchLink(forModel)) ?? { leftOut: "alone" };
    }

    const identity = resolveWorkspaceIdentity(requestContext);
    if (record.staged_path && identity) {
      const staged = await readStagedAttachment({
        agentRoot: join(this.options.root, "agents", this.options.slug),
        identity,
        requestContext,
        attachment: record,
        maxBytes: room,
      });
      if (staged.ok) return { data: staged.bytes, mediaType: record.mime_type };
      if (staged.size !== undefined) return { leftOut: staged.size > cap ? "alone" : "room" };
    }
    // This turn's link first: the one a message kept may be past its 7 days.
    const fresh = forModel ?? original;
    if (fresh && fresh.toString() !== candidate.url.toString()) {
      const viaManifest = await fetchLink(fresh);
      if (viaManifest) return viaManifest;
    }
    return fetchLink(candidate.url);
  }
}

/** The turn's attachments, by the stored files their links point at: the original and the copy a model reads. */
function manifestByFile(requestContext: RequestContext): Map<string, RawAttachmentRecord> {
  const byFile = new Map<string, RawAttachmentRecord>();
  for (const record of readRawAttachmentRecords(requestContext?.get("attachments"))) {
    for (const link of [record.download_url, record.model_url]) {
      const url = localFileStoreUrl(link);
      if (url && !byFile.has(fileKey(url))) byFile.set(fileKey(url), record);
    }
  }
  return byFile;
}

function leftOutNote(name: string, record: RawAttachmentRecord | undefined): string {
  const where = record?.staged_path ? ` The file is at ${record.staged_path}.` : "";
  return `[Attachment not included in this request to keep it small: ${name}.${where}]`;
}
