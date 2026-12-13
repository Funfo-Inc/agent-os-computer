import assert from "node:assert/strict";
import { test } from "node:test";

import { translate } from "@/lib/i18n/translate";

import { googleCardErrorAsk, googleSetupAsk, offersGoogleSetupInChat } from "./google-setup-chat";

// What a Google card hands to the agent's chat, so the agent walks the person
// through the agent computer's own Google Cloud project
// (docs/integrations/google-own-app.md, "Guided setup in chat").

const en = (key: string, values?: Record<string, string | number | null | undefined>) => translate("en", key, values);

test("Set it up in chat asks each lane's agent for its own walkthrough", () => {
  assert.equal(googleSetupAsk("ads", en), "Please walk me through setting up Google Ads, one step at a time.");
  assert.equal(
    googleSetupAsk("analytics", en),
    "Please walk me through connecting Google Analytics and Search Console, one step at a time.",
  );
  // A Google Workspace card carries no purpose.
  for (const purpose of [undefined, "workspace"] as const) {
    assert.equal(
      googleSetupAsk(purpose, en),
      "Please walk me through setting up a Google Cloud project for Google Workspace, one step at a time.",
    );
  }
});

test("a refused save is handed to the agent with the card's own words", () => {
  const error = "Google does not recognise this client ID and secret pair.";
  assert.equal(googleCardErrorAsk("ads", error, en), `The Google Ads card says: ${error} What should I do?`);
  assert.equal(googleCardErrorAsk("analytics", error, en), `The Google Analytics card says: ${error} What should I do?`);
  assert.equal(googleCardErrorAsk(undefined, error, en), `The Google Workspace card says: ${error} What should I do?`);
});

test("the Google Workspace asks are written in the person's language", () => {
  for (const locale of ["ja", "zh-CN"] as const) {
    const t = (key: string, values?: Record<string, string | number | null | undefined>) => translate(locale, key, values);
    const ask = googleSetupAsk(undefined, t);
    assert.doesNotMatch(ask, /Please walk me through/, locale);
    assert.match(ask, /Google Workspace/, locale);
    assert.match(ask, /Google Cloud/, locale);
    const said = googleCardErrorAsk(undefined, "redirect_uri_mismatch", t);
    assert.doesNotMatch(said, /card says|\{error\}/, locale);
    assert.ok(said.includes("redirect_uri_mismatch"), locale);
  }
});

test("the offer is on the agent's page, for a lane that needs a project first", () => {
  const base = { surface: "page", hasAgent: true, needsAppFirst: true, chosenGuideOpen: false } as const;
  assert.equal(offersGoogleSetupInChat(base), true);
  // In a chat the card is already a step of the walkthrough.
  assert.equal(offersGoogleSetupInChat({ ...base, surface: "chat" }), false);
  // A member connection has no agent to open a chat with.
  assert.equal(offersGoogleSetupInChat({ ...base, hasAgent: false }), false);
});

test("Google Workspace in the cloud offers it only once the person opens the guide", () => {
  const cloud = { surface: "page", hasAgent: true, needsAppFirst: false } as const;
  assert.equal(offersGoogleSetupInChat({ ...cloud, chosenGuideOpen: false }), false);
  assert.equal(offersGoogleSetupInChat({ ...cloud, chosenGuideOpen: true }), true);
});
