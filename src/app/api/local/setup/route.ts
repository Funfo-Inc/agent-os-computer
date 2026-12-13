import { NextRequest, NextResponse } from "next/server";

import { POST as createAgentComputer } from "@/app/api/admin/tenants/route";
import { moduleIdFromSegment } from "@/components/shell/navigation";
import { rememberActiveWorkspaceForUser, setActiveWorkspaceCookie } from "@/lib/api/current-tenant";
import { isSupportedLocale, type Locale } from "@/lib/i18n/locales";
import { cleanComputerName, cleanPersonName, slugFromComputerName } from "@/lib/local/host-identity-values";
import { isLocalEdition, localRuntimeTarget } from "@/lib/local-edition";
import { supabaseAdmin, supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
// Creating the agent computer seeds its agents and waits for it to answer.
export const maxDuration = 800;

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** First segments of the app's own pages: an agent computer at one of them would never open. */
const OWN_PAGES = new Set(["api", "app", "auth", "embed", "invitations", "login", "p", "privacy", "terms"]);
const isAnotherPagesAddress = (slug: string) => OWN_PAGES.has(slug) || moduleIdFromSegment(slug) !== null;

/**
 * POST /api/local/setup: step 1 of a local edition's welcome (`LocalWelcome`).
 *
 * Body: `{ name, computerName, locale }`, the two boxes and the Mac's language.
 * In order:
 *
 * 1. Saves the person's name and language on the owner. The language goes
 *    first because the seeded agents are written in it when the agent computer
 *    is created, and never translated afterwards.
 * 2. Creates the one agent computer, named after the Mac, through the route
 *    the cloud's create form posts to (`POST /api/admin/tenants`), so there is
 *    one way an agent computer comes to exist. Its address is made from the
 *    name here and never changes when the name is edited later.
 * 3. Selects it.
 *
 * Safe to call twice: when the agent computer exists, this saves the two
 * names and selects it. Answers as the create route does (a stream of stages
 * when asked for one), or `{ ok: true, created: false, tenant }` when there
 * was nothing to create.
 *
 * Answers 404 outside a local edition.
 */
export async function POST(request: NextRequest): Promise<Response> {
  if (!isLocalEdition()) {
    return NextResponse.json({ error: "not found" }, { status: 404 });
  }
  const sb = await supabaseServer();
  const {
    data: { user },
  } = await sb.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401, headers: NO_STORE });
  }

  const body = (await request.json().catch(() => null)) as {
    name?: unknown;
    computerName?: unknown;
    locale?: unknown;
  } | null;
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "invalid JSON body" }, { status: 400, headers: NO_STORE });
  }
  const personName = cleanPersonName(body.name);
  if (!personName) {
    return NextResponse.json({ error: "A name is required." }, { status: 400, headers: NO_STORE });
  }
  const computerName = cleanComputerName(body.computerName);
  const savedLocale = user.user_metadata?.locale;
  const locale: Locale = isSupportedLocale(body.locale)
    ? body.locale
    : isSupportedLocale(savedLocale)
      ? savedLocale
      : "en";

  const target = localRuntimeTarget();
  if (!target) {
    return NextResponse.json(
      { error: "The local agent computer is not configured." },
      { status: 500, headers: NO_STORE },
    );
  }

  // 1. The person, before anything is created. The same fields Settings → Account writes.
  const saved = await sb.auth.updateUser({
    data: { username: personName, full_name: personName, name: personName, locale },
  });
  if (saved.error || !saved.data.user) {
    return NextResponse.json(
      { error: saved.error?.message ?? "Could not save your name." },
      { status: 502, headers: NO_STORE },
    );
  }

  const admin = supabaseAdmin();
  const existing = await admin.from("tenants").select("id, slug, name").eq("id", target.tenantId).maybeSingle();
  if (existing.error) {
    return NextResponse.json({ error: existing.error.message }, { status: 500, headers: NO_STORE });
  }

  // 3, early. The id is known before the agent computer exists (`local/up.sh`
  // made it), and a stream cannot set a cookie once it has started.
  await setActiveWorkspaceCookie(target.tenantId);

  if (existing.data) {
    // Called again, or a person who quit after creating: only the names.
    if (existing.data.name !== computerName) {
      const renamed = await admin
        .from("tenants")
        .update({ name: computerName, updated_at: new Date().toISOString() })
        .eq("id", target.tenantId);
      if (renamed.error) {
        return NextResponse.json({ error: renamed.error.message }, { status: 500, headers: NO_STORE });
      }
    }
    await rememberActiveWorkspaceForUser(user.id, target.tenantId, saved.data.user.user_metadata);
    return NextResponse.json(
      { ok: true, created: false, tenant: { id: target.tenantId, slug: existing.data.slug, name: computerName } },
      { headers: NO_STORE },
    );
  }

  // 2. The cloud's own create route, called in this request so it reads the
  // same session and the language saved above. It refuses a second agent
  // computer, rolls a failed create back, and records the selection.
  const headers = new Headers({ "Content-Type": "application/json" });
  for (const name of ["accept", "x-funfo-provision-stream"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  return createAgentComputer(
    new NextRequest(new URL("/api/admin/tenants", request.url), {
      method: "POST",
      headers,
      body: JSON.stringify({ slug: slugFromComputerName(computerName, isAnotherPagesAddress), name: computerName }),
    }),
  );
}
