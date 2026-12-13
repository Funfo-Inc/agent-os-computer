import type { RuntimeImageRow } from "@/lib/supabase/types";

/**
 * A published per-tenant runtime image. Mirrors the retired tarball
 * `RuntimeArtifactInput` but identifies the runtime by its registry image
 * (`image_ref` like `ghcr.io/org/mastra-runtime:<tag>`) plus an optional
 * resolved `digest` captured at push time.
 */
export type RuntimeImageInput = {
  version: string;
  imageRef: string;
  digest?: string | null;
  gitSha?: string | null;
  channel?: string;
};

/**
 * Canonical compare key for an image ref. The cloud host reports a service's image
 * WITHOUT the registry host (e.g. `<org>/mastra-runtime:tag`), while we
 * register/stamp the fully-qualified ref (`ghcr.io/<org>/mastra-runtime:tag`).
 * Stripping the registry host lets the two compare equal so "update available"
 * doesn't stick on after a tenant is already running the latest image.
 *
 * A leading path segment is treated as a registry host when it contains a `.`
 * (ghcr.io), a `:` (host:port), or is exactly `localhost` — matching Docker's
 * own reference-host detection.
 */
export function normalizeImageRef(ref: string | null | undefined): string {
  if (!ref) return "";
  const firstSlash = ref.indexOf("/");
  if (firstSlash === -1) return ref;
  const head = ref.slice(0, firstSlash);
  const isHost = head.includes(".") || head.includes(":") || head === "localhost";
  return isHost ? ref.slice(firstSlash + 1) : ref;
}

export function imageRefsMatch(a: string | null | undefined, b: string | null | undefined): boolean {
  return normalizeImageRef(a) === normalizeImageRef(b) && normalizeImageRef(a) !== "";
}

/**
 * Stable release or immutable release-SHA tag; a commit hash isn't a prerelease.
 * Neither is `-local`: that is how a local edition names the copy of a release
 * it runs on the person's own computer (src/lib/local/record-version.ts), so
 * `0.288.0-local` is release 0.288.0 and gets its notes.
 */
export function runtimeImageVersion(ref: string | null | undefined): string | null {
  const tagged = ref?.replace(/@sha256:[a-f0-9]{64}$/i, "");
  return tagged?.match(/(?:^|:)(\d+\.\d+\.\d+)(?:-(?:[a-f0-9]{7,40}|local))?$/i)?.[1] ?? null;
}

/** Unknown/legacy image names have no version ordering we can safely infer. */
export function isRuntimeImageDowngrade(
  currentRef: string | null | undefined,
  targetRef: string | null | undefined,
): boolean {
  const current = runtimeImageVersion(currentRef)?.split(".").map(Number);
  const target = runtimeImageVersion(targetRef)?.split(".").map(Number);
  if (!current || !target) return false;
  for (let index = 0; index < 3; index++) {
    if (current[index] !== target[index]) return current[index] > target[index];
  }
  return false;
}

export function runtimeImageUpdateAvailable(
  currentRef: string | null | undefined,
  targetRef: string | null | undefined,
): boolean {
  // Keep replacements at the same version and recovery from unknown legacy
  // images possible. Only a provably older release is excluded here.
  return Boolean(targetRef && !imageRefsMatch(currentRef, targetRef) && !isRuntimeImageDowngrade(currentRef, targetRef));
}

export function imageRowToInput(row: RuntimeImageRow): RuntimeImageInput {
  return {
    version: row.version,
    imageRef: row.image_ref,
    digest: row.digest,
    gitSha: row.git_sha,
    channel: row.channel,
  };
}
