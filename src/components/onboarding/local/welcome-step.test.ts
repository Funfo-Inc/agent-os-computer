import assert from "node:assert/strict";
import test from "node:test";

import { localWelcomeScreen, localWelcomeStep } from "./welcome-step";

test("first launch, with nothing saved, opens on the names", () => {
  assert.equal(localWelcomeStep({ needsUsername: true, needsOnboarding: true, showOwnerSetup: false }), "names");
});

test("a name saved but no agent computer (the create failed) is still the names", () => {
  assert.equal(localWelcomeStep({ needsUsername: false, needsOnboarding: true, showOwnerSetup: false }), "names");
});

test("an agent computer but no name is still the names", () => {
  assert.equal(localWelcomeStep({ needsUsername: true, needsOnboarding: false, showOwnerSetup: false }), "names");
});

test("with both, an unfinished welcome is on the model step", () => {
  assert.equal(localWelcomeStep({ needsUsername: false, needsOnboarding: false, showOwnerSetup: true }), "model");
});

test("a finished welcome shows nothing", () => {
  assert.equal(localWelcomeStep({ needsUsername: false, needsOnboarding: false, showOwnerSetup: false }), null);
});

const at = (over: Partial<Parameters<typeof localWelcomeScreen>[0]>) =>
  localWelcomeScreen({
    step: null,
    hasAgentComputer: true,
    modelAnswered: false,
    finished: false,
    reopened: false,
    ...over,
  });

test("the names come first, with or without an agent computer", () => {
  assert.equal(at({ step: "names", hasAgentComputer: false }), "names");
  assert.equal(at({ step: "names" }), "names");
});

test("the model step shows until it is finished, then goes without a page load", () => {
  assert.equal(at({ step: "model" }), "model");
  assert.equal(at({ step: "model", finished: true }), null);
});

test("answering the model step, with a model or with Set up later, opens the agents", () => {
  assert.equal(at({ step: "model", modelAnswered: true }), "agents");
  // Leaving the agents screen finishes the welcome.
  assert.equal(at({ step: "model", modelAnswered: true, finished: true }), null);
});

test("the agents screen belongs to the first run only", () => {
  // The model step opened again from a notice closes when answered.
  assert.equal(at({ step: null, modelAnswered: true }), null);
  assert.equal(at({ step: null, modelAnswered: true, reopened: true }), "model-again");
  assert.equal(at({ step: "model", hasAgentComputer: false, modelAnswered: true }), null);
});

test("after Set up later, a notice opens the model step again", () => {
  // Right after finishing, in the same page load.
  assert.equal(at({ step: "model", finished: true, reopened: true }), "model-again");
  // On any later launch, when the welcome is recorded as finished.
  assert.equal(at({ step: null, reopened: true }), "model-again");
  assert.equal(at({ step: null }), null);
});

test("a notice during the first run changes nothing: the step is already open", () => {
  assert.equal(at({ step: "model", reopened: true }), "model");
});

test("no agent computer, no model step", () => {
  assert.equal(at({ step: "model", hasAgentComputer: false }), null);
  assert.equal(at({ step: null, hasAgentComputer: false, reopened: true }), null);
});
