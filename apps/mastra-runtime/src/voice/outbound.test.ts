import assert from "node:assert/strict";
import { test } from "node:test";

import { openingPromptFor } from "./bridges";
import { E164_RE, outboundTwimlUrl, placeOutboundCall } from "./outbound";
import { answeredByHuman, outboundCallTwiml } from "./twilio-protocol";
import { twilioSecretKeys } from "./twilio-signature";

// Outbound's whole risk surface is "who did we just ring, and did a machine
// answer". These cover both, plus the checks that stop a call being placed at
// all when it should not be.

test("a machine never gets a realtime session", () => {
  // An open session against a voicemail greeting burns minutes on dead air and
  // records an AI talking to an answering machine.
  for (const answeredBy of [
    "machine_start",
    "machine_end_beep",
    "machine_end_silence",
    "machine_end_other",
    "fax",
  ]) {
    assert.equal(answeredByHuman(answeredBy), false, answeredBy);
    const xml = outboundCallTwiml({
      streamUrl: "wss://h/s",
      agentSlug: "sales",
      streamToken: "tok",
      answeredBy,
      voicemailMessage: "Sorry we missed you.",
    });
    assert.match(xml, /<Hangup\/>/, answeredBy);
    assert.doesNotMatch(xml, /<Stream/, answeredBy);
  }
});

test("a human — or a timed-out detection — gets the stream", () => {
  // `unknown` means AMD timed out. A person hearing silence is a much better
  // failure than talking over someone's voicemail.
  for (const answeredBy of ["human", "unknown", null, undefined]) {
    assert.equal(answeredByHuman(answeredBy), true, String(answeredBy));
    const xml = outboundCallTwiml({ streamUrl: "wss://h/s", agentSlug: "sales", streamToken: "tok", answeredBy });
    assert.match(xml, /<Connect>/, String(answeredBy));
    assert.match(xml, /<Stream url="wss:\/\/h\/s">/, String(answeredBy));
    assert.match(xml, /<Parameter name="token" value="tok"\/>/, String(answeredBy));
  }
});

test("the outbound stream is tagged so the agent knows it dialled", () => {
  const xml = outboundCallTwiml({
    streamUrl: "wss://h/s",
    agentSlug: "sales",
    streamToken: "tok",
    answeredBy: "human",
    purpose: "Chase invoice 4471",
  });
  assert.match(xml, /<Parameter name="direction" value="outbound"\/>/);
  assert.match(xml, /<Parameter name="purpose" value="Chase invoice 4471"\/>/);
});

test("the opening line differs by direction", () => {
  // Inbound: they called us, so greet. Outbound: we rang them, so identify
  // ourselves and say why — a silent line makes the callee hang up.
  assert.match(openingPromptFor({}), /Greet the caller/);
  assert.match(openingPromptFor({ direction: "inbound" }), /Greet the caller/);
  const outbound = openingPromptFor({ direction: "outbound", purpose: "Chase invoice 4471" });
  assert.match(outbound, /You placed this call/);
  assert.match(outbound, /an AI assistant/);
  assert.match(outbound, /Chase invoice 4471/);
});

test("an outbound call with no purpose still identifies itself", () => {
  const prompt = openingPromptFor({ direction: "outbound" });
  assert.match(prompt, /an AI assistant/);
  assert.doesNotMatch(prompt, /The reason for the call:/);
});

test("the outbound TwiML URL is derived from the registered inbound one", () => {
  // There is no inbound request to read a forwarded host from when WE are the
  // caller, so the URL has to come from what was stored at register time.
  assert.equal(
    outboundTwimlUrl("https://rt.example/api/agents/sales/channels/voice/incoming"),
    "https://rt.example/api/agents/sales/channels/voice/outbound",
  );
});

test("a connection made before outbound existed fails with a fixable message", () => {
  assert.throws(() => outboundTwimlUrl(""), /reconnect the number/i);
});

test("non-E.164 destinations are rejected before any Twilio call", async () => {
  for (const to of ["5551234567", "+1 555 123 4567", "hello", ""]) {
    assert.equal(E164_RE.test(to), false, to);
    await assert.rejects(
      placeOutboundCall({ agentSlug: "sales", to, purpose: "x" }),
      /international number/i,
      to,
    );
  }
});

test("an agent with no connected number cannot dial", async () => {
  const keys = twilioSecretKeys("nophone");
  for (const key of Object.values(keys)) delete process.env[key];
  await assert.rejects(
    placeOutboundCall({ agentSlug: "nophone", to: "+15551234567", purpose: "x" }),
    /no phone number connected/i,
  );
});

test("an agent will not ring its own number", async () => {
  const keys = twilioSecretKeys("selfdial");
  process.env[keys.accountSid] = "AC123";
  process.env[keys.authToken] = "tok";
  process.env[keys.phoneNumber] = "+15551234567";
  process.env[keys.webhookUrl] = "https://rt.example/api/agents/selfdial/channels/voice/incoming";
  try {
    await assert.rejects(
      placeOutboundCall({ agentSlug: "selfdial", to: "+15551234567", purpose: "x" }),
      /own number/i,
    );
  } finally {
    for (const key of Object.values(keys)) delete process.env[key];
  }
});
