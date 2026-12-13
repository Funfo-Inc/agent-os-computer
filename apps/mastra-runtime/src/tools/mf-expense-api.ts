/**
 * Money Forward クラウド経費 external API client for the `mf_expense_*` tools —
 * acting as the person who signed in on the agent's Cloud Expense card (the
 * `mf-expense` connection lane), through the customer's own API app.
 *
 * Reference: https://expense.moneyforward.com/api/index.html (Swagger 2.0,
 * /api/index.json) and https://github.com/moneyforward/expense-api-doc.
 *
 * What the API does NOT offer, so no tool pretends to: creating or submitting
 * a report (申請) — people submit from Cloud Expense itself; editing lines that
 * are already in a submitted report; and anything for クラウド会計 (that is
 * the Money Forward MCP connection).
 *
 * The token comes from the control plane per call (`/api/runtime/mf-expense/
 * token`) and is never stored here; the refresh token and the app's keys stay
 * on the control plane.
 */

export const MF_EXPENSE_API_BASE = "https://expense.moneyforward.com/api/external";

/** Largest receipt the upload tools send (Cloud Expense rejects bigger files). */
export const MF_EXPENSE_MAX_RECEIPT_BYTES = 10 * 1024 * 1024;

export type MfExpenseAuth = {
  accessToken: string;
  /** Epoch ms when the access token stops working (the control plane renews it). */
  expiresAt: number;
  memberName: string | null;
  officeName: string | null;
};

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

// --- errors ------------------------------------------------------------------------

export class MfExpenseApiError extends Error {
  readonly status: number;
  /** The sign-in is gone: show the Cloud Expense card. */
  readonly needsReconnect: boolean;
  constructor(message: string, status: number, needsReconnect = false) {
    super(message);
    this.name = "MfExpenseApiError";
    this.status = status;
    this.needsReconnect = needsReconnect;
  }
}

const RECONNECT_HINT =
  "Call `request_connection` with lane 'mf-expense' to show the Cloud Expense card so the person can sign in again, then end your turn.";

/** Cloud Expense's ErrorModel is `{ messages: string[] }`; fall back to raw text. */
export function mfExpenseErrorText(body: unknown): string {
  if (body && typeof body === "object") {
    const record = body as Record<string, unknown>;
    if (Array.isArray(record.messages)) {
      return record.messages.filter((m): m is string => typeof m === "string").join(" / ");
    }
    if (typeof record.error_description === "string") return record.error_description;
    if (typeof record.error === "string") return record.error;
    if (typeof record.message === "string") return record.message;
  }
  return typeof body === "string" ? body.slice(0, 300) : "";
}

/** Turn a Cloud Expense error response into a message the agent can act on. */
export function describeMfExpenseError(status: number, body: unknown): MfExpenseApiError {
  const detail = mfExpenseErrorText(body);
  if (status === 401) {
    return new MfExpenseApiError(
      `Cloud Expense no longer accepts this agent's sign-in (it was revoked, or the app was deleted). ${RECONNECT_HINT}`,
      status,
      true,
    );
  }
  if (status === 403) {
    return new MfExpenseApiError(
      `Cloud Expense refused: the signed-in person's role doesn't allow this${detail ? ` (${detail})` : ""}. Lists of the whole office, masters and journals need a Cloud Expense administrator; approving needs the person to be that report's approver. Say so plainly — don't retry.`,
      status,
    );
  }
  if (status === 404) {
    return new MfExpenseApiError(
      `Cloud Expense found nothing there${detail ? ` (${detail})` : ""} — check the office and the id (ids come from this agent's earlier results, never guessed).`,
      status,
    );
  }
  if (status === 400 || status === 422) {
    return new MfExpenseApiError(
      `Cloud Expense rejected the values${detail ? `: ${detail}` : ` (HTTP ${status})`}. Show this to the person as it is and fix the values with them — don't work around it.`,
      status,
    );
  }
  if (status === 429) {
    return new MfExpenseApiError("Cloud Expense is limiting requests right now. Wait a minute before trying again.", status);
  }
  if (status >= 500) {
    return new MfExpenseApiError(
      `Cloud Expense had a problem on its side (HTTP ${status}${detail ? `, ${detail}` : ""}). Nothing may have changed — check before trying again.`,
      status,
    );
  }
  return new MfExpenseApiError(`Cloud Expense answered HTTP ${status}${detail ? `: ${detail}` : ""}.`, status);
}

// --- requests ----------------------------------------------------------------------

export type MfExpenseQuery = Record<string, string | number | boolean | null | undefined>;

export type MfExpenseRequest = {
  method: "GET" | "POST" | "PUT" | "DELETE";
  /** Path under the API base, e.g. `/v1/offices`. */
  path: string;
  /** Plain params (`page`) and filters; filter keys are sent as `query_object[key]`. */
  query?: MfExpenseQuery;
  filters?: MfExpenseQuery;
  body?: unknown;
  timeoutMs?: number;
};

export function mfExpenseUrl(path: string, query?: MfExpenseQuery, filters?: MfExpenseQuery): string {
  const url = new URL(`${MF_EXPENSE_API_BASE}${path}`);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== null && value !== undefined && value !== "") url.searchParams.set(key, String(value));
  }
  for (const [key, value] of Object.entries(filters ?? {})) {
    if (value !== null && value !== undefined && value !== "") {
      url.searchParams.set(`query_object[${key}]`, String(value));
    }
  }
  return url.toString();
}

