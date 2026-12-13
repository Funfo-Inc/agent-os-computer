import { after, NextResponse } from "next/server";

import { planSpecialistAutoEnable } from "@/lib/api/codex-specialist-auto-enable";
import { NO_STORE_HEADERS, jsonError, requireTenantMember } from "@/lib/api/tenant-route-guard";
import { normalizeLocale } from "@/lib/i18n/locales";
import { isLocalEdition } from "@/lib/local-edition";
import { localProviders } from "@/lib/local/providers";
import {
  ADA_TEMPLATE_SLUG,
  CODY_TEMPLATE_SLUG,
  macCallsForAda,
  macCallsForCody,
  type StarterSpecialistAnswer,
} from "@/lib/local/starter-specialists";
import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// The answer is quick; the install it starts runs after it, in `after()`.
export const maxDuration = 300;

/**
 * POST: local edition only. Adds the specialists this Mac calls for, and says
 * what it did. The welcome asks once, when its model step opens
 * (`ModelStep`), so its last screen can introduce them.
 *
 * Two today: Claude Code Cody, when the Mac has the Claude Code CLI
 * (`macCallsForCody`), and Codex Ada, when the Mac's Codex is signed in to a
 * ChatGPT plan (`macCallsForAda`). Each is added the way Talent adds it,
 * through the tool install, so there is one way a specialist comes to exist.
 * The two installs are claimed apart and run side by side. Safe to call
 * again: an agent that is there answers `already`, an install under way
 * answers `skipped`.
 *
 * 200: `{ cody: StarterSpecialistAnswer, ada: StarterSpecialistAnswer }`.
 * Answers 404 anywhere but a local edition. Owners and admins only, like the
 * route that reads the tools.
 */
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ tenantId: string }> },
) {
  if (!isLocalEdition()) return jsonError("not found", 404);
  const { tenantId } = await params;
  const guard = await requireTenantMember(tenantId, "admin");
  if (!guard.ok) return guard.response;

  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) return jsonError("unauthenticated", 401);
  const locale = normalizeLocale(user.user_metadata?.locale);

  /** Start one starter's install after the response, and say what was decided. */
  const add = async (templateSlug: string): Promise<StarterSpecialistAnswer> => {
    const plan = await planSpecialistAutoEnable({ templateSlug, tenantId, userId: user.id, locale });
    if (plan.run) after(plan.run);
    return plan.result;
  };
  const failed = (err: unknown): StarterSpecialistAnswer => ({
    status: "failed",
    error: err instanceof Error ? err.message : String(err),
  });

  let cody: StarterSpecialistAnswer;
  let ada: StarterSpecialistAnswer;
  try {
    const providers = await localProviders();
    // One failing does not keep the other from being added.
    [cody, ada] = await Promise.all([
      macCallsForCody(providers.claudeCode)
        ? add(CODY_TEMPLATE_SLUG).catch(failed)
        : ({ status: "skipped", reason: "no-claude-code" } as const),
      macCallsForAda(providers.codex)
        ? add(ADA_TEMPLATE_SLUG).catch(failed)
        : ({ status: "skipped", reason: "no-chatgpt-plan" } as const),
    ]);
  } catch (err) {
    cody = ada = failed(err);
  }
  return NextResponse.json({ cody, ada }, { headers: NO_STORE_HEADERS });
}
