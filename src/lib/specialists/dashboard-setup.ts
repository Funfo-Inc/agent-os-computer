import type { Locale } from "@/lib/i18n/locales";
import type { DashboardSetupOptions, SetupChecklistStep, SpecialistSetup } from "./types";

export type SetupStepStatus = "pending" | "in_progress" | "completed";
export type SetupProgress = Partial<Record<string, SetupStepStatus>>;

export function dashboardSetupOptions(setup?: SpecialistSetup): DashboardSetupOptions | null {
  const dashboard = setup?.projectDashboard;
  return dashboard === true ? {} : dashboard || null;
}

export function setupStepTitles(steps: readonly SetupChecklistStep[], locale: Locale): string {
  return steps.map((step) => step.title[locale]).join(locale === "en" ? ", " : "、");
}

export function setupKickoff(setup: SpecialistSetup, locale: Locale): string {
  const opening = setup.kickoff[locale];
  const steps = dashboardSetupOptions(setup)?.steps;
  if (!steps?.length) return opening;
  const titles = setupStepTitles(steps, locale);
  const instruction = {
    en: `Please keep a checklist as we go, using these item titles (${titles}).`,
    ja: `「${titles}」の各項目をチェックリストで一緒に確認してください。`,
    "zh-CN": `请逐项确认${titles}，并在清单中更新进度。`,
  };
  return opening + (locale === "en" ? " " : "") + instruction[locale];
}

/** Return only the configured IDs and their statuses. Free-form thread tasks stay private. */
export function setupChecklistProgress(steps: readonly SetupChecklistStep[], todos: unknown): SetupProgress | null {
  if (!Array.isArray(todos)) return null;
  const progress: SetupProgress = {};
  for (const entry of todos) {
    if (typeof entry?.content !== "string") continue;
    const status = entry.status;
    if (status !== "pending" && status !== "in_progress" && status !== "completed") continue;
    const title = entry.content.trim();
    const step = steps.find(({ title: names }) =>
      Object.values(names).some((name) => name === title),
    );
    if (step) progress[step.id] = status;
  }
  return Object.keys(progress).length ? progress : null;
}
