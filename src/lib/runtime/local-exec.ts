import "server-only";

import { spawn } from "node:child_process";

import { bridgeRequest, hostBridge } from "@/lib/local/host-bridge";
import { COMPUTER_ROOT_SHELL } from "@/lib/runtime/computer-root";
import type { RuntimeExecResult } from "@/lib/runtime/types";

/**
 * Commands on the local edition's agent computer.
 *
 * The cloud reaches an agent computer's shell through its provider's exec API:
 * as root, through `bash -lc`. The local agent computer is a Docker container
 * on the same machine as the web app, so this asks Docker for the same thing,
 * and the callers see no difference.
 *
 * This is the web app's own channel. Agents cannot reach it: it needs Docker on
 * the machine that runs the web app, not anything inside the container.
 *
 * That works while the web app runs on the same machine as Docker, which is
 * how `local/up.sh` starts it. In the Mac app's VM the web app is a container
 * itself, with no Docker to ask: there the process that runs the VM offers the
 * same thing through the host bridge (`@/lib/local/host-bridge`).
 */

const DEFAULT_TIMEOUT_SECONDS = 120;
const MAX_OUTPUT_BYTES = 32 * 1024 * 1024;

function containerName(): string {
  const name = process.env.LOCAL_RUNTIME_CONTAINER?.trim();
  if (!name) {
    throw new Error("LOCAL_RUNTIME_CONTAINER is not set, so commands cannot reach the local agent computer.");
  }
  return name;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

type DockerResult = { stdout: string; stderr: string; exitCode: number };

function docker(args: string[], opts: { input?: string; timeoutSeconds?: number }): Promise<DockerResult> {
  return new Promise((resolve, reject) => {
    const child = spawn("docker", args, { stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let bytes = 0;
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const timeoutMs = (opts.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS) * 1000;
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish(() => reject(new Error(`Local exec timed out after ${Math.round(timeoutMs / 1000)}s`)));
    }, timeoutMs);
    const collect = (chunk: Buffer, into: "stdout" | "stderr") => {
      bytes += chunk.length;
      if (bytes > MAX_OUTPUT_BYTES) {
        child.kill("SIGKILL");
        finish(() => reject(new Error("Local exec produced too much output")));
        return;
      }
      if (into === "stdout") stdout += chunk.toString();
      else stderr += chunk.toString();
    };
    child.stdout.on("data", (chunk: Buffer) => collect(chunk, "stdout"));
    child.stderr.on("data", (chunk: Buffer) => collect(chunk, "stderr"));
    child.on("error", (err) => finish(() => reject(err)));
    child.on("close", (code) => finish(() => resolve({ stdout, stderr, exitCode: code ?? 1 })));
    child.stdin.on("error", () => undefined);
    child.stdin.end(opts.input ?? "");
  });
}

/** Run `argv` as root in the local agent computer: through the host bridge in the VM, else through Docker. */
async function run(argv: string[], opts: { input?: string; timeoutSeconds?: number }): Promise<DockerResult> {
  if (hostBridge()) {
    const timeoutSeconds = opts.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS;
    return bridgeRequest<DockerResult>(
      "/exec",
      { argv, input: opts.input, timeoutSeconds },
      (timeoutSeconds + 10) * 1000,
    );
  }
  return docker(["exec", "-i", containerName(), ...argv], opts);
}

/** `bash -lc <script>` as root in the local agent computer, like the cloud's exec. */
export async function execLocalRuntime(
  script: string,
  options: { timeoutSeconds?: number; cwd?: string; env?: Record<string, string> } = {},
): Promise<RuntimeExecResult> {
  // No folder named: the computer's own (/home/agentos here, computer-root.ts).
  const cd = options.cwd ? shellQuote(options.cwd) : COMPUTER_ROOT_SHELL;
  const exports = options.env
    ? Object.entries(options.env)
        .map(([k, v]) => `export ${k}=${shellQuote(v)}; `)
        .join("")
    : "";
  const wrapped = `cd ${cd}; ${exports}${script}`;
  const result = await run(["bash", "-lc", wrapped], { timeoutSeconds: options.timeoutSeconds });
  if (result.exitCode !== 0) {
    throw new Error(
      `Local exec failed with exit ${result.exitCode}: ${(result.stderr || result.stdout).slice(0, 500)}`,
    );
  }
  return result;
}

/**
 * Run `argv` as-is with `input` on its stdin. The channel for secrets: nothing
 * of `input` appears in a command line.
 */
export async function execLocalRuntimeWithInput(argv: string[], input: string): Promise<RuntimeExecResult> {
  const result = await run(argv, { input });
  if (result.exitCode !== 0) {
    // stderr only: stdout from a command that went wrong can hold anything.
    throw new Error(
      `Local exec failed with exit ${result.exitCode}: ${(result.stderr || "no error output").slice(0, 500)}`,
    );
  }
  return result;
}
