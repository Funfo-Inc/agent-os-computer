import type { Metadata } from "next";

import { MacLinkCard } from "@/components/auth/mac-link-card";
import { openMacLinkRequest } from "@/lib/api/mac-sharing";
import { formatUserCode, normalizeUserCode } from "@/lib/api/mac-sharing-helpers";
import { hasCurrentLegalAgreement } from "@/lib/auth/legal-agreement";
import { supabaseServer } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Link your Mac · Agent OS", robots: { index: false, follow: false } };

/**
 * Where Share on the Mac sends the person (`src/lib/api/mac-sharing.ts`):
 * sign in, or make a free Agent OS Cloud account with the emailed code, then
 * approve the Mac named here. The code on the page is the one the Mac shows.
 */
export default async function MacLinkPage({ searchParams }: { searchParams: Promise<{ code?: string; profile?: string }> }) {
  const params = await searchParams;
  const userCode = normalizeUserCode(params.code);
  const request = userCode ? await openMacLinkRequest(userCode).catch(() => null) : null;
  const { data: { user } } = await (await supabaseServer()).auth.getUser();
  return (
    <main className="flex min-h-svh items-center justify-center bg-background p-4 text-foreground sm:p-6">
      <MacLinkCard
        includeProfile={params.profile === "1"}
        code={request ? userCode : null}
        displayCode={request && userCode ? formatUserCode(userCode) : null}
        macName={request?.mac_name ?? null}
        email={user?.email ?? null}
        needsAgreement={user ? !hasCurrentLegalAgreement(user) : true}
      />
    </main>
  );
}
