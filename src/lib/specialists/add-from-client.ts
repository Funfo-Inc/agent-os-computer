import { readToolInstallResult, requestToolInstall } from "@/lib/api/runtime-tool-install-client";
import type { SpecialistTemplate } from "./types";

/** Add the signed-in person's instance, installing its tools when the template requires them. */
export async function addSpecialist(
  apiFetch: typeof fetch,
  template: Pick<SpecialistTemplate, "slug" | "provision">,
  onStage?: (stage: string) => void,
): Promise<void> {
  const { provision } = template;
  const res = provision.kind === "cli"
    ? await requestToolInstall(apiFetch, provision.toolKey, { createAgent: true })
    : await apiFetch(`/api/agents/specialists/${encodeURIComponent(template.slug)}/add`, { method: "POST" });
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new Error(data?.error ?? `HTTP ${res.status}`);
  }
  if (provision.kind === "cli") {
    if (!res.body) throw new Error("Missing install result");
    const result = await readToolInstallResult(res.body, onStage);
    if (!result.ok) throw new Error(result.error);
  }
}
