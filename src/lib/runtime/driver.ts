import type { Json } from "@/lib/supabase/types";
import type {
  RuntimeExecResult,
  RuntimeProvider,
  RuntimeRecord,
  RuntimeTransport,
} from "@/lib/runtime/types";

/**
 * What the control plane needs from the place an agent computer runs.
 *
 * `src/lib/runtime/client.ts` is the only caller: feature code goes through
 * the client, and the client asks the record's driver. A route that offers or
 * refuses something by where the computer runs asks `runtimeProviderCan`
 * (`driver-registry.ts`) and never names a provider. Which drivers exist is
 * decided by one file, `installed-drivers.ts`, so an edition that has no cloud
 * provider builds without the provider's folder.
 *
 * Optional members are things a provider may not do at all. The client
 * answers for a missing one the way it always has for that provider (no
 * scale, no sizing, nothing to inspect), so a driver only implements what its
 * provider really has.
 */
export type RuntimeDriver = {
  provider: RuntimeProvider;
  /**
   * Can this provider put an agent computer to sleep? The idle clock, the
   * in-flight lease and scheduled sleep only apply when it can.
   */
  canSleep: boolean;
  /** Minutes of no activity before the active-run guard sleeps a computer; 0 = never. */
  idleMinutes?: () => number;
  /**
   * The URL and secret to reach the computer, waking it unless `wake` is
   * false, in which case a sleeping computer comes back `asleep`.
   */
  ensureReady(record: RuntimeRecord, opts?: { wake?: boolean }): Promise<RuntimeTransport>;
  /** Does the computer answer `/health` now? Never throws. */
  answersHealth(record: RuntimeRecord, timeoutMs: number): Promise<boolean>;
  status(record: RuntimeRecord, opts?: { maxAgeMs?: number }): Promise<RuntimeStatus>;
  exec?(
    record: RuntimeRecord,
    script: string,
    options: RuntimeExecOptions,
  ): Promise<RuntimeExecResult>;
  execWithInput?(record: RuntimeRecord, argv: string[], input: string): Promise<RuntimeExecResult>;
  destroy?(record: RuntimeRecord): Promise<void>;
  /** Missing: the restart is refused with `restartRefusal`, or a generic message. */
  restart?(record: RuntimeRecord): Promise<RuntimeTransport>;
  restartRefusal?: string;
  setScale?(record: RuntimeRecord, instances: 0 | 1): Promise<void>;
  redeployToImage?(
    record: RuntimeRecord,
    imageRef: string,
    opts?: { healthTimeoutMs?: number; maxHealthWaitMs?: number },
  ): Promise<void>;
  /** Is the provider holding one instance it never started? */
  startStuck?(record: RuntimeRecord): Promise<boolean>;
  /** Has the provider started a container for a change asked at `requestedAt`? Null when it can't tell. */
  containerStartedSince?(record: RuntimeRecord, requestedAt: number): Promise<boolean | null>;
  /** Can the provider pull `imageRef`? Fail-open. */
  imagePullable?(imageRef: string): Promise<ImagePullCheck>;
  size?: {
    get(record: RuntimeRecord, opts?: { maxAgeMs?: number }): Promise<RuntimeSize>;
    /** Returns the plan applied. */
    setPlan(record: RuntimeRecord, plan: string): Promise<string>;
    /** Grows the volume (never shrinks it); returns the size applied in GB. */
    setVolume(record: RuntimeRecord, gb: number): Promise<number>;
    /** What a new agent computer gets. */
    defaults(): RuntimeSizeDefaults;
  };
  inspectNetwork?(record: RuntimeRecord): Promise<RuntimeNetwork>;
  /** Did the provider refuse a call because its request budget is spent? */
  isBusy?(err: unknown): boolean;
  /** Create a new agent computer. Only a provider that provisions has it. */
  create?(input: CreateRuntimeInput): Promise<CreatedRuntime>;
};

export type RuntimeExecOptions = {
  timeoutSeconds?: number;
  cwd?: string;
  env?: Record<string, string>;
};

export type RuntimeStatus = {
  status: string;
  region: string | null;
  instances: number | null;
  imageRef: string | null;
};

export type RuntimeNetwork = {
  networkBlockAll: boolean | null;
  networkAllowList: string | null;
};

export type ImagePullCheck = {
  ok: boolean;
  /** Human-readable reason, present when `ok` is false or a check was skipped. */
  detail: string;
};

export type RuntimeSize = {
  /** Current compute plan id (live provider truth). */
  deploymentPlan: string;
  /** Current persistent-volume size in GB (null when unknown). */
  volumeGb: number | null;
};

export type RuntimeSizeDefaults = {
  /** The compute plan a new agent computer gets. */
  plan: string;
  /**
   * The plan the Browser integration moves an agent computer to when its owner
   * asks (headless Chromium needs more memory than the default box), and moves
   * it back from on uninstall. See src/lib/api/runtime-tools-browser.ts.
   */
  browserPlan: string;
  /** The volume a new agent computer gets, in GB. */
  volumeGb: number;
};

/** The env the agent computer's container boots with. Provider-neutral. */
export type RuntimeBootEnv = {
  tenantId: string;
  gatewaySecret: string;
  /** Per-tenant key for the runtime's own encrypted stores. */
  encryptionKey: string;
  auditIngestUrl?: string | null;
  appUrl?: string | null;
  llmProxyUrl?: string | null;
  llmProxyToken?: string | null;
};

export type CreateRuntimeInput = {
  tenantId: string;
  tenantSlug: string;
  tenantName?: string;
  /** Image to boot from; the driver falls back to its own default. */
  imageRef?: string;
  /**
   * The row's `provider_metadata` from before this provision, so a re-provision
   * keeps a tier the computer was moved to (a bigger plan, a grown volume).
   */
  priorMetadata: Json | null;
  env: RuntimeBootEnv;
  /** Fired when the computer exists and the wait for it to boot starts. */
  onBoot?: () => void;
};

export type CreatedRuntime = {
  providerRuntimeId: string;
  runtimeUrl: string;
  region: string | null;
  /** The image it booted, or null when the driver had none to use. */
  imageRef: string | null;
  /** Stored as `workspace_runtimes.provider_metadata`. */
  providerMetadata: Json;
};
