/**
 * What an `agent_config_edited` notification says changed.
 *
 * The owner of an agent hears when somebody else saves a change to it. "Wei
 * changed your agent" alone sends them hunting through the version history,
 * so the notification carries the change list itself: "Model: GPT-5.6 Terra →
 * GPT-6.1 Sol", "Tools: added Web Search", "Instructions: edited (+3 / −1
 * lines)".
 *
 * The list is the diff between two saved versions (the same comparison the
 * version history panel draws, `agentVersionChanges`), boiled down to what
 * fits in an inbox row and an email: instructions become line counts — the
 * prompt text stays in the version history — and long text is clipped.
 *
 * Pure: the control plane computes it when the notification is written, the
 * inbox API and the email renderer read it back from the stored payload.
 */

import type { RuntimeAgentVersion } from "@/components/shell/types";
import { toolDisplayName } from "@/lib/chat/tool-display-name";
import {
  agentVersionChanges,
  instructionDiff,
  VERSION_FIELDS,
  type VersionField,
} from "@/lib/agents/version-diff";
import type { Locale } from "@/lib/i18n/locales";
import { formatModelDisplayName } from "@/lib/models/display-name";
import { KNOWN_MODEL_OPTIONS } from "@/lib/models/model-catalog";

/** One changed field, as stored on the notification payload. */
export type AgentEditChange = {
  field: VersionField;
  /** Scalar fields (model, name, description, skills format). */
  before?: string;
  after?: string;
  /** List fields (tools, skills, MCP clients, subagents). */
  added?: string[];
  removed?: string[];
  /** Instructions: the line counts of the diff, never the text. */
  linesAdded?: number;
  linesRemoved?: number;
};

/** Longest scalar value a payload stores (a description can be a page). */
const MAX_STORED_TEXT = 300;
/** How long a save may predate the notification and still be "this edit". */
const VERSION_FRESH_MS = 10 * 60 * 1000;

const FIELDS = new Set<string>(VERSION_FIELDS.map(([field]) => field));

function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

/** `previous` → `current`, in the shape the notification payload stores. */
export function agentEditChanges(
  current: RuntimeAgentVersion,
  previous: RuntimeAgentVersion,
): AgentEditChange[] {
  return agentVersionChanges(current, previous).map((change): AgentEditChange => {
    if (change.field === "instructions") {
      const lines = instructionDiff(change.before, change.after);
      return {
        field: change.field,
        linesAdded: lines.filter((line) => line.kind === "added").length,
        linesRemoved: lines.filter((line) => line.kind === "removed").length,
      };
    }
    if (change.added || change.removed) {
      return { field: change.field, added: change.added ?? [], removed: change.removed ?? [] };
    }
    return {
      field: change.field,
      before: clip(change.before, MAX_STORED_TEXT),
      after: clip(change.after, MAX_STORED_TEXT),
    };
  });
}

/**
 * The two versions an edit notification compares: the newest save, and the
 * one before it — or, when the editor's earlier save in the same sitting
 * already produced the notification, the version that notification started
 * from, so the row keeps describing everything they changed.
 *
 * Null when the newest version can't be this editor's save: a member other
 * than `actorUserId` recorded it, or it is too old to be the save that just
 * happened (a visibility- or profile-only edit cuts no version).
 */
export function editedVersionPair(
  versions: readonly RuntimeAgentVersion[],
  {
    actorUserId,
    baseVersionNumber = null,
    now = Date.now(),
  }: { actorUserId: string; baseVersionNumber?: number | null; now?: number },
): { current: RuntimeAgentVersion; previous: RuntimeAgentVersion } | null {
  const current = versions.reduce<RuntimeAgentVersion | null>(
    (latest, version) =>
      !latest || version.versionNumber > latest.versionNumber ? version : latest,
    null,
  );
  if (!current) return null;
  const editor = current.editor;
  // A save from chat records the assistant agent, not the person; only a
  // user editor can rule the attribution out.
  if (editor?.kind === "user" && editor.id && editor.id !== actorUserId) return null;
  const savedAt = current.createdAt ? Date.parse(current.createdAt) : NaN;
  if (Number.isFinite(savedAt) && now - savedAt > VERSION_FRESH_MS) return null;
  const previousNumber = baseVersionNumber ?? current.versionNumber - 1;
  if (previousNumber >= current.versionNumber) return null;
  const previous = versions.find((version) => version.versionNumber === previousNumber);
  return previous ? { current, previous } : null;
}

function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === "string" && item.length > 0);
}

function count(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : undefined;
}

/** Reads `payload.changes` back; anything malformed is dropped, not thrown. */
export function parseAgentEditChanges(value: unknown): AgentEditChange[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): AgentEditChange[] => {
    if (!item || typeof item !== "object") return [];
    const raw = item as Record<string, unknown>;
    if (typeof raw.field !== "string" || !FIELDS.has(raw.field)) return [];
    const change: AgentEditChange = { field: raw.field as VersionField };
    if (typeof raw.before === "string") change.before = raw.before;
    if (typeof raw.after === "string") change.after = raw.after;
    const added = stringList(raw.added);
    const removed = stringList(raw.removed);
    if (added) change.added = added;
    if (removed) change.removed = removed;
    const linesAdded = count(raw.linesAdded);
    const linesRemoved = count(raw.linesRemoved);
    if (linesAdded !== undefined) change.linesAdded = linesAdded;
    if (linesRemoved !== undefined) change.linesRemoved = linesRemoved;
    return [change];
  });
}

