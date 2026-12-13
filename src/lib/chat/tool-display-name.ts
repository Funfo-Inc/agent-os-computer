/**
 * A raw tool id turned into the words a person reads: `lark_message_search`
 * → "Lark Message Search".
 *
 * Lives outside tool-cards.tsx because cards that split into their own files
 * (the agent-dispatch exchange) need it without importing the whole renderer
 * registry back — the same reason run-state-context.ts is its own module.
 */
export function toolDisplayName(name: string, t?: (key: string) => string): string {
  const named = TOOL_DISPLAY_NAMES[name];
  if (named) return t ? t(named) : named;
  const stripped = name
    .replace(/^mastra_/, "")
    .replace(/^mastra_workspace_/, "")
    .replace(/^workspace_/, "")
    .trim();
  if (!stripped) return t ? t("Tool call") : "Tool call";
  return stripped
    .split("_")
    .filter(Boolean)
    .map((part) =>
      TOOL_DISPLAY_ACRONYMS.has(part.toLowerCase())
        ? part.toUpperCase()
        : part.replace(/^\w/, (char) => char.toUpperCase()),
    )
    .join(" ");
}

const TOOL_DISPLAY_ACRONYMS = new Set(["api", "csv", "html", "json", "ocr", "pdf", "r2", "sql", "url"]);

/**
 * Tools whose id doesn't split into words. The agent writing to its memory
 * reads as the brain icon's "Memory", the same as on a discussion card. Opening
 * a folder on the Mac would read "Mac Folder Open" word by word.
 */
const TOOL_DISPLAY_NAMES: Record<string, string> = {
  updateWorkingMemory: "Update memory",
  mac_folder_open: "Open the folder on the Mac",
};
