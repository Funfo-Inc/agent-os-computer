import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";

import { createTool } from "@mastra/core/tools";
import { z } from "zod";

import { loadEnv } from "../config.js";
import { callAgentOsApi } from "../tool-http.js";
import { resolveContainedWorkspacePath } from "./common.js";
import { defaultDestination } from "./drive-download.js";
import {
  MF_EXPENSE_MAX_RECEIPT_BYTES,
  MfExpenseApiError,
  listMfExpenseOffices,
  mfExpenseDownload,
  mfExpenseNextPage,
  mfExpenseRequest,
  resolveMfExpenseOffice,
  type FetchLike,
  type MfExpenseAuth,
  type MfExpenseQuery,
} from "./mf-expense-api.js";

/**
 * The Money Forward クラウド経費 tools: an agent works with Cloud Expense as
 * the person who signed in on its card (the `mf-expense` lane) — their
 * expense lines (経費明細) and receipts, their reports (申請) and the ones
 * waiting for their approval, and, when that person is an administrator, the
 * whole office's lines, reports, masters and journals.
 *
 * Writes execute directly. Missing authorization is requested in ordinary
 * conversation before calling a tool; no tool suspends for a card.
 *
 * What the API can't do, so neither can these tools: create or submit a
 * report (people do that in Cloud Expense), change a line already in a
 * submitted report, or touch クラウド会計 (that is the Money Forward MCP).
 */

export const MF_EXPENSE_OFFICES_TOOL_ID = "mf_expense_offices";
export const MF_EXPENSE_MASTERS_TOOL_ID = "mf_expense_masters";
export const MF_EXPENSE_EXPENSES_TOOL_ID = "mf_expense_expenses";
export const MF_EXPENSE_REPORTS_TOOL_ID = "mf_expense_reports";
export const MF_EXPENSE_JOURNALS_TOOL_ID = "mf_expense_journals";
export const MF_EXPENSE_RECEIPT_FILE_TOOL_ID = "mf_expense_receipt_file";
export const MF_EXPENSE_ADD_EXPENSE_TOOL_ID = "mf_expense_add_expense";
export const MF_EXPENSE_UPDATE_EXPENSE_TOOL_ID = "mf_expense_update_expense";
export const MF_EXPENSE_DELETE_EXPENSE_TOOL_ID = "mf_expense_delete_expense";
export const MF_EXPENSE_UPLOAD_RECEIPTS_TOOL_ID = "mf_expense_upload_receipts";
export const MF_EXPENSE_REVIEW_REPORT_TOOL_ID = "mf_expense_review_report";

export const MF_EXPENSE_TOOL_IDS = [
  MF_EXPENSE_OFFICES_TOOL_ID,
  MF_EXPENSE_MASTERS_TOOL_ID,
  MF_EXPENSE_EXPENSES_TOOL_ID,
  MF_EXPENSE_REPORTS_TOOL_ID,
  MF_EXPENSE_JOURNALS_TOOL_ID,
  MF_EXPENSE_RECEIPT_FILE_TOOL_ID,
  MF_EXPENSE_ADD_EXPENSE_TOOL_ID,
  MF_EXPENSE_UPDATE_EXPENSE_TOOL_ID,
  MF_EXPENSE_DELETE_EXPENSE_TOOL_ID,
  MF_EXPENSE_UPLOAD_RECEIPTS_TOOL_ID,
  MF_EXPENSE_REVIEW_REPORT_TOOL_ID,
] as const;

/** The writes: authorization is handled in conversation before execution. */
export const MF_EXPENSE_WRITE_TOOL_IDS = [
  MF_EXPENSE_ADD_EXPENSE_TOOL_ID,
  MF_EXPENSE_UPDATE_EXPENSE_TOOL_ID,
  MF_EXPENSE_DELETE_EXPENSE_TOOL_ID,
  MF_EXPENSE_UPLOAD_RECEIPTS_TOOL_ID,
  MF_EXPENSE_REVIEW_REPORT_TOOL_ID,
] as const;

export const MF_EXPENSE_SYSTEM_PROMPT = [
  "Working with Money Forward クラウド経費 (Cloud Expense):",
  "1. You act as the person who signed in on your Cloud Expense card, with their role there. Their own lines and reports, and the reports waiting for their approval, always work. The whole office's lines, reports, masters (経費科目・税区分・部門・プロジェクト) and journals need a Cloud Expense administrator; if a call is refused for the role, say so plainly instead of retrying.",
  "2. Change expenses or review reports only within the person's instructions, including a task's saved instructions. Use human-readable names (`expense_item_name`, `report_title`, …) when explaining a proposed change. If confirmation is needed, ask in chat and end your turn. Their reply begins the next turn; tools execute immediately with no approval card.",
  "3. Ids come only from these tools' results — look up the 経費科目 with `mf_expense_masters` (kind `expense_items`, a keyword) before adding a line, and use its `default_tax_category_id` unless the person says otherwise. Never guess an id.",
  "4. Money and dates matter: amounts are tax-included yen unless a currency is given; echo amounts, tax categories and dates exactly as Cloud Expense returns them, never rounded or reformatted. Show Cloud Expense's own validation messages as they are.",
  "5. Receipts come from your workspace (an image or PDF the person attached). `mf_expense_upload_receipts` lets Cloud Expense read them by OCR and create the lines itself — the lines show `waiting_for_ocr_input` until it's done, so check back with `mf_expense_expenses` later rather than adding them again. To attach a receipt to a line you're adding by hand, pass `receipt_path` to `mf_expense_add_expense`.",
  "6. What the API doesn't allow: creating or submitting a report (申請), or changing a line that is already in a submitted report. Tell the person to do that in Cloud Expense (経費申請 → 新規作成, pick the lines). Approving is per report and only on the person's clear instruction for that report — read it and its lines with `mf_expense_reports` (`with_expenses`) first.",
  "7. Only through these tools — never operate Cloud Expense in the browser. If a tool says Cloud Expense isn't connected or the sign-in ended, call `request_connection` with lane 'mf-expense' and end your turn.",
  "8. If an add or upload fails with a timeout or an unclear error, don't repeat it straight away: it may have gone through. Check with `mf_expense_expenses` first.",
].join("\n");

