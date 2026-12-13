import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

export type VersionEditor = {
  kind: "user" | "agent" | "system";
  id?: string;
  name?: string;
};

/** Only the authenticated gateway and runtime tools supply attribution. */
export function parseVersionEditor(value: unknown): VersionEditor | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (row.kind === "system") return { kind: "system" };
  if (row.kind !== "user" && row.kind !== "agent") return null;
  if (typeof row.id !== "string" || !row.id.trim() || row.id.length > 200)
    return null;
  return {
    kind: row.kind,
    id: row.id,
    ...(typeof row.name === "string" && row.name.trim()
      ? { name: row.name.trim().slice(0, 200) }
      : {}),
  };
}

function directory(root: string, slug: string) {
  return join(
    root,
    "data",
    "agent-version-editors",
    Buffer.from(slug).toString("base64url"),
  );
}

/**
 * Mastra's immutable version schema has no per-version author field. Keep
 * attribution beside it on the same durable volume, keyed by version ID,
 * without changing Mastra's schema or overloading the human change message.
 */
export async function recordVersionEditor(
  root: string,
  slug: string,
  versionId: string,
  editor: VersionEditor,
) {
  const dir = directory(root, slug);
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, `${Buffer.from(versionId).toString("base64url")}.json`),
    JSON.stringify(editor),
    {
      encoding: "utf8",
      mode: 0o600,
      flag: "wx",
    },
  );
}

export async function readVersionEditor(
  root: string,
  slug: string,
  versionId: string,
): Promise<VersionEditor | null> {
  try {
    const json = await readFile(
      join(
        directory(root, slug),
        `${Buffer.from(versionId).toString("base64url")}.json`,
      ),
      "utf8",
    );
    return parseVersionEditor(JSON.parse(json));
  } catch (error) {
    if (
      (error as NodeJS.ErrnoException).code === "ENOENT" ||
      error instanceof SyntaxError
    )
      return null;
    throw error;
  }
}

/** Stable object comparison; key order is not a configuration change. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

export function changedSnapshotFields(
  snapshot: object,
  previous: object | null,
): string[] {
  return Object.keys(snapshot).filter(
    (key) =>
      !previous ||
      canonical((snapshot as Record<string, unknown>)[key]) !==
        canonical((previous as Record<string, unknown>)[key]),
  );
}

export async function removeVersionEditors(root: string, slug: string) {
  await rm(directory(root, slug), { recursive: true, force: true });
}
