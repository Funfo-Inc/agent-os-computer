import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";

import { TOOL_AUTH_REQUIREMENTS } from "./auth-requirements.js";
import {
  MfExpenseApiError,
  clearMfExpenseOfficeCache,
  describeMfExpenseError,
  mfExpenseNextPage,
  mfExpenseUrl,
  resolveMfExpenseOffice,
  type FetchLike,
  type MfExpenseAuth,
} from "./mf-expense-api.js";
import {
  MF_EXPENSE_TOOL_IDS,
  MF_EXPENSE_WRITE_TOOL_IDS,
  compactExpense,
  compactReport,
  exTransactionBody,
  mfExpenseAddExpenseTool,
  mfExpenseDeleteExpenseTool,
  mfExpenseExpensesTool,
  mfExpenseMastersTool,
  mfExpenseReceiptFileTool,
  mfExpenseReportsTool,
  mfExpenseReviewReportTool,
  mfExpenseUpdateExpenseTool,
  mfExpenseUploadReceiptsTool,
  setMfExpenseTestHooks,
} from "./mf-expense.js";

const AUTH: MfExpenseAuth = {
  accessToken: "token-abc",
  expiresAt: Date.now() + 30 * 86_400_000,
  memberName: "田中 芽衣",
  officeName: "株式会社サンプル",
};

const BASE = "https://expense.moneyforward.com/api/external";
const OFFICE = "OFF1ce-Id_1";

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };

/** A scripted Cloud Expense: each route matches a call and answers it. */
function fakeExpense(
  routes: Array<{ match: (call: Call) => boolean; respond: (call: Call) => Response }>,
): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl: FetchLike = async (url, init) => {
    const headers: Record<string, string> = {};
    for (const [key, value] of Object.entries((init.headers ?? {}) as Record<string, string>)) {
      headers[key.toLowerCase()] = value;
    }
    let body: unknown = init.body;
    if (typeof init.body === "string") {
      try {
        body = JSON.parse(init.body);
      } catch {
        body = init.body;
      }
    }
    const call: Call = { url, method: init.method ?? "GET", headers, body };
    calls.push(call);
    const route = routes.find((candidate) => candidate.match(call));
    if (!route) return new Response(JSON.stringify({ messages: [`unexpected ${call.method} ${url}`] }), { status: 599 });
    return route.respond(call);
  };
  return { fetch: fetchImpl, calls };
}

const json = (body: unknown, init: ResponseInit = {}) =>
  new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" }, ...init });

const oneOffice = {
  match: (call: Call) => call.url.startsWith(`${BASE}/v1/offices?`) || call.url === `${BASE}/v1/offices`,
  respond: () => json({ offices: [{ id: OFFICE, name: "株式会社サンプル", identification_code: "1234" }], next: null }),
};

const SLUG = "moneyforward-abc123";
let root = "";
const context = { requestContext: { get: (key: string) => (key === "agent_slug" ? SLUG : undefined) } };

before(() => {
  root = mkdtempSync(join(tmpdir(), "mf-expense-"));
  mkdirSync(join(root, "agents", SLUG, "users", "mei", "workspace"), { recursive: true });
});

beforeEach(() => {
  clearMfExpenseOfficeCache();
});

after(() => {
  setMfExpenseTestHooks(null);
});

function useFake(routes: Parameters<typeof fakeExpense>[0]) {
  const fake = fakeExpense(routes);
  setMfExpenseTestHooks({
    tokenFetch: async (slug) => {
      assert.equal(slug, SLUG, "the bound agent's own sign-in is used");
      return AUTH;
    },
    fetch: fake.fetch,
    agentRoot: (slug) => join(root, "agents", slug),
  });
  return fake;
}