// --- shared ------------------------------------------------------------------------

type ToolContext =
  | {
      agent?: { agentId?: unknown };
      requestContext?: { get?: (key: string) => unknown };
    }
  | undefined;

/**
 * The agent whose Cloud Expense connection to use. The slug bound at resolve
 * time (`bindToolToAgentSlug`; these tools are AGENT_SCOPED) wins, so a
 * delegated run acts as the agent that owns the tools, never as its caller.
 */
export function mfExpenseAgentSlug(context: unknown): string | null {
  const ctx = context as ToolContext;
  const bound = ctx?.requestContext?.get?.("agent_slug");
  if (typeof bound === "string" && bound.trim()) return bound.trim();
  const slug = ctx?.agent?.agentId;
  return typeof slug === "string" && slug.trim() ? slug.trim() : null;
}

const CONNECT_HINT =
  "Call `request_connection` with lane 'mf-expense' to show the Cloud Expense card so the person can connect, then end your turn.";

type TokenFetch = (agentSlug: string) => Promise<MfExpenseAuth>;

/** Pull the agent's Cloud Expense token from the control plane — per call, never stored. */
export const fetchMfExpenseAuth: TokenFetch = async (agentSlug) => {
  const env = loadEnv();
  if (!env.agentOsApiUrl) throw new Error("The control plane isn't configured on this agent computer.");
  let res: Response;
  try {
    res = await callAgentOsApi(
      `${env.agentOsApiUrl}/api/runtime/mf-expense/token`,
      env.gatewaySecret,
      { tenantId: env.tenantId, agentSlug },
      { timeoutMs: 20_000 },
    );
  } catch (err) {
    throw new Error(
      `Couldn't reach Agent OS for the Cloud Expense sign-in: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (res.ok && body && typeof body.accessToken === "string") {
    return {
      accessToken: body.accessToken,
      expiresAt: typeof body.expiresAt === "number" ? body.expiresAt : Date.now(),
      memberName: typeof body.memberName === "string" ? body.memberName : null,
      officeName: typeof body.officeName === "string" ? body.officeName : null,
    };
  }
  const reason = body && typeof body.error === "string" ? body.error : `HTTP ${res.status}`;
  if (res.status === 404) throw new Error(`This agent isn't connected to Money Forward クラウド経費 yet. ${CONNECT_HINT}`);
  if (res.status === 409) throw new Error(`${reason}. ${CONNECT_HINT}`);
  throw new Error(`Couldn't get the Cloud Expense sign-in: ${reason}`);
};

let tokenFetch: TokenFetch = fetchMfExpenseAuth;
let apiFetch: FetchLike = (url, init) => fetch(url, init);
let rootFor: (agentSlug: string) => string = (agentSlug) => join(loadEnv().root, "agents", agentSlug);

/** Tests swap the control-plane mint, Cloud Expense's HTTP and the workspace root for fakes. */
export function setMfExpenseTestHooks(
  hooks: { tokenFetch?: TokenFetch; fetch?: FetchLike; agentRoot?: (agentSlug: string) => string } | null,
): void {
  tokenFetch = hooks?.tokenFetch ?? fetchMfExpenseAuth;
  apiFetch = hooks?.fetch ?? ((url, init) => fetch(url, init));
  rootFor = hooks?.agentRoot ?? ((agentSlug) => join(loadEnv().root, "agents", agentSlug));
}

async function authFor(context: unknown, toolId: string): Promise<{ slug: string; auth: MfExpenseAuth }> {
  const slug = mfExpenseAgentSlug(context);
  if (!slug) throw new Error(`${toolId} could not tell which agent is calling, so it can't pick the Cloud Expense sign-in.`);
  return { slug, auth: await tokenFetch(slug) };
}

async function officeFor(auth: MfExpenseAuth, officeId: string | null | undefined): Promise<string> {
  return resolveMfExpenseOffice(auth, officeId, apiFetch);
}

const officeIdField = z
  .string()
  .nullish()
  .describe("The office (事業者) id from `mf_expense_offices`. Leave out when the person belongs to only one office.");
const pageField = z.number().int().min(1).nullish().describe("Page number (default 1). Results say `next_page` when there are more.");
const dateField = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");

function path(officeId: string, rest: string): string {
  return `/v1/offices/${encodeURIComponent(officeId)}${rest}`;
}

// --- compact shapes (what the model reads) ----------------------------------------

type Raw = Record<string, unknown>;

function asRecord(value: unknown): Raw | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Raw) : null;
}
function str(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}
function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** `{ id, name }` from one of Cloud Expense's embedded objects (name or long_name). */
export function mfExpenseRef(value: unknown): { id: string | null; name: string | null } | null {
  const record = asRecord(value);
  if (!record) return null;
  return { id: str(record.id), name: str(record.name) ?? str(record.long_name) };
}

export type CompactExpense = {
  id: string | null;
  number: number | null;
  date: string | null;
  payee_and_purpose: string | null;
  amount: number | null;
  currency: string | null;
  exchange_rate: number | null;
  tax_amount: number | null;
  memo: string | null;
  expense_item: { id: string | null; name: string | null } | null;
  tax_category: { id: string | null; name: string | null } | null;
  department: { id: string | null; name: string | null } | null;
  project: { id: string | null; name: string | null } | null;
  member: { id: string | null; name: string | null } | null;
  report: { id: string | null; number: number | null; title: string | null; status: string | null } | null;
  status: string | null;
  messages: string[];
  has_receipt: boolean;
  receipt_type: string | null;
  invoice_registration_number: string | null;
  invoice_kind: number | null;
  created_at: string | null;
  updated_at: string | null;
};

