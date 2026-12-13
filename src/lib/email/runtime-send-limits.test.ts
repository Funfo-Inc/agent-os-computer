import assert from "node:assert/strict";
import { test } from "node:test";

import {
  RUNTIME_EMAIL_MAX_MESSAGES,
  RUNTIME_EMAIL_MAX_RECIPIENTS,
  platformSenderAddress,
  runtimeEmailFromName,
  runtimeEmailLimitError,
  runtimeEmailUsage,
} from "./runtime-send-limits";

test("usage is the number of rows and the sum of their recipients", () => {
  assert.deepEqual(runtimeEmailUsage([]), { messages: 0, recipients: 0 });
  assert.deepEqual(
    runtimeEmailUsage([{ recipient_count: 3 }, { recipient_count: null }, { recipient_count: 50 }, { recipient_count: -4 }]),
    { messages: 4, recipients: 53 },
  );
});

test("a message fits until either limit would be passed", () => {
  assert.equal(runtimeEmailLimitError({ messages: 0, recipients: 0 }, 1), null);
  assert.equal(runtimeEmailLimitError({ messages: RUNTIME_EMAIL_MAX_MESSAGES - 1, recipients: 10 }, 1), null);
  assert.equal(runtimeEmailLimitError({ messages: 5, recipients: RUNTIME_EMAIL_MAX_RECIPIENTS - 50 }, 50), null);

  assert.match(String(runtimeEmailLimitError({ messages: RUNTIME_EMAIL_MAX_MESSAGES, recipients: 10 }, 1)), /reached its limit/);
  assert.match(
    String(runtimeEmailLimitError({ messages: 5, recipients: RUNTIME_EMAIL_MAX_RECIPIENTS - 49 }, 50)),
    /reached its limit/,
  );
});

test("the refusal names the product, not the provider or a route", () => {
  const text = String(runtimeEmailLimitError({ messages: RUNTIME_EMAIL_MAX_MESSAGES, recipients: 0 }, 1));
  assert.match(text, /Agent OS/);
  assert.doesNotMatch(text, /resend|runtime|\/api\//i);
});

test("the From name cannot end the name or carry an address", () => {
  assert.equal(runtimeEmailFromName("Sana"), "Sana (Agent OS)");
  assert.equal(runtimeEmailFromName("会計アシスタント"), "会計アシスタント (Agent OS)");
  assert.equal(runtimeEmailFromName(null), "Agent OS");
  assert.equal(runtimeEmailFromName("  "), "Agent OS");
  const spoof = runtimeEmailFromName('Support <billing@bank.example>, "X"\r\nBcc: a@b.c');
  assert.doesNotMatch(spoof, /[<>@",;:\r\n]/);
  assert.equal(spoof, "Support billing bank.example X Bcc a b.c (Agent OS)");
  assert.ok(runtimeEmailFromName("x".repeat(500)).length <= 60 + " (Agent OS)".length);
});

test("an agent's From takes only the address out of the platform's sender setting", () => {
  // The setting is a whole From, as the sign-in and invitation mail send it.
  assert.equal(platformSenderAddress("Agent OS <notifications@mail.agent-os.sh>"), "notifications@mail.agent-os.sh");
  assert.equal(platformSenderAddress('"Agent OS" <notifications@mail.agent-os.sh>'), "notifications@mail.agent-os.sh");
  assert.equal(platformSenderAddress("  <notifications@mail.agent-os.sh>  "), "notifications@mail.agent-os.sh");
  assert.equal(platformSenderAddress("notifications@mail.agent-os.sh"), "notifications@mail.agent-os.sh");

  // So the agent's From is one name and one address, never a From inside a From.
  const from = `${runtimeEmailFromName("Sana")} <${platformSenderAddress("Agent OS <notifications@mail.agent-os.sh>")}>`;
  assert.equal(from, "Sana (Agent OS) <notifications@mail.agent-os.sh>");

  for (const broken of [null, "", "Agent OS", "Agent OS <>", "Agent OS <notifications>", "a@b.co, c@d.co", "<a@b.co> extra"]) {
    assert.equal(platformSenderAddress(broken), null, String(broken));
  }
});
