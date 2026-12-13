// Shared shapes + validation for ask_user agent questions. Client-safe: the
// chat card imports the types and the answer-composing helper; the API routes
// import the parsers. The runtime tool mirrors this schema on its side (zod);
// these parsers are the control plane's own trust boundary — the runtime is
// authenticated but its payloads are still validated before they hit the DB.

export type AgentQuestionOption = {
  label: string;
  description?: string;
};

export type AgentQuestionPayload = {
  question: string;
  header?: string;
  options: AgentQuestionOption[];
  multiSelect: boolean;
  allowFreeText: boolean;
};

export type AgentQuestionAnswer = {
  selected: string[];
  freeText?: string;
};

export type AgentQuestionStatus = "pending" | "answered" | "superseded" | "dismissed";

export const AGENT_QUESTION_STATUSES: readonly AgentQuestionStatus[] = [
  "pending",
  "answered",
  "superseded",
  "dismissed",
];

const MAX_QUESTION_CHARS = 2000;
const MAX_HEADER_CHARS = 40;
const MAX_OPTION_LABEL_CHARS = 120;
const MAX_OPTION_DESCRIPTION_CHARS = 300;
const MAX_FREE_TEXT_CHARS = 4000;
// A single option is valid: it renders as one confirm button (e.g. a "Done"
// acknowledgement after show_qr) rather than a radio group.
export const MIN_OPTIONS = 1;
export const MAX_OPTIONS = 6;

function cleanString(value: unknown, maxChars: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > maxChars) return null;
  return trimmed;
}

/** Validate an incoming question payload (runtime callback). Null = reject. */
export function parseAgentQuestionPayload(value: unknown): AgentQuestionPayload | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;

  const question = cleanString(record.question, MAX_QUESTION_CHARS);
  if (!question) return null;

  let header: string | undefined;
  if (record.header !== undefined && record.header !== null) {
    const parsed = cleanString(record.header, MAX_HEADER_CHARS);
    if (!parsed) return null;
    header = parsed;
  }

  if (!Array.isArray(record.options)) return null;
  if (record.options.length < MIN_OPTIONS || record.options.length > MAX_OPTIONS) return null;
  const options: AgentQuestionOption[] = [];
  const seenLabels = new Set<string>();
  for (const raw of record.options) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const opt = raw as Record<string, unknown>;
    const label = cleanString(opt.label, MAX_OPTION_LABEL_CHARS);
    if (!label || seenLabels.has(label)) return null;
    seenLabels.add(label);
    let description: string | undefined;
    if (opt.description !== undefined && opt.description !== null) {
      const parsed = cleanString(opt.description, MAX_OPTION_DESCRIPTION_CHARS);
      if (!parsed) return null;
      description = parsed;
    }
    options.push(description ? { label, description } : { label });
  }

  return {
    question,
    ...(header ? { header } : {}),
    options,
    multiSelect: record.multiSelect === true,
    allowFreeText: freeTextAllowed(record.allowFreeText, options.length),
  };
}

/**
 * Whether a question offers the free-text box. An agent may turn it off only
 * on a ONE-option question: the "Done" button after a sign-in, or the
 * one-click "continue" (the only places the runtime's `ask_user` prompt tells
 * it to). A question with real choices always keeps it, because those are
 * where a person may need to answer in their own words.
 *
 * Agents did turn it off on two-option questions anyway, carrying the flag
 * over from a "continue" step a few minutes earlier (one agent computer, 2026-11-17):
 * the card had no text box and the answer route refused free text. Enforced
 * here, not in the runtime tool, because both the card and the answer route
 * read every question through this parser, so questions already waiting, and
 * computers on older images, follow the rule too.
 */
function freeTextAllowed(requested: unknown, optionCount: number): boolean {
  return requested !== false || optionCount > 1;
}

/**
 * Validate a user's answer against the question it answers. Selected labels
 * must come from the question's options; free text only when the question
 * allows it; single-select questions accept at most one label; an answer must
 * carry at least one of the two.
 */
export function parseAgentQuestionAnswer(
  value: unknown,
  question: AgentQuestionPayload,
): AgentQuestionAnswer | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;

  if (!Array.isArray(record.selected)) return null;
  const validLabels = new Set(question.options.map((o) => o.label));
  const selected: string[] = [];
  const seen = new Set<string>();
  for (const raw of record.selected) {
    if (typeof raw !== "string" || !validLabels.has(raw) || seen.has(raw)) return null;
    seen.add(raw);
    selected.push(raw);
  }
  if (!question.multiSelect && selected.length > 1) return null;

  let freeText: string | undefined;
  if (record.freeText !== undefined && record.freeText !== null) {
    if (!question.allowFreeText) return null;
    const parsed = cleanString(record.freeText, MAX_FREE_TEXT_CHARS);
    if (!parsed) return null;
    freeText = parsed;
  }

  if (selected.length === 0 && !freeText) return null;
  return freeText ? { selected, freeText } : { selected };
}

/** Preview line stored in the inbox notification payload. */
export function agentQuestionPreview(question: AgentQuestionPayload): string {
  const text = question.question;
  return text.length > 120 ? `${text.slice(0, 119).trimEnd()}…` : text;
}

/**
 * The human-readable user turn the card sends after recording an answer.
 * Plain text on purpose: the transcript stays readable on every surface and
 * the model needs no parsing — the structured record lives in agent_questions.
 */
/**
 * The clipped topic used both to compose an answer turn and, at render time,
 * to match that turn back to the question it answered (the caption popup).
 */
export function answerTopicKey(question: AgentQuestionPayload): string {
  const topic = question.header ?? question.question;
  return topic.length > 60 ? `${topic.slice(0, 59).trimEnd()}…` : topic;
}

export function composeAnswerMessage(
  question: AgentQuestionPayload,
  answer: AgentQuestionAnswer,
): string {
  const parts: string[] = [];
  if (answer.selected.length > 0) parts.push(answer.selected.join(", "));
  if (answer.freeText) parts.push(answer.freeText);
  return `[Answer: ${answerTopicKey(question)}] ${parts.join(" — ")}`;
}

const ANSWER_MESSAGE_PREFIX = "[Answer: ";

/**
 * Inverse of `composeAnswerMessage`, for RENDERING only: recover the question
 * topic and the answer body from a card-composed user turn so the web bubble
 * can show a caption instead of the raw bracket prefix. The transcript keeps
 * the plain-text form (every other surface, and the model, read that).
 * Returns null for ordinary messages — render those untouched.
 */
export function parseAnswerMessage(
  content: string,
): { topic: string; body: string } | null {
  if (!content.startsWith(ANSWER_MESSAGE_PREFIX)) return null;
  const sep = content.indexOf("] ");
  if (sep === -1) return null;
  const topic = content.slice(ANSWER_MESSAGE_PREFIX.length, sep).trim();
  const body = content.slice(sep + 2);
  if (!topic || !body.trim()) return null;
  return { topic, body };
}
