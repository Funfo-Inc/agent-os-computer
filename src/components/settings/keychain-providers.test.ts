import assert from "node:assert/strict";
import { test } from "node:test";

import { RUNTIME_KEY_USAGE } from "../../lib/models/provider-keys";
import {
  KEYCHAIN_SELECT_EVENT,
  MODEL_PROVIDER_KEYS,
  groupKeychainProviders,
  isListedProvider,
  isModelProvider,
  providerForKey,
  requestKeychainKey,
  settingsItemForKey,
  takeRequestedKeychainKey,
} from "./keychain-providers";
import type { KeychainKeyItem } from "./runtime-secrets";

function keyItems(saved: string[]): KeychainKeyItem[] {
  return RUNTIME_KEY_USAGE.map((usage) => ({
    key: usage.key,
    usage,
    secret: saved.includes(usage.key) ? {
      key: usage.key,
      namespace: "catalog",
      masked: `${usage.key.slice(0, 4)}********test`,
      length: 24,
      updatedAt: "2026-10-22T00:00:00Z",
    } : null,
    dependents: [],
    blocked: false,
  }));
}

test("only saved providers appear in the list; all unused providers remain available to add", () => {
  const groups = groupKeychainProviders(keyItems(["OPENAI_API_KEY", "EXA_API_KEY"]));
  assert.deepEqual(groups.filter((group) => group.configured).map((group) => group.label), ["OpenAI", "Exa"]);
  assert.deepEqual(groups.filter((group) => !group.configured).map((group) => group.label), [
    "Anthropic", "Google Gemini", "Brave Search", "OpenRouter", "BytePlus", "ElevenLabs", "Salesforce", "AWS", "Supabase", "Vercel", "Cloudflare",
  ]);
});

test("an empty store has no saved providers and zero-length secrets stay hidden", () => {
  assert.ok(groupKeychainProviders(keyItems([])).every((group) => !group.configured));
  const items = keyItems(["OPENAI_API_KEY"]);
  items[0].secret!.length = 0;
  assert.ok(groupKeychainProviders(items).every((group) => !group.configured));
});

test("AWS is one entry containing all three editable fields; its region is optional", () => {
  const groups = groupKeychainProviders(keyItems(["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"]));
  const aws = groups.filter((group) => group.label === "AWS");
  assert.equal(aws.length, 1);
  assert.equal(aws[0].configured, true);
  assert.equal(aws[0].incomplete, false);
  assert.deepEqual(aws[0].items.map((item) => item.key), ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_DEFAULT_REGION"]);
  assert.equal(aws[0].preview?.key, "AWS_ACCESS_KEY_ID");
});

test("partial AWS setup stays visible and incomplete, including a region-only entry", () => {
  for (const key of ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_DEFAULT_REGION"]) {
    const aws = groupKeychainProviders(keyItems([key])).find((group) => group.label === "AWS")!;
    assert.equal(aws.configured, true);
    assert.equal(aws.incomplete, true);
    assert.equal(aws.preview?.key ?? null, key === "AWS_ACCESS_KEY_ID" ? key : null);
  }
});

test("clearing the last saved AWS field moves it back to available without changing its identity", () => {
  const saved = groupKeychainProviders(keyItems(["AWS_DEFAULT_REGION"])).find((group) => group.label === "AWS")!;
  const removed = groupKeychainProviders(keyItems([])).find((group) => group.label === "AWS")!;
  assert.equal(removed.id, saved.id);
  assert.equal(removed.configured, false);
  assert.equal(removed.incomplete, false);
});

test("a missing key an agent needs is listed; one nobody needs waits in Add provider", () => {
  const items = keyItems(["EXA_API_KEY"]);
  const byteplus = items.find((item) => item.key === "BYTEPLUS_API_KEY")!;
  byteplus.blocked = true;
  byteplus.dependents = [{ name: "Video", via: ["Video generation"] }];
  const groups = groupKeychainProviders(items);
  assert.deepEqual(groups.filter(isListedProvider).map((group) => group.label), ["Exa", "BytePlus"]);
  const listed = groups.find((group) => group.label === "BytePlus")!;
  assert.equal(listed.configured, false);
  assert.equal(listed.blocked, true);
  assert.deepEqual(listed.items[0].dependents, byteplus.dependents);
});

test("a key name finds the provider that holds it, including one field of AWS", () => {
  const groups = groupKeychainProviders(keyItems([]));
  assert.equal(providerForKey(groups, "OPENROUTER_API_KEY")?.label, "OpenRouter");
  assert.equal(providerForKey(groups, "AWS_SECRET_ACCESS_KEY")?.label, "AWS");
  assert.equal(providerForKey(groups, "NOT_A_KEY"), null);
});

test("a key asked for reaches an open Keychain now and a closed one when it opens, once", () => {
  const page = new EventTarget();
  const heard: unknown[] = [];
  page.addEventListener(KEYCHAIN_SELECT_EVENT, (event) => {
    heard.push((event as CustomEvent<{ key?: unknown }>).detail?.key);
  });
  const globals = globalThis as { window?: unknown };
  const before = globals.window;
  globals.window = page;
  try {
    assert.equal(takeRequestedKeychainKey(), null);
    requestKeychainKey("ELEVENLABS_API_KEY");
    // An open Keychain hears it.
    assert.deepEqual(heard, ["ELEVENLABS_API_KEY"]);
    // One that opens afterwards reads it, and the one after that does not.
    assert.equal(takeRequestedKeychainKey(), "ELEVENLABS_API_KEY");
    assert.equal(takeRequestedKeychainKey(), null);
    // The newest request wins.
    requestKeychainKey("OPENAI_API_KEY");
    requestKeychainKey("EXA_API_KEY");
    assert.equal(takeRequestedKeychainKey(), "EXA_API_KEY");
  } finally {
    globals.window = before;
  }
});

test("model keys live on Providers, every other key in Keychain", () => {
  for (const key of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "OPENROUTER_API_KEY"]) {
    assert.equal(settingsItemForKey(key), "Providers", key);
  }
  // Gemini bills no model in the picker: it is a tool key.
  for (const key of ["GEMINI_API_KEY", "ELEVENLABS_API_KEY", "EXA_API_KEY", "AWS_ACCESS_KEY_ID", "NOT_A_KEY"]) {
    assert.equal(settingsItemForKey(key), "Keychain", key);
  }
  const groups = groupKeychainProviders(keyItems([]));
  assert.deepEqual(groups.filter(isModelProvider).map((group) => group.label), ["OpenAI", "Anthropic", "OpenRouter"]);
  // Every model key is a key the Keychain's store knows.
  for (const key of MODEL_PROVIDER_KEYS) assert.ok(providerForKey(groups, key), key);
});

test("a model key asked for waits for Providers, and Keychain leaves it there", () => {
  const globals = globalThis as { window?: unknown };
  const before = globals.window;
  globals.window = new EventTarget();
  try {
    requestKeychainKey("ANTHROPIC_API_KEY");
    assert.equal(takeRequestedKeychainKey("Keychain"), null);
    assert.equal(takeRequestedKeychainKey("Providers"), "ANTHROPIC_API_KEY");
    assert.equal(takeRequestedKeychainKey("Providers"), null);
    requestKeychainKey("ELEVENLABS_API_KEY");
    assert.equal(takeRequestedKeychainKey("Providers"), null);
    assert.equal(takeRequestedKeychainKey(), "ELEVENLABS_API_KEY");
  } finally {
    globals.window = before;
  }
});
