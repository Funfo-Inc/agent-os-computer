import assert from "node:assert/strict";
import { test } from "node:test";

import {
  inboundCallTwiml,
  parseTwilioFrame,
  twilioClearFrame,
  twilioMediaFrame,
} from "./twilio-protocol";

test("a start frame yields the streamSid and the custom parameters", () => {
  // The agent slug rides as a <Parameter>, because the WebSocket URL's query
  // string is not reliably preserved — customParameters is the contract.
  const parsed = parseTwilioFrame(
    JSON.stringify({
      event: "start",
      streamSid: "MZ123",
      start: { callSid: "CA999", customParameters: { agentSlug: "sales", extra: "x" } },
    }),
  );
  assert.deepEqual(parsed, {
    kind: "start",
    streamSid: "MZ123",
    callSid: "CA999",
    parameters: { agentSlug: "sales", extra: "x" },
  });
});

test("streamSid is read from either the envelope or the start body", () => {
  const parsed = parseTwilioFrame(
    JSON.stringify({ event: "start", start: { streamSid: "MZ456", customParameters: {} } }),
  );
  assert.equal(parsed?.kind, "start");
  assert.equal((parsed as { streamSid: string }).streamSid, "MZ456");
});

test("media frames surface the base64 payload untouched", () => {
  // Untouched matters: the bytes are G.711 mu-law and go straight to the model,
  // so any re-encoding here would be corruption.
  const parsed = parseTwilioFrame(
    JSON.stringify({ event: "media", media: { payload: "//7+/f0=" } }),
  );
  assert.deepEqual(parsed, { kind: "media", payload: "//7+/f0=" });
});

test("malformed frames are dropped, not thrown — a bad frame must not kill a call", () => {
  assert.equal(parseTwilioFrame("not json"), null);
  assert.equal(parseTwilioFrame(JSON.stringify({ event: "media", media: {} })), null);
  assert.equal(parseTwilioFrame(JSON.stringify({ event: "start", start: {} })), null);
});

test("connected and stop are recognised; anything else is reported, not guessed at", () => {
  assert.deepEqual(parseTwilioFrame(JSON.stringify({ event: "connected" })), {
    kind: "connected",
  });
  assert.deepEqual(parseTwilioFrame(JSON.stringify({ event: "stop" })), { kind: "stop" });
  assert.deepEqual(parseTwilioFrame(JSON.stringify({ event: "dtmf", dtmf: {} })), {
    kind: "unknown",
    event: "dtmf",
  });
});

test("a mark echo carries its name; a nameless one is dropped as malformed", () => {
  assert.deepEqual(parseTwilioFrame(JSON.stringify({ event: "mark", mark: { name: "bye" } })), {
    kind: "mark",
    name: "bye",
  });
  assert.equal(parseTwilioFrame(JSON.stringify({ event: "mark", mark: {} })), null);
});

test("outbound frames carry the streamSid Twilio expects", () => {
  assert.deepEqual(JSON.parse(twilioMediaFrame("MZ1", "abc")), {
    event: "media",
    streamSid: "MZ1",
    media: { payload: "abc" },
  });
  assert.deepEqual(JSON.parse(twilioClearFrame("MZ1")), { event: "clear", streamSid: "MZ1" });
});

test("the TwiML connects a BIDIRECTIONAL stream and passes the agent through", () => {
  const xml = inboundCallTwiml({
    streamUrl: "wss://runtime.example/voice/twilio/stream",
    agentSlug: "sales",
    streamToken: "sales.1.nonce.sig",
  });
  // <Connect> is two-way; <Start> only forks audio to us and would leave the
  // caller listening to silence.
  assert.match(xml, /<Connect>/);
  assert.doesNotMatch(xml, /<Start>/);
  assert.match(xml, /<Stream url="wss:\/\/runtime\.example\/voice\/twilio\/stream">/);
  assert.match(xml, /<Parameter name="agentSlug" value="sales"\/>/);
  // The socket is public: without this the stream could not prove it is ours.
  assert.match(xml, /<Parameter name="token" value="sales\.1\.nonce\.sig"\/>/);
});

test("TwiML escapes its inputs — a slug or greeting must not break the document", () => {
  const xml = inboundCallTwiml({
    streamUrl: "wss://h/s?a=1&b=2",
    agentSlug: 'ev"il',
    streamToken: 't"<k>&',
    greeting: "Hi <there> & welcome",
  });
  assert.match(xml, /a=1&amp;b=2/);
  assert.match(xml, /value="ev&quot;il"/);
  assert.match(xml, /name="token" value="t&quot;&lt;k&gt;&amp;"/);
  assert.match(xml, /Hi &lt;there&gt; &amp; welcome/);
});
