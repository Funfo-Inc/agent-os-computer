import { authorizeClient } from "@/lib/client-api/auth";
import { clientApiError, clientApiFailure } from "@/lib/client-api/errors";
import { ownOrigins } from "@/lib/client-api/events";
import { clientFileHeaders } from "@/lib/client-api/file-rules";
import { clientFileDownload } from "@/lib/client-api/files";
import { readObjectResponse } from "@/lib/r2/client";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const runtime = "nodejs";
export const maxDuration = 60;

type Params = { params: Promise<{ file: string }> };

/**
 * The bytes of a file an agent put under a reply (docs/client-api.md): the
 * `url` of an entry in a reply's `files`. It takes the client's key like
 * every other call, and answers only for a file under a reply in one of that
 * client's own conversations. The client's server downloads it and keeps it;
 * the address is never one to hand to a person.
 *
 * The bytes are passed through, not redirected to: a redirect would send a
 * client that forwards its `Authorization` header on to our storage.
 */
export async function GET(request: Request, { params }: Params) {
  try {
    const authorized = await authorizeClient(request);
    if (!authorized.ok) return authorized.response;
    const file = await clientFileDownload(authorized.admin, authorized.auth, (await params).file, ownOrigins());
    if (!file) return clientApiError(404, "file_not_found", "No such file, or it is no longer kept.");
    const stored = await readObjectResponse(file.key, "GET", null);
    if (!stored.ok || !stored.body) {
      await stored.body?.cancel().catch(() => undefined);
      return clientApiError(404, "file_not_found", "No such file, or it is no longer kept.");
    }
    return new Response(stored.body, { status: 200, headers: clientFileHeaders(file, stored.headers.get("content-length")) });
  } catch (error) {
    return clientApiFailure("GET file", error);
  }
}