const MODEL_LABELS = new Map(KNOWN_MODEL_OPTIONS.map((option) => [option.id, option.label]));

/** A stored value as a person reads it: a model's picker label, a tool's name. */
export function agentEditValueLabel(field: VersionField, value: string): string {
  if (field === "model") return MODEL_LABELS.get(value) ?? formatModelDisplayName(value);
  if (field === "tool_names") return toolDisplayName(value);
  return value;
}

/** The words around a change, per locale. */
type AgentEditChangeStrings = {
  field: Record<VersionField, string>;
  line: (label: string, text: string) => string;
  added: (items: string) => string;
  removed: (items: string) => string;
  more: (count: number) => string;
  /** `counts` is "+3 / −1", or null when no line was added or removed. */
  instructionsEdited: (counts: string | null) => string;
  /** An empty before/after value. */
  none: string;
  /** Joins list items: ", " / "、". */
  itemSeparator: string;
};

/**
 * One table for both surfaces — the email and the inbox row print the same
 * lines. Field labels match the version history panel's (`VERSION_FIELDS`
 * and their dictionary entries).
 */
const AGENT_EDIT_CHANGE_STRINGS: Record<Locale, AgentEditChangeStrings> = {
  en: {
    field: {
      instructions: "Instructions",
      model: "Model",
      name: "Name",
      description: "Description",
      tool_names: "Tools",
      skill_names: "Skills",
      mcp_client_ids: "MCP clients",
      subagent_slugs: "Subagents",
      skillsFormat: "Skills format",
    },
    line: (label, text) => `${label}: ${text}`,
    added: (items) => `added ${items}`,
    removed: (items) => `removed ${items}`,
    more: (count) => `+${count} more`,
    instructionsEdited: (counts) => (counts ? `edited (${counts} lines)` : "edited"),
    none: "(none)",
    itemSeparator: ", ",
  },
  ja: {
    field: {
      instructions: "指示",
      model: "モデル",
      name: "名前",
      description: "説明",
      tool_names: "ツール",
      skill_names: "スキル",
      mcp_client_ids: "MCPクライアント",
      subagent_slugs: "サブエージェント",
      skillsFormat: "スキル形式",
    },
    line: (label, text) => `${label}：${text}`,
    added: (items) => `追加 ${items}`,
    removed: (items) => `削除 ${items}`,
    more: (count) => `他 ${count} 件`,
    instructionsEdited: (counts) => (counts ? `編集（${counts} 行）` : "編集"),
    none: "（なし）",
    itemSeparator: "、",
  },
  "zh-CN": {
    field: {
      instructions: "指令",
      model: "模型",
      name: "名称",
      description: "描述",
      tool_names: "工具",
      skill_names: "技能",
      mcp_client_ids: "MCP 客户端",
      subagent_slugs: "子智能体",
      skillsFormat: "技能格式",
    },
    line: (label, text) => `${label}：${text}`,
    added: (items) => `新增 ${items}`,
    removed: (items) => `移除 ${items}`,
    more: (count) => `还有 ${count} 项`,
    instructionsEdited: (counts) => (counts ? `已修改（${counts} 行）` : "已修改"),
    none: "（无）",
    itemSeparator: "、",
  },
};

/** List items named in a line before the rest collapse to "+N more". */
const MAX_LISTED = 6;
/** How much of a scalar value a line shows. */
const MAX_SHOWN_TEXT = 120;

function listed(field: VersionField, items: string[], s: AgentEditChangeStrings): string {
  const names = items.slice(0, MAX_LISTED).map((item) => agentEditValueLabel(field, item));
  const rest = items.length - names.length;
  return names.join(s.itemSeparator) + (rest > 0 ? ` ${s.more(rest)}` : "");
}

/** One line per change: "Model: GPT-5.6 Terra → GPT-6.1 Sol". */
export function formatAgentEditChanges(
  changes: readonly AgentEditChange[],
  locale: Locale,
): string[] {
  const s = AGENT_EDIT_CHANGE_STRINGS[locale];
  return changes.map((change) => formatAgentEditChange(change, s));
}

function formatAgentEditChange(change: AgentEditChange, s: AgentEditChangeStrings): string {
  const label = s.field[change.field];
  if (change.field === "instructions") {
    const counts = [
      change.linesAdded ? `+${change.linesAdded}` : null,
      change.linesRemoved ? `−${change.linesRemoved}` : null,
    ].filter((part): part is string => part !== null);
    return s.line(label, s.instructionsEdited(counts.length ? counts.join(" / ") : null));
  }
  if (change.added || change.removed) {
    const parts = [
      change.added?.length ? s.added(listed(change.field, change.added, s)) : null,
      change.removed?.length ? s.removed(listed(change.field, change.removed, s)) : null,
    ].filter((part): part is string => part !== null);
    return s.line(label, parts.join(" · "));
  }
  const show = (value: string | undefined) =>
    value ? clip(agentEditValueLabel(change.field, value), MAX_SHOWN_TEXT) : s.none;
  return s.line(label, `${show(change.before)} → ${show(change.after)}`);
}
