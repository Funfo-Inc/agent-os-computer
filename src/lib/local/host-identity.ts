import "server-only";

import { execFile } from "node:child_process";
import { userInfo } from "node:os";

import { bridgeRequest, hostBridge } from "./host-bridge";
import {
  firstAppleLanguage,
  resolveHostIdentity,
  type HostIdentity,
  type RawHostIdentity,
} from "./host-identity-values";

/**
 * What this Mac is called, who is using it and in which language, for the
 * welcome screen of a local edition.
 *
 * The Mac app runs the web app in Linux inside its VM, where the hostname and
 * the user are the container's. There the values come from macOS through the
 * host bridge (`GET /host/identity`, `Bridge.swift`). The Docker edition runs
 * the web app on the Mac itself and asks macOS directly. The same split as
 * `providers.ts`.
 *
 * Nothing here leaves the machine, and nothing fails: a value macOS does not
 * give falls back in `resolveHostIdentity`.
 */

const READ_TIMEOUT_MS = 5_000;

/** What a command printed, or "" when it is missing, fails or takes too long. */
function read(command: string, args: string[]): Promise<string> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: READ_TIMEOUT_MS, maxBuffer: 64 * 1024 }, (err, stdout) => {
      resolve(err ? "" : String(stdout ?? "").trim());
    });
  });
}

function accountName(): string {
  try {
    return userInfo().username;
  } catch {
    return "";
  }
}

async function readDirectly(): Promise<RawHostIdentity> {
  const [computerName, fullName, shortName, languages] = await Promise.all([
    read("/usr/sbin/scutil", ["--get", "ComputerName"]),
    read("/usr/bin/id", ["-F"]),
    read("/usr/bin/id", ["-un"]),
    read("/usr/bin/defaults", ["read", "-g", "AppleLanguages"]),
  ]);
  return { computerName, fullName, shortName: shortName || accountName(), language: firstAppleLanguage(languages) };
}

export async function hostIdentity(): Promise<HostIdentity> {
  let raw: RawHostIdentity | null = null;
  try {
    raw = hostBridge() ? await bridgeRequest<RawHostIdentity>("/host/identity", undefined, READ_TIMEOUT_MS) : await readDirectly();
  } catch (err) {
    // An older Mac app has no such route. The welcome still opens, with the fallbacks.
    console.warn("[local/host-identity] could not read this Mac's identity", err);
  }
  return resolveHostIdentity(raw);
}
