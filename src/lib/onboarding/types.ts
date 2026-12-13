import type { Locale } from "@/lib/i18n/locales";
import type { Json } from "@/lib/supabase/types";

export type MemberOnboardingRow = {
  id: string;
  tenant_id: string;
  user_id: string;
  locale: Locale;
  channel_id: string | null;
  project_id: string | null;
  agent_manager_slug: string | null;
  project_manager_slug: string | null;
  office_agent_slug: string | null;
  table_id: string | null;
  setup_state: "pending" | "preparing" | "ready" | "error";
  step:
    | "welcome"
    | "office"
    | "project"
    | "workbook"
    | "completed"
    | "dismissed";
  error_code: string | null;
  lease_until: string | null;
  lease_token: string | null;
  created_at: string;
  updated_at: string;
  generation_request_id: string | null;
  generation_run_id: string | null;
  generation_state: "idle" | "queued" | "running" | "ready" | "error";
  generation_object_id: string | null;
  generation_error: string | null;
  generation_snapshot: Json | null;
};

export const ONBOARDING_TABLE_ID = "onboarding-event-budget";
export const ONBOARDING_APP_PATH = "assets/event-budget.html";
export const ONBOARDING_PAGE_PATH = "pages/intro.md";

export type OnboardingResourceRef =
  | { version: 1; kind: "project_page"; projectId: string; path: string }
  | { version: 1; kind: "project_table"; projectId: string; tableId: string }
  | {
      version: 1;
      kind: "project_app";
      projectId: string;
      path: string;
      tableIds: string[];
    };

/** Only return links after every resource has been successfully read back. */
export function memberOnboardingResources(
  row: MemberOnboardingRow,
): OnboardingResourceRef[] {
  if (row.setup_state !== "ready" || !row.project_id || !row.table_id)
    return [];
  return [
    {
      version: 1,
      kind: "project_page",
      projectId: row.project_id,
      path: ONBOARDING_PAGE_PATH,
    },
    {
      version: 1,
      kind: "project_table",
      projectId: row.project_id,
      tableId: row.table_id,
    },
    {
      version: 1,
      kind: "project_app",
      projectId: row.project_id,
      path: ONBOARDING_APP_PATH,
      tableIds: [row.table_id],
    },
  ];
}

export class OnboardingSetupError extends Error {
  constructor(public readonly code: string) {
    super(code);
    this.name = "OnboardingSetupError";
  }
}