export function compactExpense(value: unknown): CompactExpense {
  const raw = asRecord(value) ?? {};
  const report = asRecord(raw.ex_report);
  const currency = str(raw.currency);
  return {
    id: str(raw.id),
    number: num(raw.number),
    date: str(raw.recognized_at),
    payee_and_purpose: str(raw.remark),
    amount: num(raw.value),
    currency,
    exchange_rate: currency && currency !== "JPY" ? num(raw.jpyrate) : null,
    tax_amount: num(raw.excise_value),
    memo: str(raw.memo),
    expense_item: mfExpenseRef(raw.ex_item) ?? (str(raw.ex_item_id) ? { id: str(raw.ex_item_id), name: null } : null),
    tax_category: mfExpenseRef(raw.dr_excise) ?? (str(raw.dr_excise_id) ? { id: str(raw.dr_excise_id), name: null } : null),
    department: mfExpenseRef(raw.dept),
    project: mfExpenseRef(raw.project),
    member: mfExpenseRef(raw.office_member) ?? (str(raw.office_member_id) ? { id: str(raw.office_member_id), name: null } : null),
    report: report
      ? { id: str(report.id), number: num(report.number), title: str(report.title), status: str(report.status) }
      : null,
    status: str(raw.automatic_status),
    messages: [raw.error_message, raw.warning_message, raw.waiting_message].filter(
      (m): m is string => typeof m === "string" && m !== "",
    ),
    has_receipt: Boolean(asRecord(raw.mf_file)),
    receipt_type: str(raw.receipt_type),
    invoice_registration_number: str(raw.invoice_registration_number),
    invoice_kind: num(raw.invoice_kind),
    created_at: str(raw.created_at),
    updated_at: str(raw.updated_at),
  };
}

const REPORT_STATUS: Record<string, string> = {
  unsubmitted: "draft (下書き)",
  waiting_step_one: "waiting for approval, step 1",
  waiting_step_two: "waiting for approval, step 2",
  waiting_step_three: "waiting for approval, step 3",
  waiting_step_four: "waiting for approval, step 4",
  waiting_step_five: "waiting for approval, step 5",
  approved: "approved (承認済)",
  canceled: "withdrawn (取下げ)",
  rejected: "sent back (差戻し)",
};

export function compactReport(value: unknown) {
  const raw = asRecord(value) ?? {};
  const status = str(raw.status);
  const approvals = Array.isArray(raw.ex_report_approvals) ? raw.ex_report_approvals : [];
  const form = Array.isArray(raw.ex_report_form_inputs) ? raw.ex_report_form_inputs : [];
  return {
    id: str(raw.id),
    number: num(raw.number),
    title: str(raw.title),
    status,
    status_label: status ? (REPORT_STATUS[status] ?? status) : null,
    member_id: str(raw.office_member_id),
    report_type_id: str(raw.ex_report_type_id),
    submitted_at: str(raw.submitted_at),
    approved_at: str(raw.approved_at),
    approvals: approvals.map((entry) => {
      const approval = asRecord(entry) ?? {};
      return {
        step: num(approval.step),
        current: approval.is_active === true,
        approved_at: str(approval.approved_at),
        approver: mfExpenseRef(approval.approve_office_member)?.name ?? null,
      };
    }),
    form: form
      .map((entry) => asRecord(entry))
      .filter((entry): entry is Raw => Boolean(entry))
      .map((entry) => ({ label: str(entry.label), value: str(entry.value) })),
  };
}

// --- workspace files -----------------------------------------------------------------

const RECEIPT_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".heic": "image/heic",
  ".heif": "image/heif",
  ".pdf": "application/pdf",
};

export type ReceiptInput = { content: string; content_type: string; filename: string };

/** A receipt from the agent's workspace, base64-encoded the way Cloud Expense takes it. */
export async function readReceipt(agentSlug: string, relPath: string): Promise<ReceiptInput> {
  const contentType = RECEIPT_TYPES[extname(relPath).toLowerCase()];
  if (!contentType) {
    throw new Error(
      `\`${relPath}\` isn't a receipt Cloud Expense takes — use a JPEG, PNG, GIF, HEIC or PDF file.`,
    );
  }
  const abs = resolveContainedWorkspacePath(rootFor(agentSlug), relPath);
  const info = await stat(abs).catch(() => null);
  if (!info?.isFile()) throw new Error(`No file at \`${relPath}\`. Paths are relative to your workspace.`);
  if (info.size === 0) throw new Error(`\`${relPath}\` is empty.`);
  if (info.size > MF_EXPENSE_MAX_RECEIPT_BYTES) {
    throw new Error(
      `\`${relPath}\` is ${(info.size / 1024 / 1024).toFixed(1)} MB; Cloud Expense takes receipts up to ${MF_EXPENSE_MAX_RECEIPT_BYTES / 1024 / 1024} MB.`,
    );
  }
  const bytes = await readFile(abs);
  return { content: bytes.toString("base64"), content_type: contentType, filename: basename(relPath) };
}

// --- mf_expense_offices ------------------------------------------------------------

export const mfExpenseOfficesTool = createTool({
  id: MF_EXPENSE_OFFICES_TOOL_ID,
  description:
    "Which Money Forward クラウド経費 offices (事業者) the signed-in person belongs to, with their member id and role in each (user / approver / administrator). Start here: the office ids and the role decide what the other mf_expense_* tools can do.",
  inputSchema: z.object({}),
  outputSchema: z.object({
    signed_in_as: z.string().nullable(),
    offices: z.array(
      z.object({
        office_id: z.string(),
        name: z.string().nullable(),
        identification_code: z.string().nullable(),
        member_id: z.string().nullable(),
        member_name: z.string().nullable(),
        roles: z.array(z.string()),
      }),
    ),
  }),
  execute: async (_input, context) => {
    const { auth } = await authFor(context, MF_EXPENSE_OFFICES_TOOL_ID);
    const offices = await listMfExpenseOffices(auth, apiFetch);
    const rows = await Promise.all(
      offices.slice(0, 20).map(async (office) => {
        const me = await mfExpenseRequest<Raw>(
          auth,
          { method: "GET", path: `/v2/offices/${encodeURIComponent(office.id)}/me` },
          apiFetch,
        ).catch(() => null);
        const roles = [
          me?.is_ex_user === true ? "user" : null,
          me?.is_ex_authorizer === true ? "approver" : null,
          me?.is_ex_administrator === true ? "administrator" : null,
        ].filter((role): role is string => Boolean(role));
        return {
          office_id: office.id,
          name: office.name,
          identification_code: office.identificationCode,
          member_id: str(me?.id),
          member_name: str(me?.name),
          roles,
        };
      }),
    );
    return { signed_in_as: auth.memberName, offices: rows };
  },
});

