/**
 * Versions for the Settings → CLI cards: what is installed on the agent
 * computer, what the vendor has published, and whether the first is behind.
 *
 * CLI installs always take the vendor's latest release (no platform pins), so
 * "latest" here is exactly what an Update installs. Kept free of server-only
 * imports so the parsing and comparison are unit-testable.
 */

/** A single coding CLI in the chat picker. An install in progress can temporarily move its binary. */
export type CodingCliVersionStatus =
  | { state: "ready"; installed: boolean; version: string | null; latest: string | null; canUpdate: boolean }
  | { state: "updating" | "asleep"; canUpdate: boolean };

/** Where a CLI's newest published version is read from. */
export type CliVersionSource =
  | { kind: "npm"; package: string }
  /** A changelog whose first `x.y.z` line is the newest release (AWS CLI v2). */
  | { kind: "changelog"; url: string }
  /**
   * A GitHub repository's latest release (GitHub CLI), read from where
   * `github.com/<repo>/releases/latest` redirects — the release page, whose
   * tag names the version. Not the REST API: that allows 60 unauthenticated
   * reads an hour per IP.
   */
  | { kind: "github"; repo: string };

/**
 * The first `x.y.z` in a CLI's `--version` output: `codex-cli 0.166.0`,
 * `2.1.312 (Claude Code)`, `aws-cli/2.39.2 Python/3.13.7 …`,
 * `@salesforce/cli/2.156.8 linux-x64 node-v22…`.
 */
export function parseCliVersion(output: string | null | undefined): string | null {
  const match = output?.match(/\b(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\b/);
  return match ? match[1] : null;
}

/** Numeric x.y.z comparison; a pre-release sorts before its release. */
export function compareCliVersions(a: string, b: string): number {
  const [coreA, preA] = a.split("-", 2);
  const [coreB, preB] = b.split("-", 2);
  const partsA = coreA.split(".").map(Number);
  const partsB = coreB.split(".").map(Number);
  for (let i = 0; i < 3; i += 1) {
    const diff = (partsA[i] ?? 0) - (partsB[i] ?? 0);
    if (diff !== 0) return diff;
  }
  if (preA && !preB) return -1;
  if (!preA && preB) return 1;
  return (preA ?? "").localeCompare(preB ?? "");
}

export function cliUpdateAvailable(installed: string | null, latest: string | null): boolean {
  return Boolean(installed && latest && compareCliVersions(latest, installed) > 0);
}

const LATEST_TTL_MS = 60 * 60_000;
const LATEST_TIMEOUT_MS = 4_000;
const latestCache = new Map<string, { version: string | null; at: number }>();

/**
 * The newest published version of a CLI, cached for an hour per server
 * instance. Null when the source can't be read; the card then shows the
 * installed version without an update offer.
 */
export async function fetchLatestCliVersion(
  source: CliVersionSource,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  const cacheKey =
    source.kind === "npm"
      ? `npm:${source.package}`
      : source.kind === "github"
        ? `github:${source.repo}`
        : `changelog:${source.url}`;
  const cached = latestCache.get(cacheKey);
  if (cached && Date.now() - cached.at < LATEST_TTL_MS) return cached.version;
  let version: string | null = null;
  try {
    const signal = AbortSignal.timeout(LATEST_TIMEOUT_MS);
    if (source.kind === "npm") {
      const res = await fetchImpl(
        `https://registry.npmjs.org/${source.package.replace("/", "%2F")}/latest`,
        { signal, headers: { accept: "application/json" } },
      );
      if (res.ok) {
        const body = (await res.json()) as { version?: unknown };
        version = typeof body.version === "string" ? parseCliVersion(body.version) : null;
      }
    } else if (source.kind === "github") {
      const res = await fetchImpl(`https://github.com/${source.repo}/releases/latest`, {
        signal,
        redirect: "manual",
      });
      version = githubReleaseVersion(res.headers.get("location"));
    } else {
      // The first release heading sits within the first few hundred bytes;
      // don't download the whole changelog.
      const res = await fetchImpl(source.url, { signal, headers: { range: "bytes=0-2047" } });
      if (res.ok) version = firstChangelogVersion(await res.text());
    }
  } catch {
    version = null;
  }
  // Cache misses too, briefly, so a registry outage doesn't add a timeout to
  // every page load.
  latestCache.set(cacheKey, { version, at: version ? Date.now() : Date.now() - LATEST_TTL_MS + 5 * 60_000 });
  return version;
}

/** The first line of a changelog that is only a version number. */
export function firstChangelogVersion(text: string): string | null {
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (/^\d+\.\d+\.\d+$/.test(trimmed)) return trimmed;
  }
  return null;
}

/** The version in a GitHub release URL: `…/releases/tag/v2.103.3` → `2.103.3`. */
export function githubReleaseVersion(location: string | null): string | null {
  const tag = location?.match(/\/releases\/tag\/([^/?#]+)/)?.[1];
  // `v2.103.3` has no word boundary before the 2, so drop the `v` first.
  return tag ? parseCliVersion(decodeURIComponent(tag).replace(/^v/i, "")) : null;
}
