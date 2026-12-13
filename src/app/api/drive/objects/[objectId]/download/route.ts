import { NextResponse, type NextRequest } from "next/server";

import { currentTenant } from "@/lib/api/current-tenant";
import { getReadableObject } from "@/lib/drive/objects";
import { browserFileUrl } from "@/lib/r2/browser-file-url";
import { presignGet } from "@/lib/r2/client";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

type Params = { params: Promise<{ objectId: string }> };

/**
 * GET /api/drive/objects/[objectId]/download
 *
 * Returns a one-hour presigned R2 URL with the original filename pinned via
 * `Content-Disposition`. Folders cannot be downloaded in v1.
 */
export async function GET(_: NextRequest, { params }: Params) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  const { objectId } = await params;
  const row = await getReadableObject(tenant.tenantId, tenant.userId, objectId);
  if (!row) {
    return NextResponse.json(
      { error: "object not found" },
      { status: 404, headers: NO_STORE },
    );
  }
  if (row.kind !== "file") {
    return NextResponse.json(
      { error: "folders are not downloadable" },
      { status: 400, headers: NO_STORE },
    );
  }
  if (row.status !== "ready" || !row.r2_key) {
    return NextResponse.json(
      { error: "object is not ready" },
      { status: 409, headers: NO_STORE },
    );
  }

  const url = browserFileUrl(await presignGet(row.r2_key, {
    expiresIn: 3600,
    downloadFilename: row.filename,
  }));

  return NextResponse.json({ url }, { headers: NO_STORE });
}