// --- mf_expense_masters ------------------------------------------------------------

const MASTER_KINDS = ["expense_items", "tax_categories", "departments", "projects"] as const;
type MasterKind = (typeof MASTER_KINDS)[number];

const MASTER_PATHS: Record<MasterKind, { path: string; key: string; keywordFilter: boolean }> = {
  expense_items: { path: "/ex_items", key: "ex_items", keywordFilter: true },
  tax_categories: { path: "/excises", key: "excises", keywordFilter: false },
  departments: { path: "/depts", key: "depts", keywordFilter: true },
  projects: { path: "/projects", key: "projects", keywordFilter: true },
};

function compactMaster(kind: MasterKind, value: unknown): Record<string, unknown> {
  const raw = asRecord(value) ?? {};
  switch (kind) {
    case "expense_items":
      return {
        id: str(raw.id),
        name: str(raw.name),
        code: str(raw.code),
        active: raw.is_active !== false,
        account: mfExpenseRef(raw.item)?.name ?? null,
        sub_account: mfExpenseRef(raw.sub_item)?.name ?? null,
        default_tax_category_id: str(raw.default_dr_excise_id),
        default_tax_category: mfExpenseRef(raw.default_dr_excise)?.name ?? null,
      };
    case "tax_categories":
      return { id: str(raw.id), name: str(raw.long_name), code: str(raw.code), rate: num(raw.rate) };
    case "departments":
      return {
        id: str(raw.id),
        name: str(raw.name),
        code: str(raw.code),
        active: raw.is_active !== false,
        parent_id: str(raw.parent_id),
      };
    case "projects":
      return {
        id: str(raw.id),
        name: str(raw.name),
        code: str(raw.code),
        active: raw.is_active !== false,
        valid_from: str(raw.valid_from),
        valid_to: str(raw.valid_to),
      };
  }
}

export const mfExpenseMastersTool = createTool({
  id: MF_EXPENSE_MASTERS_TOOL_ID,
  description:
    "Look up Cloud Expense masters — expense items (経費科目, with their default tax category), tax categories (税区分), departments (部門) or projects (プロジェクト) — to get the ids a new or changed expense line needs. Filter by a keyword (name or code). Needs a Cloud Expense administrator.",
  inputSchema: z.object({
    kind: z.enum(MASTER_KINDS).describe("Which master to read."),
    keyword: z.string().nullish().describe("Part of the name or code (prefix match for expense items and projects)."),
    include_inactive: z.boolean().nullish().describe("Also list entries switched off for new lines."),
    page: pageField,
    office_id: officeIdField,
  }),
  outputSchema: z.object({
    office_id: z.string(),
    kind: z.string(),
    items: z.array(z.record(z.string(), z.unknown())),
    next_page: z.number().nullable(),
  }),
  execute: async ({ kind, keyword, include_inactive, page, office_id }, context) => {
    const { auth } = await authFor(context, MF_EXPENSE_MASTERS_TOOL_ID);
    const officeId = await officeFor(auth, office_id);
    const spec = MASTER_PATHS[kind];
    const term = keyword?.trim() || null;
    const body = await mfExpenseRequest<Raw>(
      auth,
      {
        method: "GET",
        path: path(officeId, spec.path),
        query: { page: page ?? 1 },
        filters: spec.keywordFilter && term ? { search_keyword: term } : undefined,
      },
      apiFetch,
    );
    const list = Array.isArray(body?.[spec.key]) ? (body?.[spec.key] as unknown[]) : [];
    let items = list.map((entry) => compactMaster(kind, entry));
    if (!spec.keywordFilter && term) {
      const lower = term.toLowerCase();
      items = items.filter((item) =>
        [item.name, item.code].some((field) => typeof field === "string" && field.toLowerCase().includes(lower)),
      );
    }
    if (!include_inactive) items = items.filter((item) => item.active !== false);
    return { office_id: officeId, kind, items, next_page: mfExpenseNextPage(body?.next) };
  },
});

// --- mf_expense_expenses -----------------------------------------------------------

export const mfExpenseExpensesTool = createTool({
  id: MF_EXPENSE_EXPENSES_TOOL_ID,
  description:
    "Read expense lines (経費明細): the signed-in person's own (scope `mine`), the whole office's (scope `office`, administrator), the lines in one report (`report_id`), or one line by `id`. Filter by date, expense item, department, project, member, amount, whether it's in a report, and whether its journal was exported.",
  inputSchema: z.object({
    scope: z.enum(["mine", "office"]).nullish().describe("`mine` (default): the signed-in person's lines. `office`: everyone's (administrator)."),
    id: z.string().nullish().describe("One line's id — returns just that line."),
    report_id: z.string().nullish().describe("A report's id — returns the lines in that report (administrator or the report's approver)."),
    date_from: dateField.nullish().describe("Lines dated on or after (YYYY-MM-DD)."),
    date_to: dateField.nullish().describe("Lines dated on or before (YYYY-MM-DD)."),
    expense_item_id: z.string().nullish(),
    department_id: z.string().nullish(),
    project_id: z.string().nullish(),
    member_id: z.string().nullish().describe("Only this member's lines (office scope)."),
    min_amount: z.number().nullish(),
    max_amount: z.number().nullish(),
    in_report: z.boolean().nullish().describe("true: only lines already in a report; false: only lines not in any report yet."),
    journal_exported: z.boolean().nullish().describe("Filter on whether the line's journal (仕訳) was already exported."),
    page: pageField,
    office_id: officeIdField,
  }),
  outputSchema: z.object({
    office_id: z.string(),
    expenses: z.array(z.record(z.string(), z.unknown())),
    next_page: z.number().nullable(),
  }),
  execute: async (input, context) => {
    const { auth } = await authFor(context, MF_EXPENSE_EXPENSES_TOOL_ID);
    const officeId = await officeFor(auth, input.office_id);
    const office = (input.scope ?? "mine") === "office";
    if (input.id?.trim()) {
      const one = await mfExpenseRequest<Raw>(
        auth,
        {
          method: "GET",
          path: path(officeId, `${office ? "" : "/me"}/ex_transactions/${encodeURIComponent(input.id.trim())}`),
        },
        apiFetch,
      );
      return { office_id: officeId, expenses: [compactExpense(one)], next_page: null };
    }
    const filters: MfExpenseQuery = {
      recognized_at_from: input.date_from,
      recognized_at_to: input.date_to,
      ex_item_id: input.expense_item_id,
      dept_id: input.department_id,
      project_id: input.project_id,
      office_member_id: input.member_id,
      value_min: input.min_amount,
      value_max: input.max_amount,
      is_reported: input.in_report,
      is_exported: input.journal_exported,
    };
    const listPath = input.report_id?.trim()
      ? path(officeId, `/ex_reports/${encodeURIComponent(input.report_id.trim())}/ex_transactions`)
      : path(officeId, `${office ? "" : "/me"}/ex_transactions`);
    const body = await mfExpenseRequest<Raw>(
      auth,
      { method: "GET", path: listPath, query: { page: input.page ?? 1 }, filters },
      apiFetch,
    );
    const list = Array.isArray(body?.ex_transactions) ? (body?.ex_transactions as unknown[]) : [];
    return { office_id: officeId, expenses: list.map(compactExpense), next_page: mfExpenseNextPage(body?.next) };
  },
});

