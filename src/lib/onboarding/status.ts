import { memberOnboardingResources, type MemberOnboardingRow } from "./types";

const SAFE_SETUP_ERRORS = new Set([
  "personal_managers_required",
  "runtime_upgrade_required",
  "member_managers_unavailable",
  "member_managers_changed",
  "onboarding_storage_unavailable",
  "onboarding_setup_failed",
  "welcome_group_create_failed",
  "welcome_group_members_failed",
  "welcome_project_create_failed",
  "welcome_project_members_failed",
  "welcome_project_topic_failed",
  "welcome_message_failed",
  "welcome_group_update_failed",
  "member_access_sync_failed",
  "budget_table_unavailable",
  "budget_rows_unavailable",
  "budget_row_create_failed",
  "budget_app_create_failed",
  "budget_app_unavailable",
  "budget_page_create_failed",
  "budget_page_unavailable",
]);

export function serializeMemberOnboarding(row: MemberOnboardingRow) {
  const {
    lease_token: _leaseToken,
    lease_until: _leaseUntil,
    generation_snapshot: _snapshot,
    ...record
  } = row;
  void _leaseToken;
  void _leaseUntil;
  void _snapshot;
  return {
    ...record,
    error_code: row.error_code
      ? SAFE_SETUP_ERRORS.has(row.error_code)
        ? row.error_code
        : "onboarding_setup_failed"
      : null,
    generation_error: row.generation_error
      ? "workbook_generation_failed"
      : null,
    resource_refs: [
      ...memberOnboardingResources(row),
      ...(row.generation_state === "ready" && row.generation_object_id
        ? [
            {
              version: 1 as const,
              kind: "drive_file" as const,
              objectId: row.generation_object_id,
            },
          ]
        : []),
    ],
    generation:
      row.generation_state === "idle"
        ? null
        : {
            status:
              row.generation_state === "ready"
                ? "succeeded"
                : row.generation_state === "error"
                  ? "failed"
                  : row.generation_state,
            request_id: row.generation_request_id,
            run_id: row.generation_run_id,
            output_object_id: row.generation_object_id,
            error: row.generation_error ? "workbook_generation_failed" : null,
          },
  };
}
