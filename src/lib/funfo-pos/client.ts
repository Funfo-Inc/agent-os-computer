// Funfo POS reconciliation API client — the raw HTTP half of the per-agent
// POS connection (storage/scoping live in ./connection.ts). Deliberately NOT
// `server-only` (crypto.ts precedent) so tsx probe scripts can drive it; it
// only ever runs control-plane-side.
//
// Endpoints come from env as FULL URLs — production paths may not match the
// dev gateway layout, so no host/path splitting here:
//   FUNFO_POS_TOKEN_URL   POST {clientId, clientSecret} -> org access token
//   FUNFO_POS_MATRIX_URL  POST {beginDate, endDate, storeEmails?} + Bearer
// Production URLs are not issued yet; scripts/funfo-pos-mock.ts serves both
// shapes locally (see .env.example).
//
// Response envelope (both endpoints): { retCode, retMsg, total, data }.
// retCode 200 = success; 400 params / 401 token / 403 / 405 / 429 / 500.
// UNDOCUMENTED upstream: whether the HTTP status mirrors retCode — we parse
// the body first and trust retCode, falling back to the HTTP status.

const FETCH_TIMEOUT_MS = 30_000;

/** ≤31 days per the API contract ("区间≤31天"). */
export const FUNFO_POS_MAX_RANGE_DAYS = 31;

export type FunfoPosColumn = {
  key: string;
  label: string;
  /** Org-wide total for this payment method, integer yen. */
  total: number;
  /** The cash method — pinned first in `columns`. */
  cash: boolean;
};

export type FunfoPosCell = {
  amount: number | null;
  percent: number | null;
};

export type FunfoPosStoreRow = {
  storeEmail: string;
  storeName: string;
  total: number;
  /** Keyed by the matching `columns[].key`; null cell = no sales on that method. */
  cells: Record<string, FunfoPosCell>;
};

export type FunfoPosMatrix = {
  /** Stable organization id (chainStoreId) — derived from the token upstream. */
  orgId: string;
  beginDate: string;
  endDate: string;
  columns: FunfoPosColumn[];
  methodTotalPercents: Record<string, number>;
  grandTotal: number;
  rows: FunfoPosStoreRow[];
};

export type FunfoPosFailure = {
  ok: false;
  /** Upstream retCode (or HTTP status when the body had none). */
  retCode: number | null;
  error: string;
};

export function funfoPosTokenUrl(): string | undefined {
  return process.env.FUNFO_POS_TOKEN_URL?.trim() || undefined;
}

export function funfoPosMatrixUrl(): string | undefined {
  return process.env.FUNFO_POS_MATRIX_URL?.trim() || undefined;
}

export function funfoPosConfigured(): boolean {
  return Boolean(funfoPosTokenUrl() && funfoPosMatrixUrl());
}

type Envelope = {
  retCode?: unknown;
  retMsg?: unknown;
  data?: unknown;
};

async function postJson(
  url: string,
  body: Record<string, unknown>,
  bearer?: string,
): Promise<{ httpStatus: number; envelope: Envelope | null } | { fetchError: string }> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch (error) {
    const message =
      error instanceof Error && error.name === "TimeoutError"
        ? "timed out after 30s"
        : error instanceof Error
          ? error.message
          : String(error);
    return { fetchError: message };
  }
  const text = await response.text().catch(() => "");
  let envelope: Envelope | null = null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === "object" && parsed !== null) envelope = parsed as Envelope;
  } catch {
    // Non-JSON body — leave envelope null, the caller reports the HTTP status.
  }
  return { httpStatus: response.status, envelope };
}

function failureFrom(
  result: { httpStatus: number; envelope: Envelope | null },
  fallback: string,
): FunfoPosFailure {
  const retCode =
    typeof result.envelope?.retCode === "number" ? result.envelope.retCode : result.httpStatus;
  const retMsg =
    typeof result.envelope?.retMsg === "string" && result.envelope.retMsg.length > 0
      ? result.envelope.retMsg
      : fallback;
  return { ok: false, retCode, error: retMsg };
}

function succeeded(result: { httpStatus: number; envelope: Envelope | null }): boolean {
  return result.envelope?.retCode === 200;
}

/** Exchange an org's clientId/clientSecret for its access token. */
export async function exchangeFunfoPosToken(
  clientId: string,
  clientSecret: string,
): Promise<{ ok: true; accessToken: string } | FunfoPosFailure> {
  const url = funfoPosTokenUrl();
  if (!url) return { ok: false, retCode: null, error: "FUNFO_POS_TOKEN_URL is not configured" };
  const result = await postJson(url, { clientId, clientSecret });
  if ("fetchError" in result) {
    return { ok: false, retCode: null, error: `POS token endpoint unreachable: ${result.fetchError}` };
  }
  if (!succeeded(result)) return failureFrom(result, "token exchange failed");
  const data = result.envelope?.data as { accessToken?: unknown } | undefined;
  if (typeof data?.accessToken !== "string" || data.accessToken.length === 0) {
    return { ok: false, retCode: null, error: "token response had no accessToken" };
  }
  return { ok: true, accessToken: data.accessToken };
}

/**
 * Fetch the per-store payment-method matrix. `storeEmails` omitted/empty =
 * every member store of the org the token belongs to (rows include stores
 * with no sales; unknown emails are dropped upstream, not errors).
 */
export async function fetchFunfoPosMatrix(
  accessToken: string,
  request: { beginDate: string; endDate: string; storeEmails?: string[] },
): Promise<{ ok: true; matrix: FunfoPosMatrix } | FunfoPosFailure> {
  const url = funfoPosMatrixUrl();
  if (!url) return { ok: false, retCode: null, error: "FUNFO_POS_MATRIX_URL is not configured" };
  const result = await postJson(
    url,
    {
      beginDate: request.beginDate,
      endDate: request.endDate,
      ...(request.storeEmails && request.storeEmails.length > 0
        ? { storeEmails: request.storeEmails }
        : {}),
    },
    accessToken,
  );
  if ("fetchError" in result) {
    return { ok: false, retCode: null, error: `POS matrix endpoint unreachable: ${result.fetchError}` };
  }
  if (!succeeded(result)) return failureFrom(result, "matrix request failed");
  const data = result.envelope?.data as Partial<FunfoPosMatrix> | undefined;
  if (
    !data ||
    typeof data.orgId !== "string" ||
    !Array.isArray(data.columns) ||
    !Array.isArray(data.rows)
  ) {
    return { ok: false, retCode: null, error: "matrix response missing orgId/columns/rows" };
  }
  return { ok: true, matrix: data as FunfoPosMatrix };
}

/** yyyy-MM-dd sanity check shared by the routes and the connection layer. */
export function isFunfoPosDate(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime())
  );
}

/** Inclusive day span of a validated date pair; negative = reversed range. */
export function funfoPosRangeDays(beginDate: string, endDate: string): number {
  return (
    Math.round(
      (new Date(`${endDate}T00:00:00Z`).getTime() - new Date(`${beginDate}T00:00:00Z`).getTime()) /
        86_400_000,
    ) + 1
  );
}