// --- mf_expense_reports ------------------------------------------------------------

const REPORT_VIEWS = ["mine", "waiting_for_me", "office", "office_waiting"] as const;

export const mfExpenseReportsTool = createTool({
  id: MF_EXPENSE_REPORTS_TOOL_ID,
  description:
    "Read reports (申請): the signed-in person's own (`mine`), the ones waiting for their approval (`waiting_for_me`), the whole office's (`office`, administrator; `kind` narrows to expense reports or pre-approval/other requests, which take date filters), or the office's approval queue (`office_waiting`). Pass `id` for one report, and `with_expenses` to include its lines.",
  inputSchema: z.object({
    view: z.enum(REPORT_VIEWS).nullish().describe("Default `mine`."),
    kind: z
      .enum(["all", "expense", "general"])
      .nullish()
      .describe("Office view only. `all` (default): every report of the last 3 months. `expense`: 経費申請. `general`: 事前・各種申請. Date filters need `expense` or `general`."),
    id: z.string().nullish().describe("One report's id."),
    with_expenses: z.boolean().nullish().describe("With `id`: also return the report's expense lines."),
    submitted_from: dateField.nullish(),
    submitted_to: dateField.nullish(),
    approved_from: dateField.nullish(),
    approved_to: dateField.nullish(),
    page: pageField,
    office_id: officeIdField,
  }),
  outputSchema: z.object({
    office_id: z.string(),
    reports: z.array(z.record(z.string(), z.unknown())),
    expenses: z.array(z.record(z.string(), z.unknown())).nullable(),
    next_page: z.number().nullable(),
  }),
  execute: async (input, context) => {
    const { auth } = await authFor(context, MF_EXPENSE_REPORTS_TOOL_ID);
    const officeId = await officeFor(auth, input.office_id);
    const view = input.view ?? "mine";
    if (input.id?.trim()) {
      const id = encodeURIComponent(input.id.trim());
      const one = await mfExpenseRequest<Raw>(
        auth,
        { method: "GET", path: path(officeId, `${view === "mine" ? "/me" : ""}/ex_reports/${id}`) },
        apiFetch,
      );
      let expenses: CompactExpense[] | null = null;
      if (input.with_expenses) {
        const lines = await mfExpenseRequest<Raw>(
          auth,
          { method: "GET", path: path(officeId, `/ex_reports/${id}/ex_transactions`) },
          apiFetch,
        );
        expenses = (Array.isArray(lines?.ex_transactions) ? (lines?.ex_transactions as unknown[]) : []).map(compactExpense);
      }
      return { office_id: officeId, reports: [compactReport(one)], expenses, next_page: null };
    }
    const dated = Boolean(input.submitted_from || input.submitted_to || input.approved_from || input.approved_to);
    let listPath: string;
    let key = "ex_reports";
    let filters: MfExpenseQuery | undefined;
    if (view === "mine") listPath = path(officeId, "/me/ex_reports");
    else if (view === "waiting_for_me") listPath = path(officeId, "/me/approving_ex_reports");
    else if (view === "office_waiting") listPath = path(officeId, "/approving_ex_reports");
    else {
      const kind = input.kind ?? "all";
      if (kind === "all") {
        if (dated) {
          throw new MfExpenseApiError(
            "Date filters work with `kind` `expense` or `general` — Cloud Expense's all-reports list only covers the last 3 months, unfiltered.",
            400,
          );
        }
        listPath = path(officeId, "/ex_reports");
      } else {
        key = kind === "expense" ? "expense_reports" : "general_reports";
        listPath = path(officeId, `/${key}`);
        filters = {
          submitted_at_from: input.submitted_from ? `${input.submitted_from} 00:00:00 +0900` : undefined,
          submitted_at_to: input.submitted_to ? `${input.submitted_to} 23:59:59 +0900` : undefined,
          approved_at_from: input.approved_from ? `${input.approved_from} 00:00:00 +0900` : undefined,
          approved_at_to: input.approved_to ? `${input.approved_to} 23:59:59 +0900` : undefined,
        };
      }
    }
    const body = await mfExpenseRequest<Raw>(
      auth,
      { method: "GET", path: listPath, query: { page: input.page ?? 1 }, filters },
      apiFetch,
    );
    const list = Array.isArray(body?.[key]) ? (body?.[key] as unknown[]) : [];
    return { office_id: officeId, reports: list.map(compactReport), expenses: null, next_page: mfExpenseNextPage(body?.next) };
  },
});

// --- mf_expense_journals -----------------------------------------------------------

