/**
 * Thread messages as they leave the runtime, without the file bytes tools
 * returned.
 *
 * **Why.** `GET /api/memory/threads/:threadId/messages` is Mastra's own route,
 * and it answers with stored messages as they are. A tool that read a picture
 * stored it twice in its message, so on one computer (2026-11-12) one page of
 * history was over 79 MB: built as one JSON string here, parsed whole by the
 * control plane, and sent on to the browser, which printed the base64 as text
 * in a tool card. Every opening of that chat did this.
 *
 * The bytes are taken out before the answer is serialized, so the large string
 * is never built. The stored message is not changed: the model still gets the
 * picture from memory, under the caps in `context-budget.ts`.
 *
 * **Only tool calls are touched.** A picture a person attached is a `file`
 * part with its bytes inline, and the chat draws it from exactly those bytes,
 * so every part that is not a tool call passes through as it is.
 */
import type { MiddlewareHandler } from "hono";

import { isRecord } from "./background-runs-util.js";
import {
  DRAWN_INLINE_BINARY,
  inlineBinaryLimitsFor,
  newInlineBinaryTally,
  withoutInlineBinary,
  type InlineBinaryLimits,
  type InlineBinaryTally,
} from "./inline-binary.js";

/**
 * How many screenshots that fell back to inline bytes one answer keeps, per
 * list (`messages` and `uiMessages` each). Every other tool keeps none, so
 * this is the whole of what an answer can carry in file bytes from tools:
 * about 3 MB.
 */
export const HISTORY_DRAWN_PICTURES = 4;

/** The allowance for one list: `HISTORY_DRAWN_PICTURES` of the drawn size. */
function drawnAllowance(limits: InlineBinaryLimits): InlineBinaryLimits {
  if (limits.keepTotalChars === 0) return limits;
  return { ...limits, keepTotalChars: DRAWN_INLINE_BINARY.keepPieceChars * HISTORY_DRAWN_PICTURES };
}

/** The lists of messages a memory response can hold. */
const MESSAGE_LISTS = ["messages", "uiMessages"] as const;

function isToolPart(part: unknown): part is Record<string, unknown> {
  if (!isRecord(part) || typeof part.type !== "string") return false;
  return part.type === "dynamic-tool" || part.type.startsWith("tool-");
}

/** The tool a part or a stored call is for, in whichever shape it is. */
function toolNameOf(call: unknown): string | null {
  if (!isRecord(call)) return null;
  if (typeof call.toolName === "string") return call.toolName;
  if (isRecord(call.toolInvocation) && typeof call.toolInvocation.toolName === "string") {
    return call.toolInvocation.toolName;
  }
  // A UI part names its tool in its type: `tool-browser_screenshot`.
  if (typeof call.type === "string" && call.type.startsWith("tool-")) {
    const name = call.type.slice("tool-".length);
    if (name !== "invocation" && name !== "result" && name !== "call") return name;
  }
  return null;
}

/** One tool call without its file bytes, by what its tool is allowed to keep. */
function callWithoutFileBytes(call: unknown, tally: InlineBinaryTally): unknown {
  return withoutInlineBinary(call, drawnAllowance(inlineBinaryLimitsFor(toolNameOf(call))), tally);
}

/** An array with `change` applied to each entry; the same array when nothing changed. */
function mapShared(list: unknown[], change: (entry: unknown) => unknown): unknown[] {
  let copy: unknown[] | null = null;
  for (let index = 0; index < list.length; index += 1) {
    const next = change(list[index]);
    if (next === list[index]) continue;
    copy ??= list.slice();
    copy[index] = next;
  }
  return copy ?? list;
}

function partsWithoutToolFileBytes(parts: unknown[], tally: InlineBinaryTally): unknown[] {
  return mapShared(parts, (part) => (isToolPart(part) ? callWithoutFileBytes(part, tally) : part));
}

/** One message, in any of the shapes memory answers with. */
function messageWithoutToolFileBytes(message: unknown, tally: InlineBinaryTally): unknown {
  if (!isRecord(message)) return message;
  let copy: Record<string, unknown> | null = null;
  const set = (key: string, next: unknown) => {
    if (next === message[key]) return;
    copy ??= { ...message };
    copy[key] = next;
  };

  // A UI message: `parts` at the top, tool calls among them.
  if (Array.isArray(message.parts)) set("parts", partsWithoutToolFileBytes(message.parts, tally));
  // An older UI message keeps its tool calls in a list of their own.
  if (Array.isArray(message.toolInvocations)) {
    set("toolInvocations", mapShared(message.toolInvocations, (call) => callWithoutFileBytes(call, tally)));
  }

  const content = message.content;
  if (Array.isArray(content)) {
    // A model message: content is the list of parts.
    set("content", partsWithoutToolFileBytes(content, tally));
  } else if (isRecord(content)) {
    // A stored message: `{ format: 2, parts, toolInvocations? }`.
    let next: Record<string, unknown> | null = null;
    if (Array.isArray(content.parts)) {
      const parts = partsWithoutToolFileBytes(content.parts, tally);
      if (parts !== content.parts) next = { ...content, parts };
    }
    if (Array.isArray(content.toolInvocations)) {
      const calls = mapShared(content.toolInvocations, (call) => callWithoutFileBytes(call, tally));
      if (calls !== content.toolInvocations) next = { ...(next ?? content), toolInvocations: calls };
    }
    if (next) set("content", next);
  }
  return copy ?? message;
}

/**
 * A memory response without the file bytes in its tool calls. The same
 * reference comes back when there were none, and the input is never changed.
 */
export function historyWithoutToolFileBytes(body: unknown): unknown {
  if (!isRecord(body)) return body;
  let copy: Record<string, unknown> | null = null;
  for (const key of MESSAGE_LISTS) {
    const list = body[key];
    if (!Array.isArray(list)) continue;
    const tally = newInlineBinaryTally();
    const next = mapShared(list, (message) => messageWithoutToolFileBytes(message, tally));
    if (next === list) continue;
    copy ??= { ...body };
    copy[key] = next;
  }
  return copy ?? body;
}

/**
 * Runs in front of Mastra's thread-messages route and trims what that route
 * is about to answer with.
 *
 * Mastra's adapter answers through `c.json(result)`. Replacing `c.json` for
 * this one request trims the result while it is still an object, which is the
 * point: trimming the finished response would mean building the 79 MB string
 * and parsing it again first. If a later adapter stops answering through
 * `c.json`, this does nothing and the response is whole again; the route test
 * that goes through the real adapter is there to catch that.
 */
export const threadHistoryWithoutToolFileBytes: MiddlewareHandler = async (c, next) => {
  if (c.req.method !== "GET") return next();
  const send = c.json as (...args: unknown[]) => Response;
  (c as { json: unknown }).json = (body: unknown, ...rest: unknown[]) =>
    send(historyWithoutToolFileBytes(body), ...rest);
  await next();
};
