import type { SharedSkillEntry } from "@/components/agents/types";
import { normalizeUiSlug, parseSkillMarkdown, SKILL_BUNDLE_MAX_BYTES } from "@/components/agents/utils";

export const SKILL_FILE_ACCEPT = ".md,.markdown,.txt,.skill,.zip,application/zip";

/** Both the library and agent editor use the same format detection and upload. */
export async function uploadSkillFile(
  file: File,
  apiFetch: (input: string, init?: RequestInit) => Promise<Response>,
  t: (text: string) => string,
): Promise<string> {
  if (!file.size) throw new Error(t("The selected skill file is empty."));
  if (file.size > SKILL_BUNDLE_MAX_BYTES) throw new Error(t("That file is too large (max 2 MB)."));

  // Claude's .skill packages are ZIPs. Inspect bytes before the text path so
  // renamed bundles never become binary instructions in a Markdown skill.
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  const zipSignature = head[0] === 0x50 && head[1] === 0x4b && (
    (head[2] === 0x03 && head[3] === 0x04) ||
    (head[2] === 0x05 && head[3] === 0x06) ||
    (head[2] === 0x07 && head[3] === 0x08)
  );
  const isBundle = /\.zip$/i.test(file.name) || zipSignature;
  if (!isBundle && !/\.(md|markdown|txt|skill)$/i.test(file.name)) {
    throw new Error(t("Choose a Markdown skill file, .zip, or .skill package."));
  }

  let response: Response;
  let fallbackId = "";
  if (isBundle) {
    const form = new FormData();
    // Older computers only strip .zip when falling back to the filename as
    // the skill id. Keep .skill and renamed archives compatible with them.
    const filename = file.name.replace(/\.[^.]+$/, "") + ".zip";
    form.append("file", file, filename);
    response = await apiFetch("/api/agents/skills/bundle", { method: "POST", body: form });
  } else {
    let parsed: ReturnType<typeof parseSkillMarkdown>;
    try {
      parsed = parseSkillMarkdown(await file.text());
    } catch (error) {
      throw new Error(t(error instanceof Error ? error.message : String(error)));
    }
    fallbackId = parsed.id || normalizeUiSlug(file.name.replace(/\.(md|markdown|txt|skill)$/i, ""));
    if (!fallbackId) {
      throw new Error(t("Couldn't read a skill id. Add a name to the SKILL.md frontmatter or rename the file."));
    }
    if (!parsed.instructions.trim()) throw new Error(t("The skill file has no instructions."));
    response = await apiFetch("/api/agents/skills", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ skillId: fallbackId, description: parsed.description, instructions: parsed.instructions }),
    });
  }
  const body = await response.json().catch(() => ({})) as { skill?: SharedSkillEntry; error?: string };
  if (response.status === 403) throw new Error(t("Only owners and admins can upload shared skills."));
  if (!response.ok) throw new Error(body.error || t("Couldn't upload the skill. Please try again."));
  const ref = body.skill?.path || body.skill?.id || fallbackId;
  if (!ref) throw new Error(t("Couldn't upload the skill. Please try again."));
  return ref;
}
