import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { after } from "next/server";
import { serverEnv } from "@/env";
import { tenantDriveKey } from "@/lib/drive/keys";
import { putObject } from "@/lib/r2/client";
import { runtimeExec, tenantRuntimeFetch } from "@/lib/runtime/client";
import { supabaseAdmin } from "@/lib/supabase/server";
import type { Json } from "@/lib/supabase/types";
import { getMemberOnboarding } from "./setup";
import { ONBOARDING_COPY } from "./copy";
import type { MemberOnboardingRow } from "./types";
import {
  budgetSnapshot,
  validateBudgetSnapshot,
  validateBudgetWorkbook,
  workbookBrief,
  WORKBOOK_MAX_BYTES,
} from "./workbook-contract";

const XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const LEASE_MS = 120_000;
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ACTIVE = new Set(["queued", "running"]);

class WorkbookFailure extends Error {
  constructor(
    code: string,
    readonly retryable = false,
  ) {
    super(code);
  }
}

/** The identity is stable across client retries, scoped to this private tour. */
export function workbookRunId(onboardingId: string, requestId: string): string {
  const hex = createHash("sha256")
    .update(`${onboardingId}:${requestId}`)
    .digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export async function onboardingOfficeIdentity(
  row: MemberOnboardingRow,
  admin = supabaseAdmin(),
) {
  if (!row.office_agent_slug) throw new WorkbookFailure("office_required");
  const { data: agent, error } = await admin
    .from("agents")
    .select("id, slug, owner_user_id, run_visibility, status, cloneable")
    .eq("tenant_id", row.tenant_id)
    .eq("slug", row.office_agent_slug)
    .maybeSingle();
  if (error) throw new WorkbookFailure("office_unavailable", true);
  if (
    !agent ||
    agent.owner_user_id !== row.user_id ||
    agent.run_visibility !== "private" ||
    agent.status !== "active" ||
    agent.cloneable
  ) {
    throw new WorkbookFailure("office_access_changed");
  }
  const { data: grants, error: grantError } = await admin
    .from("agent_members")
    .select("user_id")
    .eq("tenant_id", row.tenant_id)
    .eq("agent_id", agent.id)
    .neq("user_id", row.user_id);
  if (grantError) throw new WorkbookFailure("office_unavailable", true);
  if (grants?.length) throw new WorkbookFailure("office_access_changed");
  return agent;
}

type Dependencies = {
  admin: typeof supabaseAdmin;
  runtimeFetch: typeof tenantRuntimeFetch;
  exec: typeof runtimeExec;
  put: typeof putObject;
  bucket: () => string;
  schedule: (task: () => Promise<void>) => void;
};
const DEFAULTS: Dependencies = {
  admin: supabaseAdmin,
  runtimeFetch: tenantRuntimeFetch,
  exec: runtimeExec,
  put: putObject,
  bucket: () => serverEnv().r2Bucket,
  // If the request has already ended, durable polling still resumes the queue.
  schedule: (task) => {
    try {
      after(task);
    } catch {
      /* next status request resumes */
    }
  },
};

/** Dependencies make the durable handoff/recovery contract testable offline. */
export function createOnboardingWorkbookService(deps: Dependencies = DEFAULTS) {
  const admin = deps.admin();
  const current = async (row: MemberOnboardingRow) => {
    const found = await getMemberOnboarding(
      { tenantId: row.tenant_id, userId: row.user_id },
      admin,
    );
    if (!found) throw new WorkbookFailure("onboarding_not_found");
    return found;
  };
  const claim = async (row: MemberOnboardingRow) => {
    const token = randomUUID();
    const now = new Date();
    const { data, error } = await admin
      .from("member_onboardings")
      .update({
        lease_token: token,
        lease_until: new Date(now.getTime() + LEASE_MS).toISOString(),
      })
      .eq("id", row.id)
      .eq("tenant_id", row.tenant_id)
      .eq("user_id", row.user_id)
      .eq("setup_state", "ready")
      .or(`lease_until.is.null,lease_until.lt.${now.toISOString()}`)
      .select("id")
      .maybeSingle();
    if (error) throw new WorkbookFailure("onboarding_unavailable", true);
    return data ? token : null;
  };
  const release = async (row: MemberOnboardingRow, token: string) => {
    await admin
      .from("member_onboardings")
      .update({ lease_token: null, lease_until: null })
      .eq("id", row.id)
      .eq("tenant_id", row.tenant_id)
      .eq("user_id", row.user_id)
      .eq("lease_token", token);
  };
  const updateOwned = async (
    row: MemberOnboardingRow,
    token: string,
    patch: Record<string, unknown> = {},
  ) => {
    const membership = await admin
      .from("tenant_members")
      .select("user_id")
      .eq("tenant_id", row.tenant_id)
      .eq("user_id", row.user_id)
      .maybeSingle();
    if (membership.error)
      throw new WorkbookFailure("onboarding_unavailable", true);
    if (!membership.data) throw new WorkbookFailure("membership_required");
    const now = new Date();
    const { data, error } = await admin
      .from("member_onboardings")
      .update({
        ...patch,
        lease_until: new Date(now.getTime() + LEASE_MS).toISOString(),
      })
      .eq("id", row.id)
      .eq("tenant_id", row.tenant_id)
      .eq("user_id", row.user_id)
      .eq("lease_token", token)
      .gt("lease_until", now.toISOString())
      .select("*")
      .maybeSingle();
    if (error) throw new WorkbookFailure("onboarding_unavailable", true);
    if (!data) throw new WorkbookFailure("onboarding_lease_lost", true);
    return data as MemberOnboardingRow;
  };
  const call = async (
    row: MemberOnboardingRow,
    token: string,
    path: string,
    init?: RequestInit,
  ) => {
    await updateOwned(row, token);
    try {
      return (
        await deps.runtimeFetch(row.tenant_id, path, {
          ...init,
          passive: false,
          signal: AbortSignal.timeout(30_000),
        })
      ).response;
    } catch {
      throw new WorkbookFailure("agent_computer_unavailable", true);
    }
  };
  const discard = async (response: Response) => {
    await response.body?.cancel().catch(() => undefined);
  };
  const checked = (error: unknown, code: string) => {
    if (error) throw new WorkbookFailure(code, true);
  };

  async function generate(
    row: MemberOnboardingRow,
    requestId: string,
  ): Promise<MemberOnboardingRow> {
    if (!UUID.test(requestId)) throw new WorkbookFailure("invalid_action");
    if (row.setup_state !== "ready" || !row.project_id || !row.table_id)
      throw new WorkbookFailure("onboarding_not_ready");
    const token = await claim(row);
    if (!token) return current(row);
    let queued = false;
    try {
      row = await current(row);
      if (
        row.generation_request_id === requestId ||
        ACTIVE.has(row.generation_state)
      )
        return row;
      await onboardingOfficeIdentity(row, admin);
      const runId = workbookRunId(row.id, requestId);
      // An old request replayed after a newer generation cannot launch a new
      // run with a different snapshot or overwrite its already verified file.
      const past = await admin
        .from("background_agent_runs")
        .select("id")
        .eq("id", runId)
        .eq("tenant_id", row.tenant_id)
        .maybeSingle();
      checked(past.error, "onboarding_unavailable");
      if (past.data) throw new WorkbookFailure("workbook_request_already_used");
      const response = await call(
        row,
        token,
        `/v1/projects/${row.project_id}/tables/${encodeURIComponent(row.table_id!)}/rows?limit=201`,
      );
      if (!response.ok) {
        await discard(response);
        throw new WorkbookFailure("budget_unavailable", true);
      }
      const snapshot = budgetSnapshot((await response.json()).rows, row.locale);
      row = await updateOwned(row, token, {
        generation_request_id: requestId,
        generation_run_id: runId,
        generation_state: "queued",
        generation_snapshot: snapshot as unknown as Json,
        generation_object_id: null,
        generation_error: null,
      });
      // Closing the tour never cancels the authorized run or lets a stale
      // generation request reopen the tour over the member's dismissal.
      const step = await admin
        .from("member_onboardings")
        .update({ step: "workbook" })
        .eq("id", row.id)
        .eq("tenant_id", row.tenant_id)
        .eq("lease_token", token)
        .neq("step", "completed")
        .neq("step", "dismissed");
      checked(step.error, "onboarding_unavailable");
      queued = true;
    } finally {
      await release(row, token);
    }
    if (queued)
      deps.schedule(async () => {
        await reconcile(await current(row));
      });
    return current(row);
  }

  async function reconcile(
    row: MemberOnboardingRow,
  ): Promise<MemberOnboardingRow> {
    if (!ACTIVE.has(row.generation_state)) return row;
    const token = await claim(row);
    if (!token) return current(row);
    try {
      row = await current(row);
      if (!ACTIVE.has(row.generation_state)) return row;
      if (!row.generation_run_id || !row.generation_snapshot || !row.channel_id)
        throw new WorkbookFailure("workbook_state_invalid");
      const agent = await onboardingOfficeIdentity(row, admin);
      const runId = row.generation_run_id;
      const snapshot = row.generation_snapshot;
      validateBudgetSnapshot(snapshot);
      const path = `onboarding/${runId}/event-budget.xlsx`;
      const resource = `member-onboarding:${row.id}:${runId}`;
      const title = `Excel · ${ONBOARDING_COPY[row.locale].tableTitle}`;
      const probeRun = async () => {
        const response = await call(
          row,
          token,
          `/admin/background-runs/${runId}`,
        );
        if (response.status === 404) {
          await discard(response);
          return null;
        }
        if (!response.ok) {
          await discard(response);
          throw new WorkbookFailure("agent_computer_unavailable", true);
        }
        const run = (await response.json()).run as
          | { runId?: string; agentSlug?: string; status?: string }
          | undefined;
        if (!run || run.runId !== runId || run.agentSlug !== agent.slug)
          throw new WorkbookFailure("workbook_run_mismatch");
        return run;
      };
      let run = await probeRun();
      if (!run && row.generation_state === "queued") {
        const session = await admin.from("chat_sessions").upsert(
          {
            id: runId,
            tenant_id: row.tenant_id,
            agent_id: agent.id,
            user_id: row.user_id,
            title,
            channel_platform: "onboarding",
            channel_resource_id: resource,
          },
          { onConflict: "id", ignoreDuplicates: true },
        );
        checked(session.error, "workbook_session_failed");
        const registered = await admin.from("background_agent_runs").upsert(
          {
            id: runId,
            tenant_id: row.tenant_id,
            agent_id: agent.id,
            session_id: runId,
            runtime_run_id: runId,
            trigger_kind: "member_onboarding",
            status: "queued",
            created_by: row.user_id,
            owner_user_id: row.user_id,
            metadata: { onboarding_id: row.id, agent_slug: agent.slug },
          },
          { onConflict: "id", ignoreDuplicates: true },
        );
        checked(registered.error, "workbook_registration_failed");
        const query = new URLSearchParams({
          agentId: agent.slug,
          resourceId: resource,
        });
        const memoryPath = `/api/memory/threads/${runId}?${query}`;
        const memoryExists = async () => {
          const response = await call(row, token, memoryPath);
          if (response.status === 404) {
            await discard(response);
            return false;
          }
          if (!response.ok) {
            await discard(response);
            throw new WorkbookFailure(
              "workbook_session_failed",
              response.status >= 500,
            );
          }
          const thread = await response.json();
          if (thread.id !== runId || thread.resourceId !== resource)
            throw new WorkbookFailure("workbook_session_mismatch");
          return true;
        };
        if (!(await memoryExists())) {
          const created = await call(
            row,
            token,
            `/api/memory/threads?agentId=${encodeURIComponent(agent.slug)}`,
            {
              method: "POST",
              body: JSON.stringify({
                threadId: runId,
                resourceId: resource,
                title,
              }),
            },
          );
          await discard(created);
          // A 409 or lost create response is safe only after an ownership-
          // checked read of the exact thread/resource identity succeeds.
          if (!(await memoryExists()))
            throw new WorkbookFailure("workbook_session_failed", true);
        }
        const requestContext = {
          tenant_id: row.tenant_id,
          user_id: row.user_id,
          owner_user_id: row.user_id,
          session_id: runId,
          background_run_id: runId,
          trigger_kind: "member_onboarding",
        };
        const response = await call(row, token, "/admin/background-runs", {
          method: "POST",
          body: JSON.stringify({
            runId,
            controlRunId: runId,
            agentSlug: agent.slug,
            messages: [
              {
                role: "user",
                content: workbookBrief(snapshot, path, row.locale),
              },
            ],
            options: {
              memory: { thread: runId, resource },
              requestContext,
              runtimeContext: requestContext,
            },
          }),
        });
        await discard(response);
        if (!response.ok)
          throw new WorkbookFailure(
            "workbook_start_failed",
            response.status >= 500 || response.status === 429,
          );
        run = await probeRun();
      }
      if (!run) throw new WorkbookFailure("workbook_run_missing");
      row = await updateOwned(row, token, { generation_state: "running" });
      if (["queued", "running", "waiting_approval"].includes(run.status ?? ""))
        return row;
      if (!["succeeded", "failed", "cancelled"].includes(run.status ?? ""))
        throw new WorkbookFailure("workbook_run_mismatch");
      const completed = await admin
        .from("background_agent_runs")
        .update({ status: run.status, completed_at: new Date().toISOString() })
        .eq("id", runId)
        .eq("tenant_id", row.tenant_id);
      checked(completed.error, "workbook_registration_failed");
      if (run.status !== "succeeded")
        throw new WorkbookFailure("workbook_generation_failed");

      const key = tenantDriveKey(row.tenant_id, runId);
      const existing = await admin
        .from("drive_objects")
        .select(
          "id, status, tenant_id, owner_user_id, owner_agent_id, visibility, parent_id, onboarding_id, r2_key",
        )
        .eq("id", runId)
        .maybeSingle();
      checked(existing.error, "workbook_save_failed");
      if (
        existing.data &&
        (existing.data.tenant_id !== row.tenant_id ||
          existing.data.owner_user_id !== row.user_id ||
          existing.data.owner_agent_id !== null ||
          existing.data.visibility !== "user" ||
          existing.data.parent_id !== null ||
          existing.data.onboarding_id !== row.id ||
          existing.data.r2_key !== key)
      )
        throw new WorkbookFailure("workbook_output_mismatch");
      if (existing.data?.status !== "ready") {
        await updateOwned(row, token);
        const args = Buffer.from(
          JSON.stringify({ slug: agent.slug, path }),
        ).toString("base64");
        let result: Awaited<ReturnType<typeof runtimeExec>>;
        try {
          result = await deps.exec(
            row.tenant_id,
            `python3 - <<'PY'\nimport base64,json,os,pathlib\ntry:\n a=json.loads(base64.b64decode('${args}'))\n base=(pathlib.Path(os.environ.get('MASTRA_ROOT','/home/mastra'))/'agents').resolve()\n root=(base/a['slug']).resolve()\n assert root.is_relative_to(base) and root != base\n p=(root/a['path']).resolve()\n assert p.is_relative_to(root) and p.is_file() and p.stat().st_size <= ${WORKBOOK_MAX_BYTES}\n print(base64.b64encode(p.read_bytes()).decode())\nexcept Exception:\n print('ONBOARDING_FILE_MISSING')\nPY`,
            { timeoutSeconds: 30 },
          );
        } catch {
          throw new WorkbookFailure("agent_computer_unavailable", true);
        }
        if (result.exitCode !== 0)
          throw new WorkbookFailure("workbook_output_missing");
        const encoded = result.stdout.trim();
        if (
          !encoded ||
          encoded === "ONBOARDING_FILE_MISSING" ||
          encoded.length > Math.ceil(WORKBOOK_MAX_BYTES / 3) * 4 ||
          !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)
        )
          throw new WorkbookFailure("workbook_output_missing");
        const bytes = Buffer.from(encoded, "base64");
        validateBudgetWorkbook(bytes, snapshot);
        row = await updateOwned(row, token);
        await onboardingOfficeIdentity(row, admin);
        const reserved = await admin.from("drive_objects").upsert(
          {
            id: runId,
            tenant_id: row.tenant_id,
            owner_user_id: row.user_id,
            owner_agent_id: null,
            parent_id: null,
            kind: "file",
            filename: `event-budget-${runId.slice(0, 8)}.xlsx`,
            mime_type: XLSX_MIME,
            size_bytes: bytes.length,
            origin: "agent_generated",
            visibility: "user",
            status: "pending",
            r2_bucket: deps.bucket(),
            r2_key: key,
            onboarding_id: row.id,
            onboarding_agent_slugs: [
              row.agent_manager_slug,
              row.project_manager_slug,
              agent.slug,
            ].filter((slug): slug is string => !!slug),
          },
          { onConflict: "id", ignoreDuplicates: true },
        );
        checked(reserved.error, "workbook_save_failed");
        await updateOwned(row, token);
        let saved: Awaited<ReturnType<typeof putObject>>;
        try {
          saved = await deps.put(key, new Uint8Array(bytes), {
            contentType: XLSX_MIME,
          });
        } catch {
          throw new WorkbookFailure("workbook_save_failed", true);
        }
        await updateOwned(row, token);
        const finalized = await admin
          .from("drive_objects")
          .update({ status: "ready", etag: saved.etag })
          .eq("id", runId)
          .eq("tenant_id", row.tenant_id)
          .eq("onboarding_id", row.id);
        checked(finalized.error, "workbook_save_failed");
      }
      await updateOwned(row, token);
      const body = {
        en: "Office Nina finished your Excel workbook. This automatic handoff contains a snapshot of your budget at generation time; editing the Table later does not change this file.",
        ja: "Office Nina が Excel ファイルを作成しました。これは自動の完了通知です。ファイルには作成時の予算が保存されているため、その後テーブルを編集してもファイルは変わりません。",
        "zh-CN":
          "Office Nina 已生成 Excel 工作簿。这是一条自动完成通知。文件保存了生成时的预算快照，之后编辑表格不会更改这个文件。",
      }[row.locale];
      const message = await admin.from("feed_messages").upsert(
        {
          tenant_id: row.tenant_id,
          channel_id: row.channel_id!,
          body,
          author_id: null,
          agent_id: null,
          onboarding_key: `workbook:${runId}`,
          resource_refs: [{ version: 1, kind: "drive_file", objectId: runId }],
        },
        { onConflict: "channel_id,onboarding_key", ignoreDuplicates: true },
      );
      checked(message.error, "workbook_publish_failed");
      const touched = await admin
        .from("feed_channels")
        .update({ last_message_at: new Date().toISOString() })
        .eq("id", row.channel_id!)
        .eq("tenant_id", row.tenant_id);
      checked(touched.error, "workbook_publish_failed");
      row = await updateOwned(row, token, {
        generation_state: "ready",
        generation_object_id: runId,
        generation_error: null,
      });
    } catch (error) {
      // Transport/storage interruptions retain the same durable run and output
      // identity. Validation/terminal agent failures require an explicit retry.
      if (!(error instanceof WorkbookFailure && error.retryable)) {
        await admin
          .from("member_onboardings")
          .update({
            generation_state: "error",
            generation_error: "workbook_generation_failed",
          })
          .eq("id", row.id)
          .eq("tenant_id", row.tenant_id)
          .eq("user_id", row.user_id)
          .eq("lease_token", token)
          .gt("lease_until", new Date().toISOString());
      }
    } finally {
      await release(row, token);
    }
    return current(row);
  }
  return { generate, reconcile };
}

