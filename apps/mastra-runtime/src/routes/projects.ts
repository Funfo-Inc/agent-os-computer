/**
 * Runtime HTTP surface for Projects (docs/architecture/projects.md §10.6).
 *
 * These routes are the runtime half of the control-plane proxy: the browser
 * never talks to the runtime directly — reads go browser → control-plane route
 * (which checks `currentTenant()` + Project membership) → `tenantRuntimeFetch`
 * → here. So these handlers trust the gateway-authenticated caller and take an
 * explicit `:id`; membership is enforced upstream (§5), not re-checked here.
 *
 * Versioned under `/v1/projects/...` so a control plane newer than a tenant's
 * runtime image gets a clean 404 it can render as "workspace update pending"
 * rather than a hard error (§10.6). Read path + reindex for Phase 1; the write
 * routes (PUT page / POST row) land with the contribution write path.
 */

import type { HonoBindings, HonoVariables } from "@mastra/hono";
import type { Hono } from "hono";

import type { PageVersion } from "../projects/history.js";
import { hasSearchFilters } from "../projects/search.js";
import {
  getProjectIndexStore,
  MAX_PROJECT_ASSET_BYTES,
  ProjectWriteConflictError,
} from "../projects/store.js";
import { getProjectTablesStore, type TableField, type TableRow } from "../projects/tables.js";

type RuntimeApp = Hono<{ Bindings: HonoBindings; Variables: HonoVariables }>;

