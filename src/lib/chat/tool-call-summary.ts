/**
 * The one-line "what is this tool call operating on" summary — extracted from
 * the generic tool card so the dispatch progress row can reuse it (the card
 * module imports the dispatch card, so importing back from there would cycle).
 * Fed either full tool args (the card) or the runtime's allowlisted
 * `step_args` subset of a dispatched teammate's call (the progress chip);
 * both shapes carry the same identifying keys.
 */

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function pickString(
  obj: Record<string, unknown>,
  ...keys: string[]
): string | null {
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return null;
}

// Which mutable fields are present in an `agent_update` arg blob. Used to
// hint *what* is being edited on the agent (e.g. "yara · instructions, tools")
// so the user can see the diff scope before expanding the card.
function collectAgentUpdateFields(p: Record<string, unknown>): string[] {
  const fields: string[] = [];
  if (typeof p.name === "string") fields.push("name");
  if (typeof p.description === "string") fields.push("description");
  if (typeof p.instructions === "string") fields.push("instructions");
  if (typeof p.model === "string") fields.push("model");
  if (Array.isArray(p.tool_names) || Array.isArray(p.toolNames)) fields.push("tools");
  if (Array.isArray(p.skill_names) || Array.isArray(p.skillNames)) fields.push("skills");
  if (Array.isArray(p.mcp_client_ids) || Array.isArray(p.mcpClientIds)) fields.push("mcp");
  if (typeof p.status === "string") fields.push("status");
  return fields;
}

// Per-tool one-line header summary. We deliberately ignore `result` here:
// most tool results are stringified JSON and showing their first line (e.g.
// the literal `{`) just adds noise to the collapsed card. Instead we surface
// the parameters that meaningfully identify what the tool is operating on.
export function toolCallSummary(name: string, parameters: unknown): string {
  if (!isPlainObject(parameters)) return "";
  const p = parameters;

  // A command row should say what is running without opening its arguments.
  const command = pickString(p, "command", "cmd");
  if (command) return command.split(/\r?\n/, 1)[0];

  // Agent admin tools — the slug is the most useful identifier.
  const slug = pickString(p, "agent_slug", "slug", "agentSlug");
  if (name === "agent_update" && slug) {
    const fields = collectAgentUpdateFields(p);
    return fields.length > 0 ? `${slug} · ${fields.join(", ")}` : slug;
  }

  // Skill tools — show scope/id pair.
  const skillId = pickString(p, "skillId", "skill_id");
  if (skillId) {
    const scope = pickString(p, "scope");
    return scope ? `${scope}/${skillId}` : skillId;
  }

  // Thread fetch and other slug-keyed admin tools.
  if (slug) {
    const threadId = pickString(p, "thread_id", "threadId");
    return threadId ? `${slug} · ${threadId}` : slug;
  }

  // Filesystem / workspace tools.
  const path = pickString(p, "path", "file_path", "filePath");
  if (path) return path;

  // Web / research tools.
  const query = pickString(p, "query", "q", "url");
  if (query) return query;

  return "";
}