export const mfExpenseJournalsTool = createTool({
  id: MF_EXPENSE_JOURNALS_TOOL_ID,
  description:
    "Read the journal entries (仕訳) Cloud Expense made from expenses: for one line (`expense_id`), one report (`report_id`), or every report's journals in a date range (`date_from`/`date_to`, at most 3 months). Useful to reconcile with クラウド会計. Needs a Cloud Expense administrator.",
  inputSchema: z.object({
    expense_id: z.string().nullish(),
    report_id: z.string().nullish(),
    date_from: dateField.nullish().describe("Journal date on or after (YYYY-MM-DD) — with date_to, for the range mode."),
    date_to: dateField.nullish(),
    page: pageField,
    office_id: officeIdField,
  }),
  outputSchema: z.object({
    office_id: z.string(),
    journals: z.array(z.unknown()),
    next_page: z.number().nullable(),
  }),
  execute: async (input, context) => {
    const modes = [input.expense_id?.trim(), input.report_id?.trim(), input.date_from || input.date_to].filter(Boolean);
    if (modes.length !== 1) {
      throw new Error("Pass exactly one of: `expense_id`, `report_id`, or a `date_from`/`date_to` range.");
    }
    const { auth } = await authFor(context, MF_EXPENSE_JOURNALS_TOOL_ID);
    const officeId = await officeFor(auth, input.office_id);
    if (input.expense_id?.trim()) {
      const one = await mfExpenseRequest<unknown>(
        auth,
        { method: "GET", path: path(officeId, `/ex_transactions/${encodeURIComponent(input.expense_id.trim())}/ex_journal`) },
        apiFetch,
      );
      return { office_id: officeId, journals: one ? [one] : [], next_page: null };
    }
    if (input.report_id?.trim()) {
      const one = await mfExpenseRequest<unknown>(
        auth,
        { method: "GET", path: path(officeId, `/ex_reports/${encodeURIComponent(input.report_id.trim())}/ex_journal`) },
        apiFetch,
      );
      return { office_id: officeId, journals: one ? [one] : [], next_page: null };
    }
    const body = await mfExpenseRequest<Raw>(
      auth,
      {
        method: "GET",
        path: path(officeId, "/ex_journals_by_ex_reports"),
        query: { page: input.page ?? 1 },
        filters: { recognized_at_from: input.date_from, recognized_at_to: input.date_to },
      },
      apiFetch,
    );
    return {
      office_id: officeId,
      journals: Array.isArray(body?.ex_journals) ? (body?.ex_journals as unknown[]) : [],
      next_page: mfExpenseNextPage(body?.next),
    };
  },
});

// --- mf_expense_receipt_file -------------------------------------------------------

const EXTENSION_FOR_TYPE: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/gif": ".gif",
  "image/heic": ".heic",
  "application/pdf": ".pdf",
};

export const mfExpenseReceiptFileTool = createTool({
  id: MF_EXPENSE_RECEIPT_FILE_TOOL_ID,
  description:
    "Save the receipt attached to an expense line into your workspace, so you can look at it (check the amount, date and payee against the line). Scope `mine` for the signed-in person's lines, `office` for anyone's (administrator).",
  inputSchema: z.object({
    expense_id: z.string().describe("The line's id (its `has_receipt` is true)."),
    scope: z.enum(["mine", "office"]).nullish().describe("Default `mine`."),
    workspace_path: z
      .string()
      .nullish()
      .describe("Where to save it, including the filename. Defaults to the current thread's workspace."),
    office_id: officeIdField,
  }),
  outputSchema: z.object({
    workspacePath: z.string(),
    contentType: z.string(),
    sizeBytes: z.number(),
  }),
  execute: async (input, context) => {
    const { slug, auth } = await authFor(context, MF_EXPENSE_RECEIPT_FILE_TOOL_ID);
    const officeId = await officeFor(auth, input.office_id);
    const mine = (input.scope ?? "mine") === "mine";
    const file = await mfExpenseDownload(
      auth,
      path(officeId, `${mine ? "/me" : ""}/ex_transactions/${encodeURIComponent(input.expense_id)}/mf_file`),
      apiFetch,
    );
    if (file.bytes.byteLength > 50 * 1024 * 1024) {
      throw new Error("The receipt is over 50 MB, too big to keep in the workspace.");
    }
    const type = file.contentType.split(";")[0]!.trim().toLowerCase();
    const fallbackName = `receipt-${input.expense_id}${EXTENSION_FOR_TYPE[type] ?? ""}`;
    const filename = (file.filename && basename(file.filename)) || fallbackName;
    const ctx = context as ToolContext;
    const requestContext = ctx?.requestContext?.get
      ? { get: (key: string) => ctx.requestContext!.get!(key) }
      : undefined;
    const relPath = input.workspace_path?.trim() || defaultDestination(requestContext, filename);
    const abs = resolveContainedWorkspacePath(rootFor(slug), relPath);
    await mkdir(dirname(abs), { recursive: true });
    await writeFile(abs, file.bytes);
    return { workspacePath: relPath, contentType: type, sizeBytes: file.bytes.byteLength };
  },
});

// --- writes ------------------------------------------------------------------------

const lineFields = {
  date: dateField.describe("The expense's date (日付), YYYY-MM-DD."),
  amount: z.number().describe("Amount including tax (金額・税込), exactly as on the receipt."),
  payee_and_purpose: z.string().min(1).describe("Payee and what it was for (支払先・内容), e.g. 「JR東日本 新宿→横浜 客先訪問」."),
  expense_item_id: z.string().min(1).describe("The 経費科目 id from `mf_expense_masters`."),
  expense_item_name: z.string().nullish().describe("The 経費科目's name — shown to the person approving."),
  tax_category_id: z.string().nullish().describe("税区分 id; usually the expense item's `default_tax_category_id`."),
  tax_category_name: z.string().nullish().describe("The 税区分's name — shown to the person approving."),
  tax_amount: z.number().int().nullish().describe("消費税額, only when the receipt states it."),
  department_id: z.string().nullish(),
  project_id: z.string().nullish(),
  memo: z.string().nullish().describe("メモ."),
  currency: z.string().length(3).nullish().describe("ISO currency code when not JPY (e.g. USD)."),
  exchange_rate: z.number().positive().nullish().describe("The rate to JPY, only to override Cloud Expense's own rate."),
  invoice_registration_number: z
    .string()
    .regex(/^T\d{13}$/, "T + 13 digits")
    .nullish()
    .describe("The payee's 適格請求書発行事業者登録番号 (T + 13 digits), from the receipt."),
  invoice_kind: z
    .literal([1, 2, 3, 5])
    .nullish()
    .describe("インボイス経過措置: 1 not applicable, 2 qualified invoice, 3 80% deductible, 5 70% deductible."),
  receipt_path: z.string().nullish().describe("A receipt image or PDF in your workspace to attach to the line."),
};

