import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";

/**
 * Symmetric encryption for serverless-lane secrets at rest in Supabase (MCP auth
 * headers, ChatGPT/Codex OAuth tokens). AES-256-GCM with an scrypt-derived key —
 * the same envelope the runtime's secret store uses
 * (apps/mastra-runtime/src/secrets.ts), lifted into the control plane (which had
 * no encrypt/decrypt helper). Keyed by `FUNFO_SECRET_ENCRYPTION_KEY` (the
 * Agent OS-global control-plane key); `MASTRA_ENCRYPTION_KEY` is honoured as a
 * legacy alias so already-deployed environments keep decrypting until migrated.
 *
 * Pure node module on purpose — no `server-only`, no `@/` alias — so the ops
 * script (`serverless:add-mcp`, run via tsx) can import it too. Reads the key
 * straight from `process.env`.
 */

const ENV_KEY = "FUNFO_SECRET_ENCRYPTION_KEY";
/** Legacy name for the same value — kept so deployed envs keep decrypting. */
const LEGACY_ENV_KEY = "MASTRA_ENCRYPTION_KEY";

function readKey(): string | undefined {
  return process.env[ENV_KEY] || process.env[LEGACY_ENV_KEY];
}

export type EncryptedEnvelope = {
  v: 1;
  alg: "aes-256-gcm";
  kdf: "scrypt";
  salt: string;
  iv: string;
  tag: string;
  ct: string;
};

/** Whether the secret-encryption key is set (required to encrypt/decrypt secrets). */
export function encryptionConfigured(): boolean {
  return Boolean(readKey());
}

/**
 * The secret that signs what we hand out and later trust again: an OAuth
 * `state` (which names the agent and the person a sign-in is for) and a
 * reviewed change preview. It is the encryption key itself, so values signed
 * before this helper existed keep verifying.
 *
 * There is deliberately no fallback. A constant would be readable in the
 * source, and anyone holding it could forge a `state` that files their own
 * account under someone else's agent. A missing key fails the request instead.
 */
export function requireSigningKey(): string {
  const secret = readKey();
  if (!secret) {
    throw new Error(`${ENV_KEY} is required to sign sign-in links but is not set.`);
  }
  return secret;
}

function deriveKey(salt: Buffer): Buffer {
  const secret = readKey();
  if (!secret) {
    throw new Error(
      `${ENV_KEY} is required to encrypt/decrypt stored secrets but is not set.`,
    );
  }
  return scryptSync(secret, salt, 32);
}

export function encryptJson(value: unknown): EncryptedEnvelope {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", deriveKey(salt), iv);
  const plaintext = Buffer.from(JSON.stringify(value), "utf8");
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return {
    v: 1,
    alg: "aes-256-gcm",
    kdf: "scrypt",
    salt: salt.toString("base64"),
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    ct: ciphertext.toString("base64"),
  };
}

export function decryptJson<T = unknown>(envelope: EncryptedEnvelope): T {
  if (!envelope || envelope.v !== 1 || envelope.alg !== "aes-256-gcm" || envelope.kdf !== "scrypt") {
    throw new Error("decryptJson: unrecognized envelope");
  }
  const salt = Buffer.from(envelope.salt, "base64");
  const decipher = createDecipheriv("aes-256-gcm", deriveKey(salt), Buffer.from(envelope.iv, "base64"));
  decipher.setAuthTag(Buffer.from(envelope.tag, "base64"));
  const plaintext = Buffer.concat([
    decipher.update(Buffer.from(envelope.ct, "base64")),
    decipher.final(),
  ]);
  return JSON.parse(plaintext.toString("utf8")) as T;
}
