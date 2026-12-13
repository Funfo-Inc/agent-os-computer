import type { RuntimeAgentVersion } from "@/components/shell/types";

export const VERSION_FIELDS = [
  ["instructions", "Instructions"],
  ["model", "Model"],
  ["name", "Name"],
  ["description", "Description"],
  ["tool_names", "Tools"],
  ["skill_names", "Skills"],
  ["mcp_client_ids", "MCP clients"],
  ["subagent_slugs", "Subagents"],
  ["skillsFormat", "Skills format"],
] as const;

export type VersionField = (typeof VERSION_FIELDS)[number][0];
export type VersionChange = {
  field: VersionField;
  label: string;
  before: string;
  after: string;
  added?: string[];
  removed?: string[];
};

/** Version numbers, not dates/active pointers, define the preceding save. */
export function previousAgentVersion(
  versions: RuntimeAgentVersion[],
  selected: RuntimeAgentVersion,
) {
  return (
    versions.find(
      (version) => version.versionNumber === selected.versionNumber - 1,
    ) ?? null
  );
}

export function agentVersionChanges(
  current: RuntimeAgentVersion,
  previous: RuntimeAgentVersion,
): VersionChange[] {
  return VERSION_FIELDS.flatMap<VersionChange>(([field, label]) => {
    const before = previous[field];
    const after = current[field];
    if (
      field === "subagent_slugs" &&
      (before === undefined || after === undefined)
    )
      return [];
    if (Array.isArray(before) || Array.isArray(after)) {
      const oldItems = new Set(Array.isArray(before) ? before : []);
      const newItems = new Set(Array.isArray(after) ? after : []);
      const added = [...newItems].filter((item) => !oldItems.has(item));
      const removed = [...oldItems].filter((item) => !newItems.has(item));
      return added.length || removed.length
        ? [{ field, label, before: "", after: "", added, removed }]
        : [];
    }
    // Older servers omit subagents; absence is not proof the list was empty.
    if (field === "subagent_slugs") return [];
    const oldText = before ?? (field === "skillsFormat" ? "xml" : "");
    const newText = after ?? (field === "skillsFormat" ? "xml" : "");
    return oldText === newText
      ? []
      : [{ field, label, before: oldText, after: newText }];
  });
}

export type DiffLine = { kind: "same" | "added" | "removed"; text: string };

/** Bounded line diff: preserve both texts even for very large/replaced prompts. */
export function instructionDiff(before: string, after: string): DiffLine[] {
  const lines = (text: string) =>
    text ? text.match(/[^\n]*\n|[^\n]+$/g)! : [];
  const a = lines(before),
    b = lines(after);
  let prefix = 0,
    suffix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix])
    prefix++;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  )
    suffix++;
  const left = a.slice(prefix, a.length - suffix),
    right = b.slice(prefix, b.length - suffix);
  const out: DiffLine[] = a
    .slice(0, prefix)
    .map((text) => ({ kind: "same", text }));
  // Cap allocation/work. The fallback is a faithful replacement block rather
  // than an approximate/missing diff; common prefix/suffix still stay folded.
  if (left.length * right.length > 500_000) {
    out.push(
      ...left.map((text): DiffLine => ({ kind: "removed", text })),
      ...right.map((text): DiffLine => ({ kind: "added", text })),
    );
  } else {
    const width = right.length + 1;
    const lcs = new Uint32Array((left.length + 1) * width);
    for (let i = left.length - 1; i >= 0; i--)
      for (let j = right.length - 1; j >= 0; j--) {
        lcs[i * width + j] =
          left[i] === right[j]
            ? lcs[(i + 1) * width + j + 1] + 1
            : Math.max(lcs[(i + 1) * width + j], lcs[i * width + j + 1]);
      }
    let i = 0,
      j = 0;
    while (i < left.length || j < right.length) {
      if (i < left.length && j < right.length && left[i] === right[j]) {
        out.push({ kind: "same", text: left[i++] });
        j++;
      } else if (
        i < left.length &&
        (j === right.length ||
          lcs[(i + 1) * width + j] >= lcs[i * width + j + 1])
      )
        out.push({ kind: "removed", text: left[i++] });
      else out.push({ kind: "added", text: right[j++] });
    }
  }
  return out.concat(
    a.slice(a.length - suffix).map((text) => ({ kind: "same", text })),
  );
}

export function versionEditorName(
  version: RuntimeAgentVersion,
  t: (key: string) => string,
): string {
  const editor = version.editor;
  if (!editor) return t("Editor not recorded");
  if (editor.kind === "system") return t("Agent OS automation");
  return (
    editor.name ||
    (editor.kind === "agent" ? editor.id || t("Agent") : t("Member"))
  );
}
