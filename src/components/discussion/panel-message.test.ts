import assert from "node:assert/strict";
import { test } from "node:test";
import { addressDiscussionMessage } from "./panel-message";

const recipient = { kind: "agent" as const, ref: "sam", label: "Sam" };

test("recipient selector sends an actionable mention and preserves inline mentions", () => {
  assert.equal(addressDiscussionMessage("Check today's mail", recipient), "<@a:sam|Sam> Check today's mail");
  assert.equal(addressDiscussionMessage("<@a:sam|Old name> Check mail", recipient), "<@a:sam|Old name> Check mail");
  assert.equal(addressDiscussionMessage("<@a:pm|PM> Check mail", recipient), "<@a:sam|Sam> <@a:pm|PM> Check mail");
  assert.equal(addressDiscussionMessage("Hello", null), "Hello");
});

test("a group's explicit agent mention overrides its remembered agent, but a person mention does not", () => {
  const options = { preferInlineAgent: true };
  assert.equal(addressDiscussionMessage("<@a:pm|PM> Check mail", recipient, options), "<@a:pm|PM> Check mail");
  assert.equal(addressDiscussionMessage("<@u:11111111-1111-4111-8111-111111111111|Wei> Check mail", recipient, options), "<@a:sam|Sam> <@u:11111111-1111-4111-8111-111111111111|Wei> Check mail");
  assert.equal(addressDiscussionMessage("Check mail", recipient, options), "<@a:sam|Sam> Check mail");
});

test("the unified menu's selected person stays mentioned alongside inline agents, without duplicates", () => {
  const person = { kind: "user" as const, ref: "11111111-1111-4111-8111-111111111111", label: "Wei" };
  const options = { preferInlineAgent: true };
  assert.equal(addressDiscussionMessage("<@a:pm|PM> Check mail", person, options), "<@u:11111111-1111-4111-8111-111111111111|Wei> <@a:pm|PM> Check mail");
  assert.equal(addressDiscussionMessage("<@u:11111111-1111-4111-8111-111111111111|Old name> <@a:pm|PM> Check mail", person, options), "<@u:11111111-1111-4111-8111-111111111111|Old name> <@a:pm|PM> Check mail");
  assert.equal(addressDiscussionMessage("Hello", person, options), "<@u:11111111-1111-4111-8111-111111111111|Wei> Hello");
});

test("a Project chat addresses every chosen recipient once, skipping ones the draft already mentions", () => {
  const pm = { kind: "agent", ref: "pm", label: "PM" } as const;
  const sam = { kind: "agent", ref: "sam", label: "Sam" } as const;
  assert.equal(addressDiscussionMessage("Check mail", [pm, sam, pm]), "<@a:pm|PM> <@a:sam|Sam> Check mail");
  assert.equal(addressDiscussionMessage("<@a:sam|Sam> Check mail", [pm, sam]), "<@a:pm|PM> <@a:sam|Sam> Check mail");
  assert.equal(addressDiscussionMessage("<@a:pm|PM> <@a:sam|Sam> Check mail", [pm, sam]), "<@a:pm|PM> <@a:sam|Sam> Check mail");
  assert.equal(addressDiscussionMessage("Hello", []), "Hello");
});
