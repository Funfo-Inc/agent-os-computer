import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import type { RuntimeEnv } from "./config";
import { loadRuntimeSecretStore, saveRuntimeSecretStore } from "./secrets";

/**
 * Rotating a tenant's gateway secret (scripts/rotate-runtime-secrets.mts).
 * The Keychain file's key derives from that secret, so the restart that
 * rotates it must re-save the file under the new one — or the tenant loses
 * every saved key and sign-in.
 *
 * ⚠️ CI's root `pnpm test` does not reach apps/mastra-runtime/src/**; run
 * `npm --prefix apps/mastra-runtime test` when touching this.
 */

const OLD = "old-gateway-secret";
const NEW = "new-gateway-secret";

function envFor(root: string, gatewaySecret: string, previous: string | null = null): RuntimeEnv {
  return {
    tenantId: "tenant-1",
    root,
    gatewaySecret,
    gatewaySecretPrevious: previous,
  } as RuntimeEnv;
}

async function withKeychainUnder(secret: string, fn: (root: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "keychain-rotation-"));
  try {
    const store = await loadRuntimeSecretStore(envFor(root, secret));
    store.payload.records.llm = {
      OPENAI_API_KEY: { value: "sk-test", updatedAt: "2026-10-31T00:00:00.000Z" },
    };
    await saveRuntimeSecretStore(store, envFor(root, secret));
    await fn(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("a rotated secret opens the Keychain through the previous one and re-saves it", async () => {
  await withKeychainUnder(OLD, async (root) => {
    const store = await loadRuntimeSecretStore(envFor(root, NEW, OLD));
    assert.equal(store.payload.records.llm?.OPENAI_API_KEY?.value, "sk-test");

    // Saved under the new secret: it opens without the previous one, and the
    // old secret no longer opens it.
    const after = await loadRuntimeSecretStore(envFor(root, NEW));
    assert.equal(after.payload.records.llm?.OPENAI_API_KEY?.value, "sk-test");
    await assert.rejects(loadRuntimeSecretStore(envFor(root, OLD)));
  });
});

test("without the previous secret a rotated Keychain still fails loudly", async () => {
  await withKeychainUnder(OLD, async (root) => {
    await assert.rejects(loadRuntimeSecretStore(envFor(root, NEW)));
  });
});

test("a wrong previous secret fails and leaves the file as it was", async () => {
  await withKeychainUnder(OLD, async (root) => {
    await assert.rejects(loadRuntimeSecretStore(envFor(root, NEW, "not-the-old-one")));
    const store = await loadRuntimeSecretStore(envFor(root, OLD));
    assert.equal(store.payload.records.llm?.OPENAI_API_KEY?.value, "sk-test");
  });
});

test("the current secret wins when the file is already under it", async () => {
  await withKeychainUnder(NEW, async (root) => {
    const store = await loadRuntimeSecretStore(envFor(root, NEW, OLD));
    assert.equal(store.payload.records.llm?.OPENAI_API_KEY?.value, "sk-test");
  });
});

test("saving leaves no temp file beside the Keychain", async () => {
  await withKeychainUnder(OLD, async (root) => {
    // The file and the copy kept at each save (secrets-backup.test.ts), nothing else.
    assert.deepEqual((await readdir(join(root, "config"))).sort(), [
      "runtime-secrets.enc.json",
      "runtime-secrets.enc.json.bak",
    ]);
  });
});
