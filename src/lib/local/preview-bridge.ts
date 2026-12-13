import "server-only";

import { bridgeRequest, hostBridge } from "./host-bridge";
import { readStopResult, type StopResult } from "./preview-programs";

/** One program as the VM tool on the Mac reports it (local/mac/vm, Preview.swift). */
export type BridgeProgram = {
  port: number;
  macPort?: number;
  name: string;
  command: string;
  cwd?: string;
  agentSlug?: string;
  /** A server on the Mac itself, from a folder picked for `agentSlug` (MacServers.swift). */
  onMac?: boolean;
  /** When it started, in milliseconds since 1970. */
  startedAt?: number;
  /** For a server on the Mac: the chat whose coding run started it (MacServers.swift). */
  threadId?: string;
  /** For a server on the Mac: the memory it holds, in bytes (a Mac app from 2026-12-11 on). */
  memoryBytes?: number;
  /** For a server on the Mac: when it stops by itself if nothing uses it first (a Mac app from 2026-12-11 on). */
  idleStopAt?: number;
};

/**
 * The programs agents are running on a port, and the port each answers on on
 * the Mac. `supported: false` where nothing carries them: an edition with no
 * bridge (the cloud, the Docker edition), or a Mac app from before this,
 * whose bridge does not know the question.
 */
export async function readPreviewPrograms(): Promise<{ supported: boolean; programs: BridgeProgram[] }> {
  if (!hostBridge()) return { supported: false, programs: [] };
  try {
    const answer = await bridgeRequest<{ ports?: BridgeProgram[] }>("/preview/ports", undefined, 5_000);
    return { supported: true, programs: Array.isArray(answer.ports) ? answer.ports : [] };
  } catch {
    return { supported: false, programs: [] };
  }
}

/**
 * The Stop button of that list, for a server on the Mac itself. The VM tool
 * on the Mac decides what ends: only a server that listens on `port` from a
 * folder picked for `agentSlug`, worked out there from the port
 * (MacServers.swift). `supported: false` when nothing here can stop one: no
 * bridge, or a Mac app from before this, whose bridge does not know the
 * question.
 *
 * The newest Mac app answers once it knows whether the server is gone (up to
 * about eight seconds), and says why when it is not (`readStopResult`).
 */
export async function stopMacServer(input: {
  port: number;
  agentSlug: string;
}): Promise<StopResult & { supported: boolean }> {
  if (!hostBridge()) return { stopped: false, supported: false };
  try {
    const answer = await bridgeRequest<unknown>("/preview/stop", input, 20_000);
    return { ...readStopResult(answer), supported: true };
  } catch (error) {
    // The bridge's answer to an address it does not have.
    const unknown = error instanceof Error && error.message === "not found";
    return { stopped: false, supported: !unknown };
  }
}