type LineInput = Partial<{
  date: string;
  amount: number;
  payee_and_purpose: string;
  expense_item_id: string;
  tax_category_id: string | null;
  tax_amount: number | null;
  department_id: string | null;
  project_id: string | null;
  memo: string | null;
  currency: string | null;
  exchange_rate: number | null;
  invoice_registration_number: string | null;
  invoice_kind: 1 | 2 | 3 | 5 | null;
}>;

/** The `ex_transaction` body Cloud Expense takes, from the tool's friendlier names. */
export function exTransactionBody(input: LineInput, receipt: ReceiptInput | null): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  const set = (key: string, value: unknown) => {
    if (value !== undefined && value !== null && value !== "") body[key] = value;
  };
  set("recognized_at", input.date);
  set("value", input.amount);
  set("remark", input.payee_and_purpose);
  set("ex_item_id", input.expense_item_id);
  set("dr_excise_id", input.tax_category_id);
  set("excise_value", input.tax_amount);
  set("dept_id", input.department_id);
  set("project_id", input.project_id);
  set("memo", input.memo);
  set("currency", input.currency?.toUpperCase());
  if (typeof input.exchange_rate === "number") {
    body.jpyrate = input.exchange_rate;
    body.use_custom_jpy_rate = true;
  }
  set("invoice_registration_number", input.invoice_registration_number);
  set("invoice_kind", input.invoice_kind);
  if (receipt) body.receipt_input = receipt;
  return body;
}

const expenseOutput = z.object({ office_id: z.string(), expense: z.record(z.string(), z.unknown()) });

export const mfExpenseAddExpenseTool = createTool({
  id: MF_EXPENSE_ADD_EXPENSE_TOOL_ID,
  description:
    "Add an expense line (経費明細) to the signed-in person's own Cloud Expense, optionally with a receipt from your workspace. Use only within the person's instructions; ask in chat first if confirmation is needed. The line stays unsubmitted until the person puts it in a report in Cloud Expense.",
  inputSchema: z.object({ ...lineFields, office_id: officeIdField }),
  outputSchema: expenseOutput,
  execute: async (input, context) => {
    const { slug, auth } = await authFor(context, MF_EXPENSE_ADD_EXPENSE_TOOL_ID);
    const officeId = await officeFor(auth, input.office_id);
    const receipt = input.receipt_path?.trim() ? await readReceipt(slug, input.receipt_path.trim()) : null;
    const created = await mfExpenseRequest<Raw>(
      auth,
      {
        method: "POST",
        path: path(officeId, "/me/ex_transactions"),
        body: { ex_transaction: exTransactionBody(input, receipt) },
        timeoutMs: 60_000,
      },
      apiFetch,
    );
    return { office_id: officeId, expense: compactExpense(created) };
  },
});

export const mfExpenseUpdateExpenseTool = createTool({
  id: MF_EXPENSE_UPDATE_EXPENSE_TOOL_ID,
  description:
    "Change one of the signed-in person's own expense lines — only the fields you pass change; `receipt_path` attaches a receipt. Use only within the person's instructions; ask in chat first if confirmation is needed. Cloud Expense refuses lines already in a submitted report.",
  inputSchema: z.object({
    expense_id: z.string().min(1).describe("The line's id."),
    date: lineFields.date.nullish(),
    amount: lineFields.amount.nullish(),
    payee_and_purpose: lineFields.payee_and_purpose.nullish(),
    expense_item_id: lineFields.expense_item_id.nullish(),
    expense_item_name: lineFields.expense_item_name,
    tax_category_id: lineFields.tax_category_id,
    tax_category_name: lineFields.tax_category_name,
    tax_amount: lineFields.tax_amount,
    department_id: lineFields.department_id,
    project_id: lineFields.project_id,
    memo: lineFields.memo,
    currency: lineFields.currency,
    exchange_rate: lineFields.exchange_rate,
    invoice_registration_number: lineFields.invoice_registration_number,
    invoice_kind: lineFields.invoice_kind,
    receipt_path: lineFields.receipt_path,
    office_id: officeIdField,
  }),
  outputSchema: expenseOutput,
  execute: async (input, context) => {
    const { slug, auth } = await authFor(context, MF_EXPENSE_UPDATE_EXPENSE_TOOL_ID);
    const receipt = input.receipt_path?.trim() ? await readReceipt(slug, input.receipt_path.trim()) : null;
    const { expense_id, office_id, ...fields } = input;
    const body = exTransactionBody(
      {
        ...fields,
        date: fields.date ?? undefined,
        amount: fields.amount ?? undefined,
        payee_and_purpose: fields.payee_and_purpose ?? undefined,
        expense_item_id: fields.expense_item_id ?? undefined,
      },
      receipt,
    );
    if (Object.keys(body).length === 0) throw new Error("Pass at least one field to change.");
    const officeId = await officeFor(auth, office_id);
    const updated = await mfExpenseRequest<Raw>(
      auth,
      {
        method: "PUT",
        path: path(officeId, `/me/ex_transactions/${encodeURIComponent(expense_id)}`),
        body: { ex_transaction: body },
        timeoutMs: 60_000,
      },
      apiFetch,
    );
    return { office_id: officeId, expense: compactExpense(updated) };
  },
});

