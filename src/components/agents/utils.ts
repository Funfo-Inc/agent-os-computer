export const SKILL_BUNDLE_MAX_BYTES = 2 * 1024 * 1024;

export function stripCommunicationRulesFromWorkflow(
  instructions: string,
  communicationRules: string,
): string {
  const trimmedInstructions = instructions.trimStart();
  const trimmedCommunicationRules = communicationRules.trim();
  if (!trimmedCommunicationRules) return instructions;
  if (!trimmedInstructions.startsWith(trimmedCommunicationRules)) return instructions;
  return trimmedInstructions.slice(trimmedCommunicationRules.length).replace(/^\s+/, "");
}

export function normalizeUiSlug(value: string): string {
  const slug = value.trim().toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  return /^[a-z0-9](?:[a-z0-9-]{0,63}[a-z0-9])?$/.test(slug) ? slug : "";
}

export function skillIdFromRef(value: string): string {
  return value
    .trim()
    .replace(/^shared\/skills\//, "")
    .replace(/^skills\//, "")
    .replace(/\/SKILL\.md$/i, "");
}

export function parseSkillMarkdown(raw: string): {
  id: string;
  description: string;
  instructions: string;
} {
  const text = raw.replace(/^\uFEFF/, "");
  if (!text.trim()) throw new Error("The selected skill file is empty.");
  // Guard against binary content reaching the text path (e.g. a `.zip` renamed
  // to `.skill`/`.md`): the ZIP magic decodes to "PK\x03\x04", and a NUL byte
  // never appears in a real SKILL.md. Refuse rather than create a corrupt skill
  // whose "instructions" are raw zip bytes.
  if (text.startsWith("PK\u0003\u0004") || text.slice(0, 2000).includes("\u0000")) {
    throw new Error(
      "This looks like a binary or .zip file, not a SKILL.md. Drop the .zip bundle itself (it'll be unpacked) or a plain-text SKILL.md.",
    );
  }
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  if (!frontmatter) {
    return {
      id: "",
      description: "",
      instructions: text.trim(),
    };
  }
  const metadata = parseSimpleYamlFrontmatter(frontmatter[1] ?? "");
  return {
    id: normalizeUiSlug(metadata.name ?? ""),
    description: metadata.description ?? "",
    instructions: text.slice(frontmatter[0].length).trim(),
  };
}

function parseSimpleYamlFrontmatter(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  const lines = raw.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const match = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (!match) continue;
    const key = match[1]!;
    let value = (match[2] ?? "").trim();
    if (value === ">-" || value === ">" || value === "|-" || value === "|") {
      const block: string[] = [];
      for (index += 1; index < lines.length; index += 1) {
        const next = lines[index] ?? "";
        if (/^\S/.test(next)) {
          index -= 1;
          break;
        }
        block.push(next.replace(/^\s{2}/, ""));
      }
      value = block.join(value.startsWith("|") ? "\n" : " ").trim();
    }
    out[key] = value.replace(/^["']|["']$/g, "");
  }
  return out;
}

export function splitShellishList(value: string): string[] {
  return value
    .split(/\s+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function parseEnvLines(value: string): Record<string, string> | undefined {
  const entries = value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const idx = line.indexOf("=");
      if (idx === -1) return null;
      const key = line.slice(0, idx).trim();
      const val = line.slice(idx + 1).trim();
      return key && val ? ([key, val] as const) : null;
    })
    .filter((entry): entry is readonly [string, string] => Boolean(entry));
  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}

export function formatAgentVersionTime(value: string | null | undefined): string {
  if (!value) return "Saved recently";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString();
}

export function formatAgentVersionRelative(
  value: string | null | undefined,
  t?: (key: string, values?: Record<string, string | number>) => string,
): string {
  const translate = t ?? ((key: string) => key);
  if (!value) return translate("recently");
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const diff = Date.now() - date.getTime();
  if (diff < 0) return date.toLocaleString();
  if (diff < 60_000) return translate("just now");
  if (diff < 3_600_000) {
    const minutes = Math.max(1, Math.floor(diff / 60_000));
    return translate("{n}m ago", { n: minutes });
  }
  if (diff < 86_400_000) {
    const hours = Math.floor(diff / 3_600_000);
    return translate("{n}h ago", { n: hours });
  }
  if (diff < 7 * 86_400_000) {
    const days = Math.floor(diff / 86_400_000);
    return translate("{n}d ago", { n: days });
  }
  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function splitConfigList(value: string): string[] {
  return value
    .split(/[\n,]/)
    .map((item) => item.trim())
    .filter(Boolean);
}