describe("requests", () => {
  it("sends filters as query_object[...] and drops empty values", () => {
    const url = new URL(
      mfExpenseUrl("/v1/offices/x/me/ex_transactions", { page: 2 }, {
        recognized_at_from: "2026-10-01",
        is_reported: false,
        value_min: null,
        dept_id: "",
      }),
    );
    assert.equal(url.searchParams.get("page"), "2");
    assert.equal(url.searchParams.get("query_object[recognized_at_from]"), "2026-10-01");
    assert.equal(url.searchParams.get("query_object[is_reported]"), "false");
    assert.equal(url.searchParams.has("query_object[value_min]"), false);
    assert.equal(url.searchParams.has("query_object[dept_id]"), false);
  });

  it("reads the next page out of the `next` path", () => {
    assert.equal(mfExpenseNextPage("/api/external/v1/offices/x/ex_items?page=3"), 3);
    assert.equal(mfExpenseNextPage(null), null);
    assert.equal(mfExpenseNextPage(""), null);
  });

  it("explains errors in words the agent can act on", () => {
    const expired = describeMfExpenseError(401, { messages: ["invalid token"] });
    assert.equal(expired.needsReconnect, true);
    assert.match(expired.message, /request_connection/);
    assert.match(expired.message, /'mf-expense'/);
    assert.match(describeMfExpenseError(403, { messages: ["権限がありません"] }).message, /administrator.*権限がありません|権限がありません.*administrator/s);
    assert.match(describeMfExpenseError(422, { messages: ["金額を入力してください", "日付が不正です"] }).message, /金額を入力してください \/ 日付が不正です/);
    assert.equal(describeMfExpenseError(500, "boom").needsReconnect, false);
  });
});

describe("offices", () => {
  it("uses the only office, and lists them all when there are several", async () => {
    const single = fakeExpense([oneOffice]);
    assert.equal(await resolveMfExpenseOffice(AUTH, null, single.fetch), OFFICE);
    assert.equal(await resolveMfExpenseOffice(AUTH, "given", single.fetch), "given");

    clearMfExpenseOfficeCache();
    const several = fakeExpense([
      {
        match: (call) => call.url.includes("/v1/offices"),
        respond: () => json({ offices: [{ id: "a", name: "本社" }, { id: "b", name: "子会社" }] }),
      },
    ]);
    await assert.rejects(resolveMfExpenseOffice(AUTH, undefined, several.fetch), (err: Error) => {
      assert.ok(err instanceof MfExpenseApiError);
      assert.match(err.message, /本社 → a; 子会社 → b/);
      return true;
    });
  });
});

describe("compact shapes", () => {
  it("keeps amounts and dates exactly and names the embedded objects", () => {
    const line = compactExpense({
      id: "tx1",
      number: 42,
      recognized_at: "2026-11-01",
      remark: "JR東日本 新宿→横浜",
      value: 1234.5,
      currency: "JPY",
      jpyrate: 1,
      excise_value: 112,
      ex_item: { id: "item1", name: "旅費交通費" },
      dr_excise: { id: "tax10", long_name: "課税仕入 10%" },
      ex_report: { id: "r1", number: 7, title: "11月分", status: "unsubmitted" },
      automatic_status: "manual",
      warning_message: "領収書がありません",
      mf_file: null,
    });
    assert.equal(line.amount, 1234.5);
    assert.equal(line.date, "2026-11-01");
    assert.equal(line.exchange_rate, null, "no rate shown for yen");
    assert.deepEqual(line.expense_item, { id: "item1", name: "旅費交通費" });
    assert.deepEqual(line.tax_category, { id: "tax10", name: "課税仕入 10%" });
    assert.deepEqual(line.report, { id: "r1", number: 7, title: "11月分", status: "unsubmitted" });
    assert.deepEqual(line.messages, ["領収書がありません"]);
    assert.equal(line.has_receipt, false);
  });

  it("labels report statuses and approvals", () => {
    const report = compactReport({
      id: "r1",
      number: 7,
      title: "11月分",
      status: "waiting_step_two",
      ex_report_approvals: [{ step: 1, is_active: false, approved_at: "2026-11-02", approve_office_member: { name: "佐藤" } }],
      ex_report_form_inputs: [{ label: "目的", value: "客先訪問" }],
    });
    assert.equal(report.status_label, "waiting for approval, step 2");
    assert.deepEqual(report.approvals, [{ step: 1, current: false, approved_at: "2026-11-02", approver: "佐藤" }]);
    assert.deepEqual(report.form, [{ label: "目的", value: "客先訪問" }]);
  });

  it("maps the friendly names onto Cloud Expense's fields", () => {
    assert.deepEqual(
      exTransactionBody(
        {
          date: "2026-11-01",
          amount: 980,
          payee_and_purpose: "カフェ 打合せ",
          expense_item_id: "item2",
          tax_category_id: "tax8",
          department_id: null,
          memo: "",
          currency: "usd",
          exchange_rate: 151.2,
          invoice_registration_number: "T1234567890123",
          invoice_kind: 2,
        },
        null,
      ),
      {
        recognized_at: "2026-11-01",
        value: 980,
        remark: "カフェ 打合せ",
        ex_item_id: "item2",
        dr_excise_id: "tax8",
        currency: "USD",
        jpyrate: 151.2,
        use_custom_jpy_rate: true,
        invoice_registration_number: "T1234567890123",
        invoice_kind: 2,
      },
    );
  });
});

