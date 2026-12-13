// What an agent posted through a tool, kept as text in a group's history.
//
// A group on a chat platform loses its earlier turns' tool calls whole before
// the model sees them (`ToolCallFilter` in agents.ts, since 0.265.0: a daily
// report group was replaying 133k characters of old tool output). Two tools
// are not output to forget, though: they ARE what the agent said. `render_card`
// posts the answer as a card and `ask_user` posts a question with buttons, and
// both end the turn with little or no text of their own.
//
// So on the next turn the agent had no record of either. A receipt agent
// showed its draft as a card, asked "register this?" with buttons, got the
// press back as `[Answer: この内容で登録]`, found nothing in its history that it
// could be an answer to, and showed the same draft again. Three times
// (2026-11-26).
//
// This runs just before that filter and writes, next to each such call from an
// earlier turn, a short line of what was posted. The filter then removes the
// call and its result as before, and the line stays. Only calls that reported
// success leave a line: a card Slack refused was never in the chat.
//
// Like the filter, this shapes one model call. Stored messages keep the real
// tool calls, and the web app's copy of the thread shows them as it did.

import type { ProcessLLMRequestArgs, ProcessLLMRequestResult, Processor } from "@mastra/core/processors";

/** The tools whose call is itself a message in the chat. */
const POSTING_TOOLS = new Set(["render_card", "ask_user"]);

/** One note never carries more than this: a card can hold a 100-row table. */
const NOTE_MAX_CHARS = 1500;

type Part = Record<string, unknown>;
type Message = { role: string; content: unknown };

const oneLine = (text: unknown): string => String(text ?? "").replace(/\s+/g, " ").trim();

function cap(text: string): string {
  return text.length > NOTE_MAX_CHARS ? `${text.slice(0, NOTE_MAX_CHARS - 1)}…` : text;
}

function record(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed as Record<string, unknown>;
    } catch {
      /* not JSON */
    }
  }
  return {};
}

/** A card's content in reading order, from its json-render spec. */
export function cardNote(input: unknown): string | null {
  const spec = record(record(input).spec);
  const elements = record(spec.elements);
  const root = typeof spec.root === "string" ? spec.root : "";
  if (!root || !elements[root]) return null;
  const out: string[] = [];
  const seen = new Set<string>();
  const walk = (id: string) => {
    if (seen.has(id)) return;
    seen.add(id);
    const element = record(elements[id]);
    const props = record(element.props);
    switch (element.type) {
      case "Card":
        if (props.title) out.push(oneLine(props.title));
        if (props.subtitle) out.push(oneLine(props.subtitle));
        break;
      case "Field":
        out.push(`${oneLine(props.label)}: ${oneLine(props.value)}`);
        break;
      case "Text":
        if (props.content) out.push(oneLine(props.content));
        break;
      case "Table": {
        const headers = Array.isArray(props.headers) ? props.headers.map(oneLine) : [];
        const rows = Array.isArray(props.rows) ? props.rows : [];
        out.push(`table (${rows.length} rows): ${headers.join(" | ")}`);
        for (const row of rows.slice(0, 5)) out.push(Array.isArray(row) ? row.map(oneLine).join(" | ") : oneLine(row));
        if (rows.length > 5) out.push(`(${rows.length - 5} more rows)`);
        break;
      }
      case "Chart":
        if (props.title) out.push(`chart: ${oneLine(props.title)}`);
        break;
      case "LinkButton":
        out.push(`link: ${oneLine(props.label)}`);
        break;
      default:
        break;
    }
    for (const child of Array.isArray(element.children) ? element.children : []) {
      if (typeof child === "string") walk(child);
    }
  };
  walk(root);
  return out.length ? cap(`[You posted this card in the chat: ${out.join("; ")}]`) : null;
}