export const mfExpenseDeleteExpenseTool = createTool({
  id: MF_EXPENSE_DELETE_EXPENSE_TOOL_ID,
  description:
    "Delete one of the signed-in person's own expense lines. Use only within the person's instructions; ask in chat first if confirmation is needed. Can't be undone; Cloud Expense refuses lines already in a submitted report.",
  inputSchema: z.object({
    expense_id: z.string().min(1).describe("The line's id."),
    summary: z.string().nullish().describe("The line in words (date, payee, amount) — shown to the person approving."),
    reason: z.string().nullish().describe("Why it should go, in one sentence — shown to the person approving."),
    office_id: officeIdField,
  }),
  outputSchema: z.object({ office_id: z.string(), expense_id: z.string(), deleted: z.boolean() }),
  execute: async ({ expense_id, office_id }, context) => {
    const { auth } = await authFor(context, MF_EXPENSE_DELETE_EXPENSE_TOOL_ID);
    const officeId = await officeFor(auth, office_id);
    await mfExpenseRequest<unknown>(
      auth,
      { method: "DELETE", path: path(officeId, `/me/ex_transactions/${encodeURIComponent(expense_id)}`) },
      apiFetch,
    );
    return { office_id: officeId, expense_id, deleted: true };
  },
});

const PROCESS_TYPES = { ocr: "2", none: "0" } as const;

export const mfExpenseUploadReceiptsTool = createTool({
  id: MF_EXPENSE_UPLOAD_RECEIPTS_TOOL_ID,
  description:
    "Upload receipts (images or PDFs from your workspace) to the signed-in person's Cloud Expense, which creates an expense line for each — by default it reads them by OCR and fills the lines in a little later. Use only within the person's instructions; ask in chat first if confirmation is needed.",
  inputSchema: z.object({
    files: z.array(z.string().min(1)).min(1).max(10).describe("1–10 receipt files in your workspace."),
    processing: z
      .enum(["ocr", "none"])
      .nullish()
      .describe("`ocr` (default): Cloud Expense reads each receipt and fills the line. `none`: just create the lines with the image for the person to fill in."),
    split_pdf: z.boolean().nullish().describe("Split a multi-page PDF into one line per page."),
    office_id: officeIdField,
  }),
  outputSchema: z.object({
    office_id: z.string(),
    uploaded: z.array(
      z.object({
        file: z.string(),
        expenses: z.array(z.record(z.string(), z.unknown())),
        error: z.string().nullable(),
      }),
    ),
    note: z.string(),
  }),
  execute: async ({ files, processing, split_pdf, office_id }, context) => {
    const { slug, auth } = await authFor(context, MF_EXPENSE_UPLOAD_RECEIPTS_TOOL_ID);
    // Read every file before sending any, so a bad path doesn't leave half uploaded.
    const receipts = await Promise.all(files.map((file) => readReceipt(slug, file.trim())));
    const officeId = await officeFor(auth, office_id);
    const uploaded: { file: string; expenses: CompactExpense[]; error: string | null }[] = [];
    for (const [index, receipt] of receipts.entries()) {
      try {
        const body = await mfExpenseRequest<Raw>(
          auth,
          {
            method: "POST",
            path: path(officeId, "/me/upload_receipt"),
            body: {
              ...receipt,
              process_type: PROCESS_TYPES[processing ?? "ocr"],
              ...(split_pdf ? { split_pdf: true } : {}),
            },
            timeoutMs: 90_000,
          },
          apiFetch,
        );
        const lines = Array.isArray(body?.ex_transactions) ? (body?.ex_transactions as unknown[]) : [];
        uploaded.push({ file: files[index]!, expenses: lines.map(compactExpense), error: null });
      } catch (err) {
        uploaded.push({ file: files[index]!, expenses: [], error: err instanceof Error ? err.message : String(err) });
      }
    }
    return {
      office_id: officeId,
      uploaded,
      note:
        (processing ?? "ocr") === "ocr"
          ? "Cloud Expense fills the lines by OCR in a little while (status `waiting_for_ocr_input` until then). Check them with `mf_expense_expenses` before telling the person they're done; a failed file was not uploaded."
          : "The lines were created with the receipt images; the person fills in the amounts in Cloud Expense.",
    };
  },
});

export const mfExpenseReviewReportTool = createTool({
  id: MF_EXPENSE_REVIEW_REPORT_TOOL_ID,
  description:
    "Approve (承認) or send back (差戻し) a report waiting for the signed-in person's approval, with a message. Use only within the person's instructions; ask in chat first if confirmation is needed. Only on the person's clear instruction for this report — read it and its lines with `mf_expense_reports` first.",
  inputSchema: z.object({
    report_id: z.string().min(1).describe("The report's id, from `mf_expense_reports` (view `waiting_for_me`)."),
    decision: z.enum(["approve", "send_back"]),
    message: z.string().nullish().describe("The comment the applicant sees (承認メッセージ / 差戻メッセージ)."),
    send_back_to_step: z
      .number()
      .int()
      .min(1)
      .max(10)
      .nullish()
      .describe("Send back only to this approval step; leave out to send it all the way back to the applicant."),
    report_title: z.string().nullish().describe("The report in words (number, applicant, title, total) — shown to the person approving."),
    office_id: officeIdField,
  }),
  outputSchema: z.object({ office_id: z.string(), report: z.record(z.string(), z.unknown()) }),
  execute: async ({ report_id, decision, message, send_back_to_step, office_id }, context) => {
    const { auth } = await authFor(context, MF_EXPENSE_REVIEW_REPORT_TOOL_ID);
    const officeId = await officeFor(auth, office_id);
    const action = decision === "approve" ? "approve" : "disapprove";
    const report = await mfExpenseRequest<Raw>(
      auth,
      {
        method: "POST",
        path: path(officeId, `/me/approving_ex_reports/${encodeURIComponent(report_id)}/${action}`),
        body: {
          message: message ?? "",
          ...(decision === "send_back" && send_back_to_step ? { wf_step: send_back_to_step } : {}),
        },
      },
      apiFetch,
    );
    return { office_id: officeId, report: compactReport(report) };
  },
});
