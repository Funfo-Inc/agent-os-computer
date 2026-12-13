import { NextResponse, type NextRequest } from "next/server";

import { publicFileById } from "@/lib/api/public-files";
import { sendShareReportAlert } from "@/lib/api/share-report-alert";
import { servesPublicFileKind } from "@/lib/api/share-origin";
import { supabaseAdmin } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;
/** Enough for a real problem to be heard, too few to fill the table from one link. */
const REPORTS_PER_FILE_PER_DAY = 20;

/**
 * "Report this file" on a public shared file. Anyone may report; the reason
 * is kept for us (`file_share_reports`), the first report of a file in a day
 * is emailed to us (`ALERT_EMAIL_TO`), and `scripts/share-reports.mts` stops
 * the link when it breaks the Terms. Nothing about the reporter is kept.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ publicId: string }> }): Promise<Response> {
  const { publicId } = await params;
  const body = await request.json().catch(() => null) as { reason?: unknown } | null;
  const reason = typeof body?.reason === "string" ? body.reason.trim().slice(0, 2000) : "";
  if (!reason) return NextResponse.json({ error: "Say what is wrong with this file." }, { status: 400, headers: NO_STORE });
  try {
    const file = await publicFileById(publicId);
    if (!file || !servesPublicFileKind(file.kind, request.headers.get("host"))) {
      return NextResponse.json({ error: "Not found" }, { status: 404, headers: NO_STORE });
    }
    const admin = supabaseAdmin();
    const since = new Date(Date.now() - 24 * 3600_000).toISOString();
    const { count, error: countError } = await admin.from("file_share_reports")
      .select("id", { count: "exact", head: true }).eq("public_id", publicId).gt("created_at", since);
    if (countError) throw countError;
    // Past the ceiling the file already has our attention: say thanks all the same.
    if ((count ?? 0) >= REPORTS_PER_FILE_PER_DAY) return NextResponse.json({ ok: true }, { headers: NO_STORE });
    const { error } = await admin.from("file_share_reports").insert({ public_id: publicId, reason });
    if (error) throw error;
    console.warn("[file-share-report] New report", { publicId });
    if ((count ?? 0) === 0) {
      const alert = await sendShareReportAlert({
        publicId, filename: file.filename, kind: file.kind, reason,
        pageUrl: `${request.nextUrl.origin}/p/files/${encodeURIComponent(publicId)}`,
      });
      if (!alert.sent) console.warn("[file-share-report] Report email not sent", { publicId, reason: alert.reason });
    }
    return NextResponse.json({ ok: true }, { status: 201, headers: NO_STORE });
  } catch (error) {
    console.error("[file-share-report] Could not save a report", error);
    return NextResponse.json({ error: "Could not send the report. Please try again." }, { status: 503, headers: NO_STORE });
  }
}
