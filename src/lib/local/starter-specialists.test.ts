import assert from "node:assert/strict";
import test from "node:test";

import { getSpecialistTemplate } from "@/lib/specialists/templates";

import {
  ADA_TEMPLATE_SLUG,
  CODY_TEMPLATE_SLUG,
  macCallsForAda,
  macCallsForCody,
  starterIsOnTheWay,
} from "./starter-specialists";

test("a Mac with Claude Code starts with Cody, in whatever state Claude Code is", () => {
  for (const state of ["plan", "other-sign-in", "signed-out", "error"] as const) {
    assert.equal(macCallsForCody({ state }), true, state);
  }
});

test("a Mac without Claude Code does not", () => {
  assert.equal(macCallsForCody({ state: "not-installed" }), false);
  assert.equal(macCallsForCody(null), false);
  assert.equal(macCallsForCody(undefined), false);
});

test("Cody is a specialist that installs a tool, which is how it is added", () => {
  const template = getSpecialistTemplate(CODY_TEMPLATE_SLUG);
  assert.ok(template, "the Claude Code template exists");
  assert.equal(template.provision.kind, "cli");
});

test("a Mac whose Codex is signed in to a ChatGPT plan starts with Ada", () => {
  assert.equal(macCallsForAda({ state: "plan" }), true);
});

test("a Mac whose Codex has no plan to offer does not: Ada could not work yet", () => {
  for (const state of ["other-sign-in", "signed-out", "error", "not-installed"] as const) {
    assert.equal(macCallsForAda({ state }), false, state);
  }
  assert.equal(macCallsForAda(null), false);
  assert.equal(macCallsForAda(undefined), false);
});

test("Ada is a specialist that installs a tool, which is how it is added", () => {
  const template = getSpecialistTemplate(ADA_TEMPLATE_SLUG);
  assert.ok(template, "the Codex template exists");
  assert.equal(template.provision.kind, "cli");
});

test("the welcome introduces a specialist that is there or on its way, and no other", () => {
  assert.equal(starterIsOnTheWay({ status: "installing", slug: "claude-code-1a2b3c4d" }), true);
  assert.equal(starterIsOnTheWay({ status: "already", slug: "claude-code-1a2b3c4d" }), true);
  assert.equal(starterIsOnTheWay({ status: "skipped", reason: "install-in-flight" }), true);
  assert.equal(starterIsOnTheWay({ status: "skipped", reason: "no-claude-code" }), false);
  assert.equal(starterIsOnTheWay({ status: "skipped", reason: "no-chatgpt-plan" }), false);
  assert.equal(starterIsOnTheWay({ status: "skipped", reason: "runtime-outdated" }), false);
  assert.equal(starterIsOnTheWay({ status: "failed", error: "no" }), false);
  assert.equal(starterIsOnTheWay(null), false);
});