export async function mfExpenseRequest<T>(
  auth: Pick<MfExpenseAuth, "accessToken">,
  request: MfExpenseRequest,
  fetchImpl: FetchLike = fetch,
): Promise<T | null> {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${auth.accessToken}`,
    Accept: "application/json",
  };
  let body: string | undefined;
  if (request.body !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(request.body);
  }
  let res: Response;
  try {
    res = await fetchImpl(mfExpenseUrl(request.path, request.query, request.filters), {
      method: request.method,
      headers,
      body,
      signal: AbortSignal.timeout(request.timeoutMs ?? 30_000),
    });
  } catch (err) {
    throw new MfExpenseApiError(
      `Couldn't reach Cloud Expense: ${err instanceof Error ? err.message : String(err)}.${request.method === "GET" ? "" : " The change may or may not have gone through — check before trying again."}`,
      0,
    );
  }
  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }
  if (!res.ok) throw describeMfExpenseError(res.status, parsed);
  return (parsed as T) ?? null;
}

/** GET a binary (a receipt image or PDF) — bytes plus what Cloud Expense says it is. */
export async function mfExpenseDownload(
  auth: Pick<MfExpenseAuth, "accessToken">,
  path: string,
  fetchImpl: FetchLike = fetch,
): Promise<{ bytes: Buffer; contentType: string; filename: string | null }> {
  let res: Response;
  try {
    res = await fetchImpl(mfExpenseUrl(path), {
      method: "GET",
      headers: { Authorization: `Bearer ${auth.accessToken}`, Accept: "*/*" },
      signal: AbortSignal.timeout(60_000),
    });
  } catch (err) {
    throw new MfExpenseApiError(`Couldn't reach Cloud Expense: ${err instanceof Error ? err.message : String(err)}.`, 0);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    let parsed: unknown = text;
    try {
      parsed = JSON.parse(text);
    } catch {
      // keep text
    }
    throw describeMfExpenseError(res.status, parsed);
  }
  const bytes = Buffer.from(await res.arrayBuffer());
  const disposition = res.headers.get("content-disposition") ?? "";
  const star = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1];
  const plain = /filename="?([^";]+)"?/i.exec(disposition)?.[1];
  let filename: string | null = null;
  try {
    filename = star ? decodeURIComponent(star) : plain ?? null;
  } catch {
    filename = plain ?? null;
  }
  return { bytes, contentType: res.headers.get("content-type") ?? "application/octet-stream", filename };
}

// --- paging ------------------------------------------------------------------------

/** The page number in a `next` path (`…?page=3`), or null when there is none. */
export function mfExpenseNextPage(next: unknown): number | null {
  if (typeof next !== "string" || !next) return null;
  const match = /[?&]page=(\d+)/.exec(next);
  return match ? Number(match[1]) : null;
}

// --- offices -----------------------------------------------------------------------

export type MfExpenseOffice = { id: string; name: string | null; identificationCode: string | null };

type OfficeCache = { offices: MfExpenseOffice[]; at: number };
const officeCache = new Map<string, OfficeCache>();
const OFFICE_CACHE_MS = 5 * 60_000;

export async function listMfExpenseOffices(
  auth: Pick<MfExpenseAuth, "accessToken">,
  fetchImpl: FetchLike = fetch,
): Promise<MfExpenseOffice[]> {
  const cached = officeCache.get(auth.accessToken);
  if (cached && Date.now() - cached.at < OFFICE_CACHE_MS) return cached.offices;
  const offices: MfExpenseOffice[] = [];
  let page: number | null = 1;
  // At most 25 per page; four pages is far beyond any real membership.
  for (let i = 0; i < 4 && page; i += 1) {
    const body: { offices?: unknown[]; next?: unknown } | null = await mfExpenseRequest<{
      offices?: unknown[];
      next?: unknown;
    }>(auth, { method: "GET", path: "/v1/offices", query: { page } }, fetchImpl);
    for (const raw of body?.offices ?? []) {
      const office = raw as { id?: unknown; name?: unknown; identification_code?: unknown };
      if (typeof office.id !== "string") continue;
      offices.push({
        id: office.id,
        name: typeof office.name === "string" ? office.name : null,
        identificationCode: typeof office.identification_code === "string" ? office.identification_code : null,
      });
    }
    page = mfExpenseNextPage(body?.next);
  }
  if (officeCache.size > 50) officeCache.clear();
  officeCache.set(auth.accessToken, { offices, at: Date.now() });
  return offices;
}

/** Tests start each case with an empty office cache. */
export function clearMfExpenseOfficeCache(): void {
  officeCache.clear();
}

/**
 * The office a call acts on: the one given, else the only one the person is
 * in. Several offices and none given is an error that lists them, so the
 * agent asks instead of guessing.
 */
export async function resolveMfExpenseOffice(
  auth: Pick<MfExpenseAuth, "accessToken">,
  officeId: string | null | undefined,
  fetchImpl: FetchLike = fetch,
): Promise<string> {
  const given = officeId?.trim();
  if (given) return given;
  const offices = await listMfExpenseOffices(auth, fetchImpl);
  if (offices.length === 1) return offices[0]!.id;
  if (offices.length === 0) {
    throw new MfExpenseApiError("The signed-in person doesn't belong to any Cloud Expense office.", 404);
  }
  const listed = offices.map((office) => `${office.name ?? "(no name)"} → ${office.id}`).join("; ");
  throw new MfExpenseApiError(
    `The signed-in person is in ${offices.length} Cloud Expense offices — ask which one, then pass its office_id: ${listed}.`,
    400,
  );
}
