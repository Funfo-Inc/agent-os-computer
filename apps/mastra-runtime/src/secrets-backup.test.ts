import assert from "node:assert/strict";
import { chmod, mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import type { RuntimeEnv } from "./config";
import {
  holdRuntimeSecretStore,
  loadRuntimeSecretStore,
  patchRuntimeSecrets,
  runtimeSecretsBackupPath,
  runtimeSecretsPath,
  saveRuntimeSecretStore,
} from "./secrets";

/**
 * The Keychain file is the only place the keys live. A file that could not be
 * opened used to stop the computer at its next start with every key gone; the
 * copy kept at each save now brings it back.
 */

const SECRET = "gateway-secret";

function envFor(root: string, gatewaySecret = SECRET, previous: string | null = null): RuntimeEnv {
  return { tenantId: "tenant-1", root, gatewaySecret, gatewaySecretPrevious: previous } as RuntimeEnv;
}

async function withSavedKeychain(fn: (root: string) => Promise<void>, secret = SECRET) {
  const root = await mkdtemp(join(tmpdir(), "keychain-backup-"));
  try {
    const store = await loadRuntimeSecretStore(envFor(root, secret));
    store.payload.records.llm = { OPENAI_API_KEY: { value: "sk-test", updatedAt: "2026-12-11T00:00:00.000Z" } };
    await saveRuntimeSecretStore(store, envFor(root, secret));
    await fn(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const savedKey = async (root: string, secret = SECRET, previous: string | null = null) =>
  (await loadRuntimeSecretStore(envFor(root, secret, previous))).payload.records.llm?.OPENAI_API_KEY?.value;

test("every save keeps a copy with the same content", async () => {
  await withSavedKeychain(async (root) => {
    const file = await readFile(runtimeSecretsPath(root), "utf8");
    assert.equal(await readFile(runtimeSecretsBackupPath(root), "utf8"), file);
    assert.ok(!file.includes("sk-test"), "the copy is encrypted like the file");
  });
});

test("a Keychain file something else wrote over is put back from the copy", async () => {
  await withSavedKeychain(async (root) => {
    // What a sign-in tool wrote through a planted link, before that was closed.
    await writeFile(runtimeSecretsPath(root), '{"OPENAI_API_KEY":"not-a-keychain","tokens":{}}\n');
    assert.equal(await savedKey(root), "sk-test");
    // The file itself is whole again, so the next start does not depend on the copy.
    await rm(runtimeSecretsBackupPath(root));
    assert.equal(await savedKey(root), "sk-test");
  });
});

test("an empty or torn Keychain file is put back from the copy", async () => {
  for (const damage of ["", '{"version":1,"algorithm":"aes-256-gcm","kdf":"scr']) {
    await withSavedKeychain(async (root) => {
      await writeFile(runtimeSecretsPath(root), damage);
      assert.equal(await savedKey(root), "sk-test");
    });
  }
});

test("an empty file with no copy starts with no keys instead of stopping the computer", async () => {
  await withSavedKeychain(async (root) => {
    await rm(runtimeSecretsBackupPath(root));
    await writeFile(runtimeSecretsPath(root), "");
    const store = await loadRuntimeSecretStore(envFor(root));
    assert.deepEqual(store.payload.records, {});
  });
});

test("a damaged file with no usable copy still stops the start, so nothing is silently dropped", async () => {
  await withSavedKeychain(async (root) => {
    await rm(runtimeSecretsBackupPath(root));
    await writeFile(runtimeSecretsPath(root), "not json at all");
    await assert.rejects(loadRuntimeSecretStore(envFor(root)));
  });
  await withSavedKeychain(async (root) => {
    await writeFile(runtimeSecretsPath(root), "not json at all");
    await writeFile(runtimeSecretsBackupPath(root), "nor is this");
    await assert.rejects(loadRuntimeSecretStore(envFor(root)));
  });
});

test("the copy does not hide a wrong gateway secret", async () => {
  await withSavedKeychain(async (root) => {
    await assert.rejects(loadRuntimeSecretStore(envFor(root, "some-other-secret")));
  });
});

test("after a rotation, a copy still under the previous secret restores the file under the new one", async () => {
  await withSavedKeychain(async (root) => {
    await writeFile(runtimeSecretsPath(root), "");
    assert.equal(await savedKey(root, "new-secret", "old-secret"), "sk-test");
    // Both are now under the new secret: the previous one can go.
    assert.equal(await savedKey(root, "new-secret"), "sk-test");
    await writeFile(runtimeSecretsPath(root), "");
    assert.equal(await savedKey(root, "new-secret"), "sk-test");
  }, "old-secret");
});

test("an empty file beside a copy that does not open stops the start and leaves the copy alone", async () => {
  await withSavedKeychain(async (root) => {
    const copy = await readFile(runtimeSecretsBackupPath(root), "utf8");
    await writeFile(runtimeSecretsPath(root), "");
    // A wrong gateway secret: starting with no keys would write over the copy
    // at the next save, and the right secret still opens it.
    await assert.rejects(loadRuntimeSecretStore(envFor(root, "some-other-secret")));
    // A secret rotated with the previous one not at hand.
    await assert.rejects(loadRuntimeSecretStore(envFor(root, "new-secret")));
    assert.equal(await readFile(runtimeSecretsBackupPath(root), "utf8"), copy);
    assert.equal(await savedKey(root), "sk-test");
  });
});

test("when the file cannot be put back, the computer still starts with the copy's keys", async () => {
  await withSavedKeychain(async (root) => {
    const copy = await readFile(runtimeSecretsBackupPath(root), "utf8");
    await writeFile(runtimeSecretsPath(root), "");
    await chmod(join(root, "config"), 0o555);
    try {
      assert.equal(await savedKey(root), "sk-test");
      assert.equal(await readFile(runtimeSecretsBackupPath(root), "utf8"), copy);
    } finally {
      await chmod(join(root, "config"), 0o755);
    }
  });
});

test("saves that overlap all succeed, leave no temp file, and the copy matches the file", async () => {
  await withSavedKeychain(async (root) => {
    const env = envFor(root);
    const store = await loadRuntimeSecretStore(env);
    await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        patchRuntimeSecrets({ env, store, namespace: "llm", patch: { OPENAI_API_KEY: `sk-${i}` } }),
      ),
    );
    assert.deepEqual((await readdir(join(root, "config"))).sort(), [
      "runtime-secrets.enc.json",
      "runtime-secrets.enc.json.bak",
    ]);
    const file = await readFile(runtimeSecretsPath(root), "utf8");
    assert.equal(await readFile(runtimeSecretsBackupPath(root), "utf8"), file);
    assert.equal(await savedKey(root), "sk-24");
  });
});

// A folder this process has not opened yet, as after a restart.
async function asAfterRestart(root: string, fn: (restarted: string) => Promise<void>) {
  const restarted = await mkdtemp(join(tmpdir(), "keychain-restart-"));
  try {
    await rename(join(root, "config"), join(restarted, "config"));
    await fn(restarted);
  } finally {
    await rm(restarted, { recursive: true, force: true });
  }
}

test("a Keychain saved before copies were kept gets its copy the first time it opens", async () => {
  await withSavedKeychain(async (root) => {
    await rm(runtimeSecretsBackupPath(root));
    await asAfterRestart(root, async (restarted) => {
      assert.equal(await savedKey(restarted), "sk-test");
      assert.equal(
        await readFile(runtimeSecretsBackupPath(restarted), "utf8"),
        await readFile(runtimeSecretsPath(restarted), "utf8"),
      );
    });
  });
});

test("a copy older than the file is brought up to date the first time the file opens", async () => {
  await withSavedKeychain(async (root) => {
    const older = await readFile(runtimeSecretsBackupPath(root), "utf8");
    const env = envFor(root);
    const store = await loadRuntimeSecretStore(env);
    // The key was removed, and that save's copy did not land.
    await patchRuntimeSecrets({ env, store, namespace: "llm", patch: { OPENAI_API_KEY: null } });
    await writeFile(runtimeSecretsBackupPath(root), older);
    await asAfterRestart(root, async (restarted) => {
      assert.equal(await savedKey(restarted), undefined);
      // A later restore from the copy must not bring the removed key back.
      await writeFile(runtimeSecretsPath(restarted), "");
      assert.equal(await savedKey(restarted), undefined);
    });
  });
});

test("a change made through a second instance is kept by the server's next save", async () => {
  await withSavedKeychain(async (root) => {
    const env = envFor(root);
    const held = await loadRuntimeSecretStore(env);
    holdRuntimeSecretStore(held);
    // What the phone number's setup does: its own load, then a patch.
    const second = await loadRuntimeSecretStore(env);
    await patchRuntimeSecrets({
      env,
      store: second,
      namespace: "voice",
      patch: { TWILIO_PHONE_NUMBER__RECEPTION: "+15551234567" },
    });
    await patchRuntimeSecrets({ env, store: held, namespace: "llm", patch: { OPENAI_API_KEY: "sk-next" } });
    const after = await loadRuntimeSecretStore(env);
    assert.equal(after.payload.records.voice?.TWILIO_PHONE_NUMBER__RECEPTION?.value, "+15551234567");
    assert.equal(after.payload.records.llm?.OPENAI_API_KEY?.value, "sk-next");
  });
});

test("a missing Keychain file is put back from the copy, not replaced by an empty one", async () => {
  await withSavedKeychain(async (root) => {
    await rm(runtimeSecretsPath(root));
    // Starting with no keys here would write over the copy at the start's
    // first save (the shared-key rules), and every key would be gone.
    const store = await loadRuntimeSecretStore(envFor(root));
    assert.equal(store.payload.records.llm?.OPENAI_API_KEY?.value, "sk-test");
    assert.equal(await readFile(runtimeSecretsPath(root), "utf8"), await readFile(runtimeSecretsBackupPath(root), "utf8"));
  });
});

test("a missing file beside a copy that does not open stops the start and leaves the copy alone", async () => {
  await withSavedKeychain(async (root) => {
    await rm(runtimeSecretsPath(root));
    const copy = await readFile(runtimeSecretsBackupPath(root), "utf8");
    await assert.rejects(loadRuntimeSecretStore(envFor(root, "a-wrong-secret")), /copy kept at the last save cannot be opened/);
    assert.equal(await readFile(runtimeSecretsBackupPath(root), "utf8"), copy);
    assert.deepEqual((await readdir(join(root, "config"))).sort(), ["runtime-secrets.enc.json.bak"]);
  });
});

test("a new computer, with no file and no copy, starts with no keys", async () => {
  const root = await mkdtemp(join(tmpdir(), "keychain-backup-"));
  try {
    assert.deepEqual((await loadRuntimeSecretStore(envFor(root))).payload.records, {});
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("an empty copy counts as no copy: an empty file beside it starts with no keys", async () => {
  await withSavedKeychain(async (root) => {
    // Both cut short by the same full disk. Nothing can be read back from
    // either, so refusing to start would keep the computer down for nothing.
    await writeFile(runtimeSecretsPath(root), "");
    await writeFile(runtimeSecretsBackupPath(root), "");
    assert.deepEqual((await loadRuntimeSecretStore(envFor(root))).payload.records, {});
    await rm(runtimeSecretsPath(root));
    assert.deepEqual((await loadRuntimeSecretStore(envFor(root))).payload.records, {});
  });
});
