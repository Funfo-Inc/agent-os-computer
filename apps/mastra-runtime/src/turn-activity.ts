/** Bounded, redacted action details for members reading a shared discussion.
 * Never store model reasoning, credentials or tool implementation metadata. */
/** `detail` is a working step's live line: how far a teammate it handed work to has got. */
export type TurnActivity = { id: string; tool: string; label: string; status: "working" | "done" | "failed"; input?: string; result?: string; detail?: string };
const SECRET_KEY = /password|secret|token|authorization|cookie|api.?key|credential|private.?key|refresh/i;
// A memory write shows as a step, but never what was written: its input is the
// agent's whole memory document, and the card is read by everyone in the
// conversation (a Lark DM's card too).
const PRIVATE_TOOL = /^x_|^linkedin_|^youtube_|^tiktok_|^mf_expense_|^updateWorkingMemory$|secret|keychain|credential|auth|login|signin|execute|shell|terminal|browser|read_file|write_file|grep|file_stat|workspace_search|workspace_versions/i;

export function activityPreview(value: unknown, tool: string, max = 800): string | undefined {
  if (value == null || PRIVATE_TOOL.test(tool)) return undefined;
  const redact = (item: unknown, depth: number): unknown => {
    if (depth > 3) return "…";
    if (typeof item === "string") return item
      .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
      .replace(/(?:sk-|ghp_|github_pat_)[A-Za-z0-9_-]+/g, "[redacted]")
      .replace(/((?:password|secret|token|api[_-]?key|authorization)["']?\s*[:=]\s*["']?)[^\s"',;&}]+/gi, "$1[redacted]")
      .replace(/https?:\/\/[^\s"<>]+/g, raw => { try { const url = new URL(raw); url.username = ""; url.password = ""; for (const key of url.searchParams.keys()) if (SECRET_KEY.test(key)) url.searchParams.set(key, "[redacted]"); return url.toString(); } catch { return raw; } })
      .slice(0, max);
    if (Array.isArray(item)) return item.slice(0, 8).map(entry => redact(entry, depth + 1));
    if (item && typeof item === "object") return Object.fromEntries(Object.entries(item).slice(0, 20).map(([key, entry]) => [key, SECRET_KEY.test(key) ? "[redacted]" : redact(entry, depth + 1)]));
    return item;
  };
  try { const clean = redact(value, 0); const text = typeof clean === "string" ? clean : JSON.stringify(clean, null, 2); return text.length > max ? `${text.slice(0, max)}…` : text; } catch { return undefined; }
}

export function activityForCard(steps: readonly TurnActivity[]): TurnActivity[] {
  return steps.slice(-24).map(({ id, tool, label, status, input, result, detail }) => ({ id, tool, label, status, ...(input ? { input } : {}), ...(result ? { result } : {}), ...(detail && status === "working" ? { detail } : {}) }));
}
