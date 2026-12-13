import type { ActiveWork } from "@/lib/runtime/update-guard";

/**
 * The size of the Mac app's VM: how many of the Mac's processors it may use
 * and how much of its memory. The process that runs the VM keeps it
 * (`local/mac/vm/Sources/agentos-vm/Sizing.swift`); these are the shapes its
 * bridge answers with, shared by the API route and the Settings card.
 */
export type LocalVmSize = { cpus: number; memoryGb: number };

export type LocalSizeStatus = {
  /** What this start runs at. */
  running: LocalVmSize;
  /** What the next start will use: differs from `running` until Agent OS restarts. */
  next: LocalVmSize;
  /** `flags`: fixed by the command line (development), and cannot be changed here. */
  source: "flags" | "chosen" | "standard";
  standard: LocalVmSize;
  /** The sizes this Mac may pick, smallest first. */
  options: LocalVmSize[];
  /** The Mac itself. */
  mac: { cpus: number; memoryGb: number };
  /** The agent computer's share of `running`, and of `next`. */
  computerMemoryGb: number;
  nextComputerMemoryGb: number;
  /** What the rest of the stack keeps at any size. */
  keptForTheRestGb: number;
};

/**
 * What `/api/local/size` answers. `size` is null where there is no size to
 * change: the cloud, `local/up.sh`, or a Mac app from before sizes could be
 * chosen. `activeWork` is what a restart would end, read only while one is
 * waiting.
 */
export type LocalSizeAnswer = {
  size: LocalSizeStatus | null;
  canChange: boolean;
  activeWork: ActiveWork | null;
};

export function sameSize(a: LocalVmSize, b: LocalVmSize): boolean {
  return a.cpus === b.cpus && a.memoryGb === b.memoryGb;
}

/** A new size was picked and Agent OS has not restarted into it yet. */
export function restartWaiting(status: LocalSizeStatus): boolean {
  return status.source !== "flags" && !sameSize(status.running, status.next);
}

/** The agent computer's share of a VM of this size (Sizing.computerMemoryMb). */
export function agentsMemoryGb(status: LocalSizeStatus, size: LocalVmSize): number {
  return Math.max(size.memoryGb - status.keptForTheRestGb, 2);
}

/** The most this Mac may give Agent OS: half its memory (Sizing.swift, rule 1). */
export function macShareGb(status: LocalSizeStatus): number {
  return Math.floor(status.mac.memoryGb / 2);
}
