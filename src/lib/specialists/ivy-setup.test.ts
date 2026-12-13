import assert from "node:assert/strict";
import { test } from "node:test";

import { SUPPORTED_LOCALES } from "@/lib/i18n/locales";
import { setupChecklistProgress, setupKickoff } from "./dashboard-setup";
import { IVY_PLAN_STEPS } from "./ivy-setup";
import { getSpecialistTemplate } from "./templates";

test("Ivy's localized checklist titles survive a change in the viewer's language", () => {
  const ivy = getSpecialistTemplate("ai-visibility")!;
  for (const locale of SUPPORTED_LOCALES) {
    for (const step of IVY_PLAN_STEPS) {
      const title = step.title[locale];
      assert.ok(setupKickoff(ivy.setup!, locale).includes(title));
      assert.ok(ivy.copy[locale].instructions.includes(title));
      assert.deepEqual(setupChecklistProgress(IVY_PLAN_STEPS, [{ content: title, status: "completed" }]), {
        [step.id]: "completed",
      });
    }
  }
});

test("unrelated todos and unsupported statuses do not affect setup or disclose private text", () => {
  const other = { content: "A private unrelated task", status: "completed" };
  assert.equal(setupChecklistProgress(IVY_PLAN_STEPS, [other, { content: "Tracking dashboard", status: "completed" }]), null);
  assert.equal(setupChecklistProgress(IVY_PLAN_STEPS, [{ content: "Measurement plan", status: "almost" }]), null);
  assert.deepEqual(setupChecklistProgress(IVY_PLAN_STEPS, [other, { content: "対象市場と言語", status: "in_progress" }]), {
    market: "in_progress",
  });
});
