import { constants } from "node:fs";
import { lstat, open, readdir } from "node:fs/promises";
import { extname, join } from "node:path";

export type EvalArtifact = {
  path: string;
  bytes: number;
  text?: string;
  note?: string;
};
/** Only inspect the attempt's own outputs. Never follow links into other files. */
export async function collectEvalArtifacts(
  root: string,
): Promise<EvalArtifact[]> {
  const artifacts: EvalArtifact[] = [];
  let budget = 24_000;
  let visited = 0;
  async function walk(dir: string, prefix: string, depth: number) {
    if (depth > 3 || artifacts.length >= 12 || visited > 100) return;
    const info = await lstat(dir).catch(() => null);
    if (!info?.isDirectory() || info.isSymbolicLink()) return;
    for (const entry of (await readdir(dir, { withFileTypes: true })).sort(
      (a, b) => a.name.localeCompare(b.name),
    )) {
      if (++visited > 100 || artifacts.length >= 12) break;
      if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue;
      const path = join(dir, entry.name);
      const relative = `${prefix}${entry.name}`;
      if (entry.isDirectory()) {
        await walk(path, `${relative}/`, depth + 1);
        continue;
      }
      if (!entry.isFile()) continue;
      const file = await open(
        path,
        constants.O_RDONLY | constants.O_NOFOLLOW,
      ).catch(() => null);
      if (!file) continue;
      try {
        const stat = await file.stat();
        const artifact: EvalArtifact = { path: relative, bytes: stat.size };
        if (
          budget > 0 &&
          /\.(?:txt|md|csv|json|html|xml|yaml|yml|tsv|log)$/i.test(
            extname(path),
          )
        ) {
          const bytes = Buffer.alloc(Math.min(stat.size, budget, 8000));
          const read = await file.read(bytes, 0, bytes.length, 0);
          artifact.text = bytes.subarray(0, read.bytesRead).toString("utf8");
          budget -= read.bytesRead;
          if (read.bytesRead < stat.size)
            artifact.note =
              "Content truncated; remaining content was not inspected.";
        } else artifact.note = "Contents not inspected; metadata only.";
        artifacts.push(artifact);
      } finally {
        await file.close();
      }
    }
  }
  await walk(root, "", 0);
  return artifacts;
}
