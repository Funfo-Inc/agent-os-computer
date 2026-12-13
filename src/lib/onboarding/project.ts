import "server-only";

import type { Locale } from "@/lib/i18n/locales";
import { tenantRuntimeFetch } from "@/lib/runtime/client";
import {
  ONBOARDING_COPY,
  onboardingBudgetApp,
  onboardingBudgetRows,
  onboardingIntroBody,
} from "./copy";
import {
  ONBOARDING_APP_PATH,
  ONBOARDING_PAGE_PATH,
  ONBOARDING_TABLE_ID,
  OnboardingSetupError,
} from "./types";

export type OnboardingProjectRequest = (
  path: string,
  init?: RequestInit,
) => Promise<Response>;

/**
 * Seed actual runtime resources with create-only operations. Every identity is
 * reserved before this starts; retries preserve edited content and reuse the
 * same Table, rows, App and Page. No user-provided names are used as identities.
 */
export async function seedOnboardingProjectContent(
  input: {
    tenantId: string;
    projectId: string;
    locale: Locale;
    renewLease: () => Promise<void>;
  },
  request?: OnboardingProjectRequest,
): Promise<string> {
  const fetchProject: OnboardingProjectRequest =
    request ??
    (async (path, init) => {
      const { response } = await tenantRuntimeFetch(input.tenantId, path, {
        ...init,
        passive: false,
        signal: AbortSignal.timeout(30_000),
      });
      return response;
    });
  const call: OnboardingProjectRequest = async (path, init) => {
    await input.renewLease();
    return fetchProject(path, init);
  };
  const discard = async (response: Response) => {
    await response.body?.cancel().catch(() => undefined);
    return response;
  };
  const base = `/v1/projects/${encodeURIComponent(input.projectId)}`;
  const capabilityResponse = await call(`${base}/capabilities`);
  const capabilities = capabilityResponse.ok
    ? await capabilityResponse.json()
    : null;
  if (!capabilityResponse.ok) await discard(capabilityResponse);
  if (
    !capabilities?.idempotent_table_create ||
    !capabilities?.create_only_assets
  ) {
    throw new OnboardingSetupError("runtime_upgrade_required");
  }
  const copy = ONBOARDING_COPY[input.locale];
  const tableResponse = await call(`${base}/tables`, {
    method: "POST",
    body: JSON.stringify({
      id: ONBOARDING_TABLE_ID,
      title: copy.tableTitle,
      actor: "Agent OS",
      fields: [
        { name: copy.item, type: "text" },
        { name: copy.quantity, type: "number" },
        { name: copy.unitCost, type: "number" },
      ],
    }),
  });
  if (!tableResponse.ok) {
    await discard(tableResponse);
    throw new OnboardingSetupError("budget_table_unavailable");
  }
  if ((await tableResponse.json()).table?.id !== ONBOARDING_TABLE_ID) {
    throw new OnboardingSetupError("budget_table_unavailable");
  }
  const tablePath = `${base}/tables/${ONBOARDING_TABLE_ID}`;
  for (const row of onboardingBudgetRows(input.locale)) {
    const rowExists = async () => {
      const response = await call(
        `${tablePath}/rows?anchor=${encodeURIComponent(row.id)}&limit=1`,
      );
      if (!response.ok) {
        await discard(response);
        throw new OnboardingSetupError("budget_rows_unavailable");
      }
      const result = await response.json();
      return (
        result.target_found === true &&
        result.rows?.some((item: { id: string }) => item.id === row.id)
      );
    };
    if (await rowExists()) continue;
    const response = await call(`${tablePath}/rows`, {
      method: "POST",
      body: JSON.stringify({ ...row, actor: "Agent OS" }),
    });
    await discard(response);
    // The row's unique id arbitrates two workers or a lost response. Read it
    // back even on success; no setup completion relies on a guessed result.
    if (!response.ok && !(await rowExists()))
      throw new OnboardingSetupError("budget_row_create_failed");
    if (response.ok && !(await rowExists()))
      throw new OnboardingSetupError("budget_rows_unavailable");
  }

  const appPath = `${base}/assets/${ONBOARDING_APP_PATH}`;
  const existingApp = await discard(await call(appPath));
  if (existingApp.status === 404) {
    const response = await call(appPath, {
      method: "PUT",
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "X-Funfo-Actor": "Agent OS",
        "If-None-Match": "*",
      },
      body: onboardingBudgetApp(input.locale, ONBOARDING_TABLE_ID),
    });
    await discard(response);
    if (!response.ok && response.status !== 412)
      throw new OnboardingSetupError("budget_app_create_failed");
  } else if (!existingApp.ok)
    throw new OnboardingSetupError("budget_app_unavailable");
  if (!(await discard(await call(appPath))).ok)
    throw new OnboardingSetupError("budget_app_unavailable");

  const pagePath = `${base}/pages/${ONBOARDING_PAGE_PATH}`;
  const existingPage = await discard(await call(pagePath));
  if (existingPage.status === 404) {
    const response = await call(pagePath, {
      method: "PUT",
      body: JSON.stringify({
        frontmatter: { type: "Page", title: copy.introTitle },
        body: onboardingIntroBody(input.locale, ONBOARDING_TABLE_ID),
        actor: "Agent OS",
        expected_hash: null,
      }),
    });
    await discard(response);
    if (!response.ok && response.status !== 409)
      throw new OnboardingSetupError("budget_page_create_failed");
  } else if (!existingPage.ok)
    throw new OnboardingSetupError("budget_page_unavailable");
  if (!(await discard(await call(pagePath))).ok)
    throw new OnboardingSetupError("budget_page_unavailable");
  return ONBOARDING_TABLE_ID;
}
