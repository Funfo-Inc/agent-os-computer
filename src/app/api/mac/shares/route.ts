import type { NextRequest } from "next/server";

import {
  accountShareForSource,
  accountShareUsage,
  finishAccountShare,
  macLinkFromHeader,
  macSharingErrorResponse,
  stopAccountShare,
  type MacLink,
} from "@/lib/api/mac-sharing";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

const NO_STORE = { "Cache-Control": "no-store" } as const;

async function withLink(request: NextRequest, label: string, act: (link: MacLink) => Promise<Response>): Promise<Response> {
  try {
    const link = await macLinkFromHeader(request.headers.get("authorization"));
    if (!link) return Response.json({ error: "This Mac is not linked." }, { status: 401, headers: NO_STORE });
    return await act(link);
  } catch (error) {
    return macSharingErrorResponse(error, label);
  }
}

/** Is this file (the Mac's `source`) shared, and how much of the account's 1 GB is used. */
export async function GET(request: NextRequest): Promise<Response> {
  return withLink(request, "Could not read a share", async link => Response.json({
    publication: await accountShareForSource(link, request.nextUrl.searchParams.get("source")),
    ...(await accountShareUsage(link.userId)),
  }, { headers: NO_STORE }));
}

/** Step two: the upload arrived. Make the public link, or update its snapshot (`publicId`). */
export async function POST(request: NextRequest): Promise<Response> {
  return withLink(request, "Could not finish a share", async link => {
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    const publication = await finishAccountShare(link, {
      source: body?.source, filename: body?.filename, key: body?.key, publicId: body?.publicId,
    });
    return Response.json({ publication }, { status: body?.publicId ? 200 : 201, headers: NO_STORE });
  });
}

/** Stop sharing: the link stops at once. */
export async function DELETE(request: NextRequest): Promise<Response> {
  return withLink(request, "Could not stop a share", async link => {
    const body = await request.json().catch(() => null) as Record<string, unknown> | null;
    await stopAccountShare(link, { source: body?.source, publicId: body?.publicId });
    return Response.json({ publication: null }, { headers: NO_STORE });
  });
}
