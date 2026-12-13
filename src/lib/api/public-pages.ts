import "server-only";

import type { CollectionColumn, DbRow, ProjectPage } from "@/components/projects/types";
import { DEFAULT_LOCALE, normalizeLocale, type Locale } from "@/lib/i18n/locales";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";

export {
  isPublishablePagePath,
  newPublicId,
  publicAssetTargets,
  publicVideoContentType,
  publicVideoTargets,
} from "./public-pages-helpers";

/**
 * Server plumbing for publicly published Project Pages (docs/public-pages.md).
 *
 * A publication row (`project_page_publications`) maps an unguessable
 * `public_id` to one Page in one Project's bundle. The anonymous `/p/<id>`
 * surface resolves the row here and reads the content from the tenant runtime
 * with the SAME runtime client the authenticated proxy uses — there is no
 * second read path on the runtime to secure.
 *
 * The public render is deliberately narrower than the member view:
 *  - Table embeds become STATIC snapshots fetched server-side at render time
 *    (first `PUBLIC_TABLE_SNAPSHOT_ROWS` rows) — no live grid, no SQL query
 *    channel, no postMessage bridge for an anonymous reader to hold.
 *  - HTML embeds render sandboxed with no data feed; only the exact files the
 *    published page embeds are servable (`publicAssetTargets`), never the
 *    bundle's whole assets tree.
 *  - Link neighborhoods (outgoing/incoming edges) are not exposed at all —
 *    they would leak the titles and paths of unpublished pages.
 */

/** Rows a public table snapshot includes. A snapshot is a view of the table,
 * not an export — past this the public page shows a "first N rows" note.
 * 500 is also the runtime's rows-page cap (`MAX_ROWS_PAGE`), so one fetch
 * fills the snapshot; raising it further needs paged fetches AND a runtime
 * image change. */
export const PUBLIC_TABLE_SNAPSHOT_ROWS = 500;

export type PagePublication = {
  id: string;
  tenant_id: string;
  project_id: string;
  path: string;
  public_id: string;
  created_by: string | null;
  created_at: string;
};

/** Resolve a `/p/<publicId>` capability to its publication row, or null. */
export async function publicationByPublicId(publicId: string): Promise<PagePublication | null> {
  // Bound the lookup input: real ids are 22-char base64url.
  if (!publicId || publicId.length > 64 || !/^[A-Za-z0-9_-]+$/.test(publicId)) return null;
  const { data, error } = await supabaseAdmin()
    .from("project_page_publications")
    .select("id, tenant_id, project_id, path, public_id, created_by, created_at")
    .eq("public_id", publicId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data as PagePublication | null) ?? null;
}

/**
 * The locale a public link's share-card copy renders in: the PUBLISHER's
 * (`user_metadata.locale`) — the one human the anonymous surface can know.
 * A missing publisher (deleted account) falls back to the product default,
 * like every other locale surface.
 */
export async function publicationOwnerLocale(pub: PagePublication): Promise<Locale> {
  if (!pub.created_by) return DEFAULT_LOCALE;
  try {
    const { data } = await supabaseAdmin().auth.admin.getUserById(pub.created_by);
    return normalizeLocale(data.user?.user_metadata?.locale);
  } catch {
    return DEFAULT_LOCALE;
  }
}

function encodePath(path: string): string {
  return path
    .split("/")
    .map((s) => encodeURIComponent(s))
    .join("/");
}

export type PublicPageResult =
  | { status: "ok"; page: ProjectPage }
  | { status: "asleep" }
  | { status: "missing" }
  | { status: "error" };

/** The part of a publication the runtime reads need — the publish route also
 * uses this shape to check a page exists before any row is written. */
export type PublicationRef = Pick<PagePublication, "tenant_id" | "project_id" | "path">;

/** Read the published Page from the tenant runtime. Anonymous views are active
 * reads (they may cold-start a slept runtime) — a published link must work
 * even when nobody from the workspace is around to wake the box. */
export async function fetchPublishedPage(pub: PublicationRef): Promise<PublicPageResult> {
  try {
    const { response } = await tenantRuntimeFetch(
      pub.tenant_id,
      `/v1/projects/${pub.project_id}/pages/${encodePath(pub.path)}`,
      { passive: false },
    );
    if (response.headers.get("X-Runtime-Asleep") === "1") return { status: "asleep" };
    if (response.status === 404) return { status: "missing" };
    if (!response.ok) return { status: "error" };
    return { status: "ok", page: (await response.json()) as ProjectPage };
  } catch {
    return { status: "error" };
  }
}

export type PublicTableSnapshot = {
  id: string;
  title: string | null;
  fields: CollectionColumn[];
  rows: DbRow[];
  /** True when the table has more rows than the snapshot carries. */
  truncated: boolean;
};

/** One Table embed as a static snapshot: definition + the first rows page.
 * A missing/deleted table degrades to `title: null` with no rows. */
export async function fetchTableSnapshot(
  pub: PublicationRef,
  tableId: string,
): Promise<PublicTableSnapshot> {
  const empty: PublicTableSnapshot = { id: tableId, title: null, fields: [], rows: [], truncated: false };
  try {
    const base = `/v1/projects/${pub.project_id}/tables/${encodeURIComponent(tableId)}`;
    const defRes = await tenantRuntimeFetch(pub.tenant_id, base, { passive: false });
    if (!defRes.response.ok) return empty;
    const def = (await defRes.response.json()) as {
      table?: { id: string; title?: string; fields?: CollectionColumn[] };
    };
    if (!def.table) return empty;
    // The runtime clamps `limit` to its page cap (= the snapshot size), so
    // "fetch one extra row" can't detect truncation. Fetch the full page and,
    // only when it comes back full, probe one row past it.
    const rowsRes = await tenantRuntimeFetch(
      pub.tenant_id,
      `${base}/rows?limit=${PUBLIC_TABLE_SNAPSHOT_ROWS}`,
      { passive: false },
    );
    const rows = rowsRes.response.ok
      ? (((await rowsRes.response.json()) as { rows?: DbRow[] }).rows ?? [])
      : [];
    let truncated = false;
    if (rows.length >= PUBLIC_TABLE_SNAPSHOT_ROWS) {
      const probe = await tenantRuntimeFetch(
        pub.tenant_id,
        `${base}/rows?limit=1&offset=${PUBLIC_TABLE_SNAPSHOT_ROWS}`,
        { passive: false },
      );
      const probeRows = probe.response.ok
        ? (((await probe.response.json()) as { rows?: DbRow[] }).rows ?? [])
        : [];
      truncated = probeRows.length > 0;
    }
    return {
      id: tableId,
      title: def.table.title ?? "",
      fields: def.table.fields ?? [],
      rows: rows.slice(0, PUBLIC_TABLE_SNAPSHOT_ROWS),
      truncated,
    };
  } catch {
    return empty;
  }
}