describe("tools", () => {
  it("are all connection-lane tools, and every write waits for approval", async () => {
    for (const id of MF_EXPENSE_TOOL_IDS) {
      assert.equal(TOOL_AUTH_REQUIREMENTS[id]?.lane, "mf-expense", `${id} needs the mf-expense lane`);
    }
    const writes = [
      mfExpenseAddExpenseTool,
      mfExpenseUpdateExpenseTool,
      mfExpenseDeleteExpenseTool,
      mfExpenseUploadReceiptsTool,
      mfExpenseReviewReportTool,
    ];
    assert.deepEqual(writes.map((tool) => tool.id), [...MF_EXPENSE_WRITE_TOOL_IDS]);
    for (const tool of writes) {
      assert.equal(tool.requireApproval, false, "confirmation never suspends a tool");
    }
    for (const tool of [mfExpenseExpensesTool, mfExpenseMastersTool, mfExpenseReportsTool, mfExpenseReceiptFileTool]) {
      assert.ok(!tool.requireApproval, `${tool.id} reads without asking`);
    }
  });

  it("lists the person's own lines with filters", async () => {
    const fake = useFake([
      oneOffice,
      {
        match: (call) => call.url.startsWith(`${BASE}/v1/offices/${OFFICE}/me/ex_transactions?`),
        respond: () =>
          json({ ex_transactions: [{ id: "tx1", value: 500, recognized_at: "2026-11-03" }], next: "/x?page=2" }),
      },
    ]);
    const result = (await mfExpenseExpensesTool.execute!(
      { date_from: "2026-11-01", in_report: false },
      context as never,
    )) as unknown as { expenses: Array<{ id: string; amount: number }>; next_page: number | null };
    assert.equal(result.expenses[0]?.amount, 500);
    assert.equal(result.next_page, 2);
    const listCall = fake.calls.find((call) => call.url.includes("/me/ex_transactions"))!;
    const url = new URL(listCall.url);
    assert.equal(url.searchParams.get("query_object[recognized_at_from]"), "2026-11-01");
    assert.equal(url.searchParams.get("query_object[is_reported]"), "false");
    assert.equal(listCall.headers.authorization, "Bearer token-abc");
  });

  it("filters tax categories by keyword itself (the API has no filter there)", async () => {
    useFake([
      oneOffice,
      {
        match: (call) => call.url.includes(`/v1/offices/${OFFICE}/excises`),
        respond: () =>
          json({
            excises: [
              { id: "t8", long_name: "課税仕入 8%（軽減）", rate: 0.08 },
              { id: "t10", long_name: "課税仕入 10%", rate: 0.1 },
            ],
          }),
      },
    ]);
    const result = (await mfExpenseMastersTool.execute!(
      { kind: "tax_categories", keyword: "10%" },
      context as never,
    )) as unknown as { items: Array<{ id: string }> };
    assert.deepEqual(result.items.map((item) => item.id), ["t10"]);
  });

  it("adds a line with the receipt attached as base64", async () => {
    const rel = "users/mei/workspace/receipt.png";
    writeFileSync(join(root, "agents", SLUG, rel), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    const fake = useFake([
      oneOffice,
      {
        match: (call) => call.method === "POST" && call.url === `${BASE}/v1/offices/${OFFICE}/me/ex_transactions`,
        respond: (call) => {
          const sent = (call.body as { ex_transaction: Record<string, unknown> }).ex_transaction;
          return json({ id: "tx9", value: sent.value, recognized_at: sent.recognized_at, mf_file: { id: "f1" } });
        },
      },
    ]);
    const result = (await mfExpenseAddExpenseTool.execute!(
      {
        date: "2026-11-05",
        amount: 1540,
        payee_and_purpose: "タクシー 客先から駅",
        expense_item_id: "item1",
        expense_item_name: "旅費交通費",
        tax_category_id: "tax10",
        receipt_path: rel,
      },
      context as never,
    )) as unknown as { expense: { id: string; has_receipt: boolean } };
    assert.equal(result.expense.id, "tx9");
    assert.equal(result.expense.has_receipt, true);
    const post = fake.calls.find((call) => call.method === "POST")!;
    const sent = (post.body as { ex_transaction: Record<string, unknown> }).ex_transaction;
    assert.equal(sent.remark, "タクシー 客先から駅");
    assert.equal(sent.ex_item_id, "item1");
    assert.equal("expense_item_name" in sent, false, "display-only names never reach Cloud Expense");
    assert.deepEqual(sent.receipt_input, { content: "iVBORw==", content_type: "image/png", filename: "receipt.png" });
  });

  it("refuses a receipt outside the workspace or of the wrong type before sending anything", async () => {
    const fake = useFake([oneOffice]);
    await assert.rejects(
      mfExpenseUploadReceiptsTool.execute!({ files: ["../../etc/passwd.png"] }, context as never),
      /escapes the workspace/,
    );
    await assert.rejects(
      mfExpenseUploadReceiptsTool.execute!({ files: ["users/mei/workspace/notes.txt"] }, context as never),
      /isn't a receipt/,
    );
    assert.equal(fake.calls.filter((call) => call.method === "POST").length, 0);
  });

  it("uploads receipts for OCR and reports a failed file without stopping the rest", async () => {
    const dir = join(root, "agents", SLUG, "users/mei/workspace");
    writeFileSync(join(dir, "a.pdf"), "%PDF-1.4 a");
    writeFileSync(join(dir, "b.jpg"), Buffer.from([0xff, 0xd8, 0xff]));
    let n = 0;
    const fake = useFake([
      oneOffice,
      {
        match: (call) => call.method === "POST" && call.url.endsWith("/me/upload_receipt"),
        respond: () => {
          n += 1;
          return n === 1
            ? json({ mf_files: [{ id: "f1" }], ex_transactions: [{ id: "txA", automatic_status: "waiting_for_ocr_input" }] })
            : json({ messages: ["ファイル形式が不正です"] }, { status: 422 });
        },
      },
    ]);
    const result = (await mfExpenseUploadReceiptsTool.execute!(
      { files: ["users/mei/workspace/a.pdf", "users/mei/workspace/b.jpg"], split_pdf: true },
      context as never,
    )) as unknown as { uploaded: Array<{ file: string; expenses: Array<{ status: string }>; error: string | null }> };
    assert.equal(result.uploaded[0]?.expenses[0]?.status, "waiting_for_ocr_input");
    assert.match(result.uploaded[1]?.error ?? "", /ファイル形式が不正です/);
    const first = fake.calls.find((call) => call.method === "POST")!.body as Record<string, unknown>;
    assert.equal(first.process_type, "2", "OCR by default");
    assert.equal(first.split_pdf, true);
    assert.equal(first.content_type, "application/pdf");
    assert.equal(first.filename, "a.pdf");
  });

  it("updates only the fields given, and needs at least one", async () => {
    const fake = useFake([
      oneOffice,
      {
        match: (call) => call.method === "PUT",
        respond: (call) => json({ id: "tx1", ...((call.body as { ex_transaction: object }).ex_transaction) }),
      },
    ]);
    await assert.rejects(mfExpenseUpdateExpenseTool.execute!({ expense_id: "tx1" }, context as never), /at least one field/);
    await mfExpenseUpdateExpenseTool.execute!({ expense_id: "tx1", memo: "差額は自己負担" }, context as never);
    const put = fake.calls.find((call) => call.method === "PUT")!;
    assert.equal(put.url, `${BASE}/v1/offices/${OFFICE}/me/ex_transactions/tx1`);
    assert.deepEqual(put.body, { ex_transaction: { memo: "差額は自己負担" } });
  });

  it("deletes the person's own line", async () => {
    const fake = useFake([oneOffice, { match: (call) => call.method === "DELETE", respond: () => new Response(null, { status: 204 }) }]);
    const result = await mfExpenseDeleteExpenseTool.execute!({ expense_id: "tx1", office_id: OFFICE }, context as never);
    assert.deepEqual(result, { office_id: OFFICE, expense_id: "tx1", deleted: true });
    assert.equal(fake.calls.find((call) => call.method === "DELETE")?.url, `${BASE}/v1/offices/${OFFICE}/me/ex_transactions/tx1`);
  });

  it("approves and sends back through the approver's own queue", async () => {
    const fake = useFake([
      oneOffice,
      { match: (call) => call.method === "POST", respond: () => json({ id: "r1", status: "approved" }) },
    ]);
    await mfExpenseReviewReportTool.execute!({ report_id: "r1", decision: "approve", message: "確認しました" }, context as never);
    await mfExpenseReviewReportTool.execute!(
      { report_id: "r2", decision: "send_back", message: "領収書を添付してください", send_back_to_step: 1 },
      context as never,
    );
    const posts = fake.calls.filter((call) => call.method === "POST");
    assert.equal(posts[0]?.url, `${BASE}/v1/offices/${OFFICE}/me/approving_ex_reports/r1/approve`);
    assert.deepEqual(posts[0]?.body, { message: "確認しました" });
    assert.equal(posts[1]?.url, `${BASE}/v1/offices/${OFFICE}/me/approving_ex_reports/r2/disapprove`);
    assert.deepEqual(posts[1]?.body, { message: "領収書を添付してください", wf_step: 1 });
  });

  it("refuses date filters on the unfiltered all-reports list", async () => {
    useFake([oneOffice]);
    await assert.rejects(
      mfExpenseReportsTool.execute!({ view: "office", submitted_from: "2026-10-01" }, context as never),
      /`expense` or `general`/,
    );
  });

  it("saves a receipt into the workspace", async () => {
    useFake([
      oneOffice,
      {
        match: (call) => call.url.endsWith("/me/ex_transactions/tx1/mf_file"),
        respond: () =>
          new Response(Buffer.from("%PDF-1.4 receipt"), {
            status: 200,
            headers: { "content-type": "application/pdf", "content-disposition": 'attachment; filename="r.pdf"' },
          }),
      },
    ]);
    const result = (await mfExpenseReceiptFileTool.execute!(
      { expense_id: "tx1", workspace_path: "users/mei/workspace/saved/r.pdf" },
      context as never,
    )) as unknown as { workspacePath: string; contentType: string; sizeBytes: number };
    assert.equal(result.contentType, "application/pdf");
    assert.equal(
      readFileSync(join(root, "agents", SLUG, "users/mei/workspace/saved/r.pdf"), "utf8"),
      "%PDF-1.4 receipt",
    );
  });
});
