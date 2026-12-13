import type { SpecialistTemplate } from "@/lib/specialists/types";

/**
 * Where one specialist's update stands. Absent = nothing asked yet. `done` and
 * `failed` stay until the Talent pool is left (see `settle`), so a finished row
 * keeps its place in the update list instead of vanishing from under the
 * pointer.
 */
export type SpecialistUpdateState = "queued" | "updating" | "done" | "failed";

export type SpecialistUpdateEntry = {
  state: SpecialistUpdateState;
  /** Why the last try failed, ready to show. Set only while `failed`. */
  error: string | null;
  /**
   * The version the instance was on when the update was first asked for: once
   * it lands the agent row carries the new version, and the row that stays in
   * the list still has to say what it moved from. A retry keeps it.
   */
  startedFrom: string | null;
  /** When it reached `done` or `failed` (ms since the epoch); null before. */
  finishedAt: number | null;
};

export type SpecialistUpdateJob = {
  /** The agent computer the update belongs to; its rows are kept apart. */
  workspaceSlug: string;
  template: SpecialistTemplate;
  startedFrom: string | null;
  /** The update itself, bound to that agent computer when it was asked for. Throws a display-ready message. */
  run: () => Promise<void>;
};

export type SpecialistUpdateRunSummary = {
  /** Every agent computer a job of this run belonged to. */
  workspaceSlugs: string[];
  updated: number;
  failed: number;
};

export type SpecialistUpdateStoreHooks = {
  /** One job failed (the run goes on to the next). */
  onFailed?: (job: SpecialistUpdateJob, reason: string) => void;
  /** The line ran dry (once per run, after its last job). */
  onRunEnd?: (summary: SpecialistUpdateRunSummary) => Promise<void> | void;
  now?: () => number;
};

type Entries = Readonly<Record<string, SpecialistUpdateEntry>>;

const NO_ENTRIES: Entries = Object.freeze({});

/**
 * One line of specialist updates for the whole app, kept above the pages so
 * leaving the Talent pool neither stops the line nor forgets how far it got:
 * the page that comes back reads the same entries. Updates run one at a time
 * — CLI reinstalls run on the agent computer and instant applies rewrite
 * agent rows, and parallel ones would contend. A reload or a closed tab still
 * ends it (the provider asks before the page goes).
 *
 * Plain class with a subscribe/snapshot pair for `useSyncExternalStore`, so it
 * can be tested without React.
 */
export class SpecialistUpdateStore {
  #entries: Record<string, Entries> = {};
  #leftAt: Record<string, number> = {};
  #waiting: SpecialistUpdateJob[] = [];
  #running = false;
  #busy = false;
  #listeners = new Set<() => void>();
  #hooks: SpecialistUpdateStoreHooks;
  #now: () => number;

  constructor(hooks: SpecialistUpdateStoreHooks = {}) {
    this.#hooks = hooks;
    this.#now = hooks.now ?? Date.now;
  }

  /** Swap the callbacks (the provider re-renders with a new locale or `t`). */
  setHooks(hooks: Omit<SpecialistUpdateStoreHooks, "now">): void {
    this.#hooks = { ...hooks, now: this.#hooks.now };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  /** This agent computer's entries by template slug. Same object until one changes. */
  entries(workspaceSlug: string): Entries {
    return this.#entries[workspaceSlug] ?? NO_ENTRIES;
  }

  /** Anything waiting or running, on any agent computer. */
  busy(): boolean {
    return this.#busy;
  }

  /**
   * Ask for these updates. One already waiting, running or done here is
   * skipped; a failed one is tried again.
   */
  enqueue(jobs: SpecialistUpdateJob[]): void {
    for (const job of jobs) {
      const current = this.entries(job.workspaceSlug)[job.template.slug];
      if (current && current.state !== "failed") continue;
      this.#waiting.push(job);
      this.#set(job.workspaceSlug, job.template.slug, {
        state: "queued",
        error: null,
        startedFrom: current ? current.startedFrom : job.startedFrom,
        finishedAt: null,
      });
    }
    // A run already in progress picks the new ones up from `#waiting`.
    if (this.#running || this.#waiting.length === 0) return;
    void this.#drain();
  }

  /** The Talent pool closed on this agent computer. */
  leave(workspaceSlug: string): void {
    this.#leftAt[workspaceSlug] = this.#now();
  }

  /** When the Talent pool last closed on this agent computer (0 = never). */
  lastLeftAt(workspaceSlug: string): number {
    return this.#leftAt[workspaceSlug] ?? 0;
  }

  /**
   * A new visit to the Talent pool began, after the one that ended at
   * `visitStart` (`lastLeftAt` read as it opened): drop the rows that visit
   * already showed finished. A row that finished while the person was away is
   * kept, so coming back shows how the run ended. Idempotent, so a repeated
   * mount effect changes nothing.
   */
  settle(workspaceSlug: string, visitStart: number): void {
    const entries = this.#entries[workspaceSlug];
    if (!entries) return;
    let next: Record<string, SpecialistUpdateEntry> | null = null;
    for (const [slug, entry] of Object.entries(entries)) {
      if (entry.finishedAt === null || entry.finishedAt > visitStart) continue;
      next ??= { ...entries };
      delete next[slug];
    }
    if (!next) return;
    this.#entries = { ...this.#entries, [workspaceSlug]: next };
    this.#emit();
  }

  async #drain(): Promise<void> {
    this.#running = true;
    const workspaceSlugs = new Set<string>();
    let updated = 0;
    let failed = 0;
    try {
      for (let job = this.#waiting.shift(); job; job = this.#waiting.shift()) {
        const { workspaceSlug, template } = job;
        workspaceSlugs.add(workspaceSlug);
        this.#patch(workspaceSlug, template.slug, { state: "updating" });
        try {
          await job.run();
          this.#patch(workspaceSlug, template.slug, { state: "done", finishedAt: this.#now() });
          updated += 1;
        } catch (err) {
          const reason = err instanceof Error ? err.message : String(err);
          this.#patch(workspaceSlug, template.slug, {
            state: "failed",
            error: reason,
            finishedAt: this.#now(),
          });
          failed += 1;
          try {
            this.#hooks.onFailed?.(job, reason);
          } catch {
            // A toast that throws must not stop the line.
          }
        }
      }
    } finally {
      this.#running = false;
    }
    // Once for the whole run: the rows read `done` meanwhile, so nothing waits
    // on this to look right.
    try {
      await this.#hooks.onRunEnd?.({ workspaceSlugs: [...workspaceSlugs], updated, failed });
    } catch {
      // Refreshing the agent list is a nicety; the rows already say `done`.
    }
  }

  #set(workspaceSlug: string, slug: string, entry: SpecialistUpdateEntry): void {
    this.#entries = {
      ...this.#entries,
      [workspaceSlug]: { ...this.entries(workspaceSlug), [slug]: entry },
    };
    this.#emit();
  }

  #patch(workspaceSlug: string, slug: string, change: Partial<SpecialistUpdateEntry>): void {
    const current = this.entries(workspaceSlug)[slug];
    if (!current) return;
    this.#set(workspaceSlug, slug, { ...current, ...change });
  }

  #emit(): void {
    this.#busy = Object.values(this.#entries).some((entries) =>
      Object.values(entries).some((e) => e.state === "queued" || e.state === "updating"),
    );
    for (const listener of this.#listeners) listener();
  }
}