/** A question with its buttons, facts and pickers. */
export function questionNote(input: unknown): string | null {
  const args = record(input);
  const question = oneLine(args.question);
  if (!question) return null;
  const labels = (list: unknown): string[] =>
    Array.isArray(list) ? list.map((item) => oneLine(record(item).label ?? item)).filter(Boolean) : [];
  const parts = [`"${question}"`, `buttons: ${labels(args.options).join(" / ")}`];
  const fields = Array.isArray(args.fields) ? args.fields.map(record) : [];
  if (fields.length) parts.push(`facts shown: ${fields.map((f) => `${oneLine(f.label)}: ${oneLine(f.value)}`).join("; ")}`);
  const choices = Array.isArray(args.choices) ? args.choices.map(record) : [];
  for (const choice of choices) {
    const preset = Array.isArray(choice.selected) ? choice.selected.map(oneLine).join(", ") : "";
    parts.push(`picker "${oneLine(choice.label)}"${preset ? ` pre-set to ${preset}` : ""}`);
  }
  return cap(`[You asked this in the chat, with buttons: ${parts.join(". ")}]`);
}

function noteFor(toolName: string, input: unknown): string | null {
  if (toolName === "render_card") return cardNote(input);
  if (toolName === "ask_user") return questionNote(input);
  return null;
}

/** True when the tool's result says it posted: `{ ok: true }` in whichever shape the prompt carries it. */
function resultSaysPosted(output: unknown): boolean {
  const text = typeof output === "string" ? output : JSON.stringify(output ?? "");
  return /"ok"\s*:\s*true/.test(text) || /\\"ok\\"\s*:\s*true/.test(text);
}

/** The tool calls this run itself made: the filter keeps those, so they need no note. */
function currentRunToolCallIds(steps: unknown): Set<string> {
  const ids = new Set<string>();
  const addParts = (parts: unknown) => {
    if (!Array.isArray(parts)) return;
    for (const part of parts) {
      const p = part as Part | null;
      if (p && (p.type === "tool-call" || p.type === "tool-result") && typeof p.toolCallId === "string") ids.add(p.toolCallId);
    }
  };
  for (const step of Array.isArray(steps) ? steps : []) {
    const s = record(step);
    addParts(s.content);
    for (const call of [...(Array.isArray(s.toolCalls) ? s.toolCalls : []), ...(Array.isArray(s.toolResults) ? s.toolResults : [])]) {
      const id = record(call).toolCallId;
      if (typeof id === "string") ids.add(id);
    }
    const messages = record(s.response).messages;
    for (const message of Array.isArray(messages) ? messages : []) addParts(record(message).content);
  }
  return ids;
}

/**
 * The prompt with a line of text beside each earlier `render_card` /
 * `ask_user` call that posted. The same array comes back when there is none.
 */
export function withChannelPostNotes(prompt: Message[], steps: unknown): Message[] {
  const current = currentRunToolCallIds(steps);
  const posted = new Set<string>();
  for (const message of prompt) {
    if (message.role !== "tool" || !Array.isArray(message.content)) continue;
    for (const part of message.content as Part[]) {
      if (part?.type === "tool-result" && typeof part.toolCallId === "string" && resultSaysPosted(part.output ?? part.result)) {
        posted.add(part.toolCallId);
      }
    }
  }
  if (posted.size === 0) return prompt;

  let changed = false;
  const out = prompt.map((message) => {
    if (message.role !== "assistant" || !Array.isArray(message.content)) return message;
    const content: Part[] = [];
    let touched = false;
    for (const part of message.content as Part[]) {
      content.push(part);
      if (part?.type !== "tool-call" || typeof part.toolCallId !== "string" || typeof part.toolName !== "string") continue;
      if (!POSTING_TOOLS.has(part.toolName) || current.has(part.toolCallId) || !posted.has(part.toolCallId)) continue;
      const note = noteFor(part.toolName, part.input ?? part.args);
      if (!note) continue;
      content.push({ type: "text", text: note });
      touched = true;
    }
    if (!touched) return message;
    changed = true;
    return { ...message, content };
  });
  return changed ? out : prompt;
}

export class ChannelPostNotes implements Processor<"channel-post-notes"> {
  readonly id = "channel-post-notes" as const;
  readonly name = "ChannelPostNotes";

  async processLLMRequest(args: ProcessLLMRequestArgs): Promise<ProcessLLMRequestResult> {
    const prompt = args.prompt as unknown as Message[];
    const next = withChannelPostNotes(prompt, (args as { steps?: unknown }).steps);
    if (next === prompt) return;
    return { prompt: next as unknown as ProcessLLMRequestArgs["prompt"] };
  }
}