function parsePositiveInt(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

export function registerProjectRoutes(
  app: RuntimeApp,
  input: { root: string; onMembershipSynced?: () => Promise<void> },
): void {
  const store = getProjectIndexStore(input.root);
  const tables = getProjectTablesStore(input.root);

  const asError = (err: unknown) =>
    ({ error: err instanceof Error ? err.message : "request failed" }) as const;

  // Control-plane setup checks before mutating: older images return 404,
  // rather than silently ignoring an idempotency option and creating copies.
  app.get("/v1/projects/:id/capabilities", (c) => c.json({
    idempotent_table_create: true,
    create_only_assets: true,
  }));

  function parseFieldsInput(value: unknown): TableField[] | undefined {
    if (!Array.isArray(value)) return undefined;
    const fields = value.filter(
      (f): f is TableField =>
        Boolean(f) &&
        typeof f === "object" &&
        typeof (f as TableField).name === "string" &&
        typeof (f as TableField).type === "string",
    );
    return fields.length > 0 ? fields : undefined;
  }

  // Search within one Project (§10.6: GET .../search?q=), optionally
  // constrained by ?type= / ?tags= (comma-separated, all required) /
  // ?date_from= / ?date_to= (inclusive YYYY-MM-DD over frontmatter `date`).
  // Filters without a query return a structured listing, newest first.
  app.get("/v1/projects/:id/search", async (c) => {
    const projectId = c.req.param("id");
    const query = c.req.query("q") ?? c.req.query("query") ?? "";
    const tags = (c.req.query("tags") ?? "")
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    const filters = {
      type: c.req.query("type")?.trim() || undefined,
      tags: tags.length > 0 ? tags : undefined,
      dateFrom: c.req.query("date_from")?.trim() || undefined,
      dateTo: c.req.query("date_to")?.trim() || undefined,
    };
    if (!query.trim() && !hasSearchFilters(filters)) {
      return c.json({ error: "missing query (?q=) or filters" }, 400);
    }
    const { hits } = c.req.query("details") === "1" && query.trim() && !hasSearchFilters(filters)
      ? await store.searchUiIn(projectId, query.trim(), parsePositiveInt(c.req.query("limit")), c.req.query("kind"))
      : await store.searchIn([projectId], {
      query: query.trim() || undefined,
      limit: parsePositiveInt(c.req.query("limit")),
      filters,
    });
    return c.json({
      results: hits.map((h) => ({
        project_id: h.projectId,
        path: h.path,
        title: h.title,
        type: h.type,
        score: h.score,
        snippet: h.snippet,
        context: h.context,
      })),
    });
  });

  // Page/Table tree for the left rail (§10.6: GET .../tree). `tables` are the
  // SQLite-backed database Tables (projects/tables.ts) — they live outside the
  // OKF bundle, so the file walk can't see them.
  app.get("/v1/projects/:id/tree", async (c) => {
    const projectId = c.req.param("id");
    const [{ entries }, dbTables] = await Promise.all([
      store.tree(projectId),
      tables.listTablesIn(projectId).catch(() => []),
    ]);
    return c.json({
      project_id: projectId,
      entries,
      tables: dbTables.map((t) => ({
        id: t.id,
        title: t.title,
        row_count: t.rowCount ?? 0,
        created_at: t.createdAt,
        created_by: t.createdBy,
        created_by_kind: t.createdByKind,
        updated_at: t.lastChangedAt ?? t.updatedAt,
      })),
    });
  });

  // Read one Page or Table row by path, with its links (§10.6: GET .../pages/*path).
  app.get("/v1/projects/:id/pages/:path{.+}", async (c) => {
    const doc = await store.readIn(c.req.param("id"), c.req.param("path"));
    if (!doc) return c.json({ error: "not found" }, 404);
    return c.json({
      project_id: doc.projectId,
      path: doc.path,
      type: doc.type,
      title: doc.title,
      hash: doc.hash,
      frontmatter: doc.frontmatter,
      body: doc.body,
      ...(doc.sheets ? { sheets: doc.sheets } : {}),
      outgoing: doc.outgoing,
      incoming: doc.incoming,
    });
  });

  // Create/update a Page (§10.6: PUT .../pages/*path → project_upsert). The
  // control plane already checked the human's contributor role (§5); `actor` is
  // the acting user, threaded through for the activity feed. `actor_kind:
  // "agent"` is for control-plane writes made on an agent's behalf (the intro
  // page `project_manage` scaffolds on create), so the feed credits the agent, not a user.
  app.put("/v1/projects/:id/pages/:path{.+}", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      frontmatter?: unknown;
      body?: unknown;
      expected_hash?: unknown;
      actor?: unknown;
      actor_kind?: unknown;
    };
    if (typeof body.frontmatter !== "object" || body.frontmatter === null || Array.isArray(body.frontmatter)) {
      return c.json({ error: "frontmatter object required" }, 400);
    }
    if (typeof body.body !== "string") return c.json({ error: "body (string) required" }, 400);
    try {
      const result = await store.upsertPageIn(c.req.param("id"), {
        path: c.req.param("path"),
        frontmatter: body.frontmatter as Record<string, unknown>,
        body: body.body,
        expectedHash: body.expected_hash === undefined ? undefined : (body.expected_hash as string | null),
        actor: typeof body.actor === "string" ? body.actor : "user",
        actorKind: body.actor_kind === "agent" ? "agent" : "user",
      });
      return c.json(result);
    } catch (err) {
      if (err instanceof ProjectWriteConflictError) {
        return c.json({ error: err.message, current_hash: err.currentHash }, 409);
      }
      return c.json({ error: err instanceof Error ? err.message : "write failed" }, 400);
    }
  });

  // Delete a Page/row file. The control plane already checked the human's
  // contributor role (§5); reserved files are rejected by the store.
  app.delete("/v1/projects/:id/pages/:path{.+}", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { actor?: unknown };
    try {
      await store.deletePageIn(c.req.param("id"), {
        path: c.req.param("path"),
        actor: typeof body.actor === "string" ? body.actor : "user",
        actorKind: "user",
      });
      return c.json({ ok: true, path: c.req.param("path") });
    } catch (err) {
      return c.json(asError(err), 400);
    }
  });

  // ── Page history (docs/project-page-history.md) ────────────────────────────
  // Every save is a git commit with its author; these read it back. The list
  // never 404s (an unknown page simply has no versions), so a 404 here means a
  // runtime image from before history — the control plane renders that as
  // "update pending".

  const versionJson = (v: PageVersion) => ({
    rev: v.rev,
    actor: v.actor,
    actor_kind: v.actorKind,
    verb: v.verb,
    started_at: v.startedAt,
    at: v.at,
    additions: v.additions,
    deletions: v.deletions,
    ...(v.restoredFrom ? { restored_from: v.restoredFrom } : {}),
  });

  app.get("/v1/projects/:id/page-history/:path{.+}", async (c) => {
    const versions = await store.pageHistoryIn(c.req.param("id"), c.req.param("path"), {
      limit: parsePositiveInt(c.req.query("limit")),
      skip: Number.parseInt(c.req.query("skip") ?? "0", 10) || 0,
    });
    return c.json({ path: c.req.param("path"), versions: versions.map(versionJson) });
  });

  app.get("/v1/projects/:id/page-version/:rev/:path{.+}", async (c) => {
    const detail = await store.pageVersionIn(c.req.param("id"), c.req.param("path"), c.req.param("rev"));
    if (!detail) return c.json({ error: "version not found" }, 404);
    return c.json({
      path: c.req.param("path"),
      version: versionJson(detail.version),
      page: detail.page,
      previous: detail.previous,
    });
  });

  app.get("/v1/projects/:id/page-blame/:path{.+}", async (c) => {
    const blame = await store.pageBlameIn(c.req.param("id"), c.req.param("path"));
    return c.json({
      path: c.req.param("path"),
      lines: blame?.lines ?? [],
      versions: Object.fromEntries(
        Object.entries(blame?.versions ?? {}).map(([rev, v]) => [rev, versionJson(v)]),
      ),
    });
  });

  // Restore = a new save with an old version's content. The control plane
  // already checked the human's contributor role (§5) and supplies `actor`.
  app.post("/v1/projects/:id/page-restore/:path{.+}", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      rev?: unknown;
      expected_hash?: unknown;
      actor?: unknown;
    };
    if (typeof body.rev !== "string" || !body.rev) return c.json({ error: "rev required" }, 400);
    try {
      const result = await store.restorePageIn(c.req.param("id"), {
        path: c.req.param("path"),
        rev: body.rev,
        expectedHash: body.expected_hash === undefined ? undefined : (body.expected_hash as string | null),
        actor: typeof body.actor === "string" ? body.actor : "user",
        actorKind: "user",
      });
      return c.json(result);
    } catch (err) {
      if (err instanceof ProjectWriteConflictError) {
        return c.json({ error: err.message, current_hash: err.currentHash }, 409);
      }
      return c.json(asError(err), 400);
    }
  });

  // List every asset in the Project bundle (§10.6: GET .../assets) — the rows
  // behind the Assets tab. Distinct from the byte-read below: the bare
  // `/assets` pattern never matches a subpath, so the two routes can't shadow
  // each other. On a runtime image predating this route the control plane maps
  // the resulting 404 to an empty list.
  app.get("/v1/projects/:id/assets", async (c) => {
    const { assets, truncated } = await store.listAssetsIn(c.req.param("id"));
    return c.json({ project_id: c.req.param("id"), assets, truncated });
  });

  // Create/overwrite one asset (§10.6: PUT .../assets/*path — raw body). The
  // control plane already checked the human's contributor role (§5). The
  // Content-Length gate rejects an oversized upload before buffering it; the
  // store re-checks the actual byte count (the header is caller-supplied).
  app.put("/v1/projects/:id/assets/:path{.+}", async (c) => {
    const declared = Number(c.req.header("content-length") ?? "0");
    if (Number.isFinite(declared) && declared > MAX_PROJECT_ASSET_BYTES) {
      return c.json({ error: "too large" }, 413);
    }
    try {
      const bytes = Buffer.from(await c.req.arrayBuffer());
      // The body is the file itself, so the uploader rides in a header (§4.4).
      const result = await store.writeAssetIn(c.req.param("id"), c.req.param("path"), bytes, {
        actor: c.req.header("x-funfo-actor") || undefined,
        actorKind: "user",
        createOnly: c.req.header("if-none-match") === "*",
      });
      if (!result.ok) {
        const status = result.reason === "already-exists" ? 412 : result.reason === "too-large" ? 413 : 400;
        return c.json({ error: result.reason.replace(/-/g, " ") }, status);
      }
      return c.json({ path: result.path, size: result.size, created: result.created });
    } catch (err) {
      return c.json(asError(err), 400);
    }
  });

  // Delete one asset. The control plane already checked the human's
  // contributor role (§5); a missing file is a 404, not an error.
  app.delete("/v1/projects/:id/assets/:path{.+}", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { actor?: unknown };
    const result = await store.deleteAssetIn(c.req.param("id"), c.req.param("path"), {
      actor: typeof body.actor === "string" ? body.actor : undefined,
      actorKind: "user",
    });
    if (!result.ok) {
      const status = result.reason === "not-found" ? 404 : 400;
      return c.json({ error: result.reason.replace(/-/g, " ") }, status);
    }
    return c.json({ ok: true, path: result.path });
  });

  // Serve one static file from the Project bundle (§10.6: GET .../assets/*path)
  // — the bytes behind a Page's `[Label](html:<path>)` embed. Extension-gated
  // in the store; the control plane decides the Content-Type and the sandbox
  // headers the browser sees, since it owns that origin.
  app.get("/v1/projects/:id/assets/:path{.+}", async (c) => {
    const result = await store.readAssetIn(c.req.param("id"), c.req.param("path"));
    if (!result.ok) {
      const status = result.reason === "not-found" ? 404 : result.reason === "too-large" ? 413 : 400;
      return c.json({ error: result.reason.replace(/-/g, " ") }, status);
    }
    // Hono wants an ArrayBuffer; `Buffer` is a view onto a pool, so copy out the
    // file's own bytes rather than handing over the whole backing store.
    const bytes = result.bytes.buffer.slice(
      result.bytes.byteOffset,
      result.bytes.byteOffset + result.bytes.byteLength,
    ) as ArrayBuffer;
    return c.body(bytes, 200, {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(result.bytes.byteLength),
    });
  });

  // ---- Database Tables (SQLite-backed structured data; projects/tables.ts) ----

  app.get("/v1/projects/:id/tables", async (c) => {
    const list = await tables.listTablesIn(c.req.param("id"));
    return c.json({
      project_id: c.req.param("id"),
      tables: list.map((t) => ({
        id: t.id,
        title: t.title,
        fields: t.fields,
        row_count: t.rowCount ?? 0,
        created_at: t.createdAt,
        created_by: t.createdBy,
        created_by_kind: t.createdByKind,
        // Schema or rows, whichever moved last — what "last changed" means to
        // someone reading a list of Tables.
        updated_at: t.lastChangedAt ?? t.updatedAt,
      })),
    });
  });

  app.post("/v1/projects/:id/tables", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      id?: unknown;
      title?: unknown;
      fields?: unknown;
      actor?: unknown;
    };
    if (typeof body.title !== "string" || !body.title.trim()) {
      return c.json({ error: "title required" }, 400);
    }
    if (body.id !== undefined && typeof body.id !== "string") return c.json({ error: "invalid table id" }, 400);
    try {
      const table = await tables.createTableIn(c.req.param("id"), {
        id: body.id,
        title: body.title,
        fields: parseFieldsInput(body.fields),
        // The control plane owns the acting user's identity (§4.4) — a client
        // cannot claim to be someone else here.
        ...(typeof body.actor === "string" && body.actor
          ? { actor: body.actor, actorKind: "user" as const }
          : {}),
      });
      return c.json({
        table: {
          id: table.id,
          title: table.title,
          fields: table.fields,
          row_count: 0,
          created_at: table.createdAt,
          created_by: table.createdBy,
          created_by_kind: table.createdByKind,
        },
      });
    } catch (err) {
      return c.json(asError(err), 400);
    }
  });

  app.get("/v1/projects/:id/tables/:table", async (c) => {
    const table = await tables.getTableIn(c.req.param("id"), c.req.param("table"));
    if (!table) return c.json({ error: "not found" }, 404);
    return c.json({ table: { id: table.id, title: table.title, fields: table.fields } });
  });

  // Title / field updates. `renames` migrate the cell key on every row.
  app.patch("/v1/projects/:id/tables/:table", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      title?: unknown;
      fields?: unknown;
      renames?: unknown;
    };
    const renames = Array.isArray(body.renames)
      ? body.renames.filter(
          (r): r is { from: string; to: string } =>
            Boolean(r) && typeof (r as { from?: unknown }).from === "string" && typeof (r as { to?: unknown }).to === "string",
        )
      : undefined;
    try {
      const table = await tables.updateTableIn(c.req.param("id"), c.req.param("table"), {
        title: typeof body.title === "string" ? body.title : undefined,
        fields: parseFieldsInput(body.fields),
        renames,
      });
      return c.json({ table: { id: table.id, title: table.title, fields: table.fields } });
    } catch (err) {
      return c.json(asError(err), 400);
    }
  });

  app.delete("/v1/projects/:id/tables/:table", async (c) => {
    await tables.deleteTableIn(c.req.param("id"), c.req.param("table"));
    return c.json({ deleted: true });
  });

  /** Row JSON, with whatever attribution the row carries (§4.4). */
  const rowJson = (row: TableRow) => ({
    id: row.id,
    cells: row.cells,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
    created_by: row.createdBy,
    created_by_kind: row.createdByKind,
    updated_by: row.updatedBy,
    updated_by_kind: row.updatedByKind,
  });

  app.get("/v1/projects/:id/tables/:table/rows", async (c) => {
    const anchor = c.req.query("anchor");
    const location = anchor ? await tables.rowOffsetIn(c.req.param("id"), c.req.param("table"), anchor) : undefined;
    const limit = Math.min(parsePositiveInt(c.req.query("limit")) ?? 500, 500);
    const offset = anchor ? Math.floor((location ?? 0) / limit) * limit : parsePositiveInt(c.req.query("offset")) ?? 0;
    const rows = await tables.listRowsIn(c.req.param("id"), c.req.param("table"), {
      limit: parsePositiveInt(c.req.query("limit")),
      offset,
    });
    return c.json({ rows: rows.map(rowJson), offset, ...(anchor ? { target_found: location !== null } : {}) });
  });

  app.post("/v1/projects/:id/tables/:table/rows", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      cells?: unknown;
      body?: unknown;
      id?: unknown;
      actor?: unknown;
    };
    if (typeof body.cells !== "object" || body.cells === null || Array.isArray(body.cells)) {
      return c.json({ error: "cells object required" }, 400);
    }
    try {
      const row = await tables.addRowIn(c.req.param("id"), c.req.param("table"), {
        cells: body.cells as Record<string, unknown>,
        body: typeof body.body === "string" ? body.body : undefined,
        id: typeof body.id === "string" ? body.id : undefined,
        ...(typeof body.actor === "string" && body.actor
          ? { actor: body.actor, actorKind: "user" as const }
          : {}),
      });
      return c.json({ row: rowJson(row) });
    } catch (err) {
      return c.json(asError(err), 400);
    }
  });

  app.patch("/v1/projects/:id/tables/:table/rows/:row", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { cells?: unknown; actor?: unknown };
    if (typeof body.cells !== "object" || body.cells === null || Array.isArray(body.cells)) {
      return c.json({ error: "cells object required" }, 400);
    }
    try {
      const row = await tables.updateRowIn(c.req.param("id"), c.req.param("table"), c.req.param("row"), {
        cells: body.cells as Record<string, unknown>,
        ...(typeof body.actor === "string" && body.actor
          ? { actor: body.actor, actorKind: "user" as const }
          : {}),
      });
      return c.json({ row: rowJson(row) });
    } catch (err) {
      return c.json(asError(err), 400);
    }
  });

  app.delete("/v1/projects/:id/tables/:table/rows/:row", async (c) => {
    await tables.deleteRowIn(c.req.param("id"), c.req.param("table"), c.req.param("row"));
    return c.json({ deleted: true });
  });

  // Read-only SQL over this Project's Tables DB (`tables` / `rows`, cells JSON).
  app.post("/v1/projects/:id/tables-query", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { sql?: unknown; limit?: unknown };
    if (typeof body.sql !== "string" || !body.sql.trim()) return c.json({ error: "missing sql" }, 400);
    try {
      const result = await tables.queryIn(
        c.req.param("id"),
        body.sql,
        typeof body.limit === "number" ? body.limit : undefined,
      );
      return c.json(result);
    } catch (err) {
      return c.json(asError(err), 400);
    }
  });

  // The whole-project knowledge graph (nodes + edges) for the 3D graph view.
  // `?rows=1` includes table-Row nodes and their synthesized row→table edges.
  app.get("/v1/projects/:id/graph", async (c) => {
    const rows = c.req.query("rows");
    const includeRows = rows === "1" || rows === "true";
    const graph = await store.graphIn(c.req.param("id"), { includeRows });
    return c.json({ project_id: c.req.param("id"), ...graph });
  });

  // Graph neighborhood of a Page/row.
  app.get("/v1/projects/:id/neighbors/:path{.+}", async (c) => {
    const neighbors = await store.neighborsIn(
      c.req.param("id"),
      c.req.param("path"),
      parsePositiveInt(c.req.query("depth")) ?? 1,
    );
    return c.json({ neighbors });
  });

  // Read-only SQL over nodes/edges scoped to this Project.
  app.post("/v1/projects/:id/query", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { sql?: unknown; limit?: unknown };
    if (typeof body.sql !== "string" || !body.sql.trim()) {
      return c.json({ error: "missing sql" }, 400);
    }
    try {
      const result = await store.queryIn(
        [c.req.param("id")],
        body.sql,
        typeof body.limit === "number" ? body.limit : undefined,
      );
      return c.json(result);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "query failed" }, 400);
    }
  });

  // Delete EVERYTHING the runtime holds for one Project — the Tables DB, the
  // OKF bundle (Pages + assets), the derived index, and its membership-mirror
  // rows. The control plane calls this while removing the Supabase row, after
  // the human typed the delete confirmation; membership is enforced upstream
  // like every route here. Idempotent, so the control plane can retry a
  // half-failed delete safely. A runtime image predating this route answers
  // 404, which the control plane surfaces as "workspace update pending" rather
  // than deleting the row and orphaning the content.
  app.delete("/v1/projects/:id", async (c) => {
    const projectId = c.req.param("id");
    await tables.deleteProjectIn(projectId);
    await store.deleteProjectIn(projectId);
    return c.json({ deleted: true });
  });

  // Rebuild a Project's index — the bundle re-walk plus the database-table
  // docs. Used by the control plane after bulk changes and on demand; the
  // write paths keep both halves fresh incrementally.
  app.post("/v1/projects/:id/reindex", async (c) => {
    const stats = await store.reindex(c.req.param("id"));
    const tableStats = await tables.reindexSearchIndex(c.req.param("id"));
    return c.json({
      project_id: c.req.param("id"),
      ...stats,
      db_tables: tableStats.tables,
      db_rows: tableStats.rows,
    });
  });

  // Membership push (§5): the control plane replaces each listed agent's full
  // membership snapshot. Sibling path (not under /:id) so it never collides with
  // a project-id segment. Roles other than viewer/contributor/owner are ignored.
  app.post("/v1/project-membership/sync", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as { agents?: unknown };
    if (!Array.isArray(body.agents)) return c.json({ error: "agents array required" }, 400);
    let synced = 0;
    for (const raw of body.agents) {
      if (!raw || typeof raw !== "object") continue;
      const entry = raw as { agent_slug?: unknown; memberships?: unknown };
      if (typeof entry.agent_slug !== "string" || !Array.isArray(entry.memberships)) continue;
      const memberships = entry.memberships
        .map((m) => {
          const rec = (m ?? {}) as { project_id?: unknown; role?: unknown };
          const role = rec.role;
          return typeof rec.project_id === "string"
            ? {
                projectId: rec.project_id,
                role: role === "owner" || role === "contributor" ? role : ("viewer" as const),
              }
            : null;
        })
        .filter((m): m is { projectId: string; role: "viewer" | "contributor" | "owner" } => m !== null);
      await store.syncAgentMembership(entry.agent_slug, memberships);
      synced++;
    }
    // Rebuild agents so the new membership takes effect this turn (grants
    // allowedPaths + refreshes the projects/<id> symlinks). Best-effort: the
    // mirror is already updated, so a failed reload just defers to the next one.
    if (synced > 0 && input.onMembershipSynced) {
      await input.onMembershipSynced().catch(() => undefined);
    }
    return c.json({ synced });
  });

}
