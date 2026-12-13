import "server-only";

import { markWorkspaceRuntimeImageDeployed, upsertRuntimeImageLatest } from "@/lib/api/runtime-images";
import { runtimeExec } from "@/lib/runtime/client";

/**
 * The image a local edition runs, as recorded. The tag starts with the
 * version because other code reads the version out of the tag
 * (`imageRefSemver`): whether group replies use the turn engine, and whether
 * a specialist's minimum version is met. A tag of just `local` read as
 * "version unknown", which those checks treat as too old.
 */
const localImageRef = (version: string) => `agent-os-runtime:${version}-local`;

export type LocalVersionRecord = { ok: true; version: string } | { ok: false; error: string };

/**
 * Local edition only: ask the agent computer for its own version and write it
 * down, which is what Settings → Overview shows.
 *
 * In the cloud, the release tools record which version each agent computer
 * runs. Here the agent computer was built from a checkout, so nothing recorded
 * it. Called after every start (`/api/local/sync`) and when the agent computer
 * is created: on first launch the start comes before the agent computer
 * exists, so the start's call has nothing to record.
 */
export async function recordLocalRuntimeVersion(tenantId: string): Promise<LocalVersionRecord> {
  let version: string;
  try {
    const { stdout } = await runtimeExec(tenantId, `node -p "require('/app/package.json').version"`, {
      timeoutSeconds: 30,
    });
    version = stdout.trim();
  } catch (err) {
    return {
      ok: false,
      error: `could not read the agent computer's version: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  if (!/^\d+\.\d+\.\d+/.test(version)) {
    return { ok: false, error: `unexpected version: ${version.slice(0, 40)}` };
  }
  const image = { version, imageRef: localImageRef(version), digest: null, channel: "stable" };
  await upsertRuntimeImageLatest(image);
  await markWorkspaceRuntimeImageDeployed({ tenantId, image });
  return { ok: true, version };
}