export async function generateOnboardingWorkbook(
  row: MemberOnboardingRow,
  requestId: string,
) {
  return createOnboardingWorkbookService().generate(row, requestId);
}
export async function reconcileOnboardingWorkbook(row: MemberOnboardingRow) {
  return createOnboardingWorkbookService().reconcile(row);
}

/**
 * Terminal runtime callbacks reach this without a browser. The callback's
 * authenticated tenant and durable run metadata must all describe the current
 * generation before any runtime file is read or Drive object is published.
 */
export async function reconcileOnboardingWorkbookByRunId(
  input: { tenantId: string; runId: string },
  dependencies: {
    admin: ReturnType<typeof supabaseAdmin>;
    reconcile: typeof reconcileOnboardingWorkbook;
  } = { admin: supabaseAdmin(), reconcile: reconcileOnboardingWorkbook },
): Promise<boolean> {
  const { admin } = dependencies;
  const { data: run, error } = await admin
    .from("background_agent_runs")
    .select(
      "id, tenant_id, runtime_run_id, status, trigger_kind, owner_user_id, created_by, agent_id, metadata",
    )
    .eq("tenant_id", input.tenantId)
    .eq("id", input.runId)
    .maybeSingle();
  if (error) throw new WorkbookFailure("onboarding_unavailable", true);
  if (
    !run ||
    !run.runtime_run_id ||
    run.trigger_kind !== "member_onboarding" ||
    !["succeeded", "failed", "cancelled", "timeout"].includes(run.status)
  )
    return false;
  const metadata =
    run.metadata &&
    typeof run.metadata === "object" &&
    !Array.isArray(run.metadata)
      ? run.metadata
      : null;
  if (
    !metadata ||
    typeof metadata.onboarding_id !== "string" ||
    typeof metadata.agent_slug !== "string"
  )
    return false;
  const state = await admin
    .from("member_onboardings")
    .select("*")
    .eq("id", metadata.onboarding_id)
    .eq("tenant_id", input.tenantId)
    .eq("generation_run_id", run.runtime_run_id)
    .maybeSingle();
  if (state.error) throw new WorkbookFailure("onboarding_unavailable", true);
  const row = state.data as MemberOnboardingRow | null;
  if (
    !row ||
    !ACTIVE.has(row.generation_state) ||
    row.setup_state !== "ready" ||
    row.generation_run_id !== run.id ||
    row.office_agent_slug !== metadata.agent_slug ||
    row.user_id !== run.owner_user_id ||
    row.user_id !== run.created_by
  )
    return false;
  const officeLookup = await admin
    .from("agents")
    .select("id")
    .eq("tenant_id", row.tenant_id)
    .eq("slug", row.office_agent_slug!)
    .maybeSingle();
  if (officeLookup.error)
    throw new WorkbookFailure("onboarding_unavailable", true);
  const office = officeLookup.data;
  // The normal reconciler records a safe error if the Office agent or member
  // lost access. A mismatched run identity itself must never reach its output.
  if (office && office.id !== run.agent_id) return false;
  await dependencies.reconcile(row);
  return true;
}
