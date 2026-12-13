import { NextResponse, type NextRequest } from "next/server";
import { Zip, ZipPassThrough } from "fflate";

import { currentTenant } from "@/lib/api/current-tenant";
import { getReadableObject } from "@/lib/drive/objects";
import { getObject } from "@/lib/r2/client";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;
// Upper bound on files per archive — keeps a single request from fanning out to
// an unbounded number of R2 reads. Well above any realistic selection.
const MAX_FILES = 500;

type ZipEntry = { key: string; name: string };

/**
 * POST /api/drive/objects/download-zip
 *
 * Body: `{ objectIds: string[] }`. Streams the requested files back as a single
 * `.zip`. Each id is authorized individually via `getReadableObject` (so a
 * caller can include only their own files or explicitly shared ones). Non-file, not-ready, or unreadable ids are
 * skipped; an entirely empty result is a 404. Files are stored (not deflated):
 * drive content is overwhelmingly already-compressed (PDF/xlsx/images), so
 * deflate would burn CPU for ~no size win.
 */
export async function POST(req: NextRequest) {
  const tenant = await currentTenant();
  if (!tenant.ok) {
    return NextResponse.json(
      { error: tenant.error },
      { status: tenant.status, headers: NO_STORE },
    );
  }

  let objectIds: string[];
  try {
    const body = (await req.json()) as { objectIds?: unknown };
    objectIds = Array.isArray(body.objectIds)
      ? body.objectIds.filter((id): id is string => typeof id === "string")
      : [];
  } catch {
    return NextResponse.json(
      { error: "invalid request body" },
      { status: 400, headers: NO_STORE },
    );
  }
  objectIds = Array.from(new Set(objectIds)).slice(0, MAX_FILES);
  if (objectIds.length === 0) {
    return NextResponse.json(
      { error: "no objects requested" },
      { status: 400, headers: NO_STORE },
    );
  }

  const entries: ZipEntry[] = [];
  for (const objectId of objectIds) {
    const row = await getReadableObject(tenant.tenantId, tenant.userId, objectId);
    if (!row || row.kind !== "file" || row.status !== "ready" || !row.r2_key) {
      continue;
    }
    entries.push({ key: row.r2_key, name: row.filename });
  }
  if (entries.length === 0) {
    return NextResponse.json(
      { error: "no downloadable files" },
      { status: 404, headers: NO_STORE },
    );
  }

  // Two files in different folders can share a filename; a zip with duplicate
  // entry names is malformed, so suffix repeats as "name (1).ext".
  const seen = new Map<string, number>();
  for (const entry of entries) {
    const lower = entry.name.toLowerCase();
    const count = seen.get(lower) ?? 0;
    seen.set(lower, count + 1);
    if (count > 0) {
      const dot = entry.name.lastIndexOf(".");
      entry.name =
        dot > 0
          ? `${entry.name.slice(0, dot)} (${count})${entry.name.slice(dot)}`
          : `${entry.name} (${count})`;
    }
  }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const zip = new Zip((err, chunk, final) => {
        if (err) {
          controller.error(err);
          return;
        }
        controller.enqueue(chunk);
        if (final) controller.close();
      });
      // Stream each file's bytes into its zip entry sequentially. Errors abort
      // the whole stream — a truncated archive must not look complete.
      void (async () => {
        try {
          for (const entry of entries) {
            const file = new ZipPassThrough(entry.name);
            zip.add(file);
            const res = await getObject(entry.key);
            const reader = res.body?.getReader();
            if (reader) {
              for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                if (value) file.push(value, false);
              }
            }
            file.push(new Uint8Array(0), true);
          }
          zip.end();
        } catch (err) {
          controller.error(err);
        }
      })();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="drive-${entries.length}-files.zip"`,
      "Cache-Control": "no-store",
    },
  });
}
