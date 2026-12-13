"use client";

import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import toast from "react-hot-toast";

import { useRuntimeAgents } from "@/components/chat/hooks";
import { findMyInstance, findMyInstanceId } from "@/components/integrations/specialist-instances";
import {
  SpecialistUpdateStore,
  type SpecialistUpdateEntry,
} from "@/components/integrations/specialist-update-store";
import { ToastDetails } from "@/components/ui/toaster";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useLocale, useT } from "@/lib/i18n";
import { DEFAULT_LOCALE } from "@/lib/i18n/locales";
import { chatKeys } from "@/lib/query/keys";
import type { SpecialistTemplate } from "@/lib/specialists/types";

/**
 * Adopt the template's current config for the caller's installed instance —
 * CLI specialists reinstall through the runtime tool, instant ones apply the
 * full diff. There's no baseline gating: this adopts the template's current
 * config wholesale, so a name, description, prompt or model the member edited
 * is replaced (the update list says so on the rows it applies to). Network
 * only: the caller owns refresh and feedback. Throws with a display-ready
 * message.
 */
export async function updateSpecialistToLatest(
  apiFetch: (path: string, init?: RequestInit) => Promise<Response>,
  template: SpecialistTemplate,
  fleetAgents: { id: string; isOwner?: boolean }[],
): Promise<void> {
  if (template.provision.kind === "cli") {
    const res = await apiFetch(`/api/agents/specialists/${template.slug}/reinstall`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expectedVersion: template.version }),
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new Error(data?.error ?? `reinstall failed (${res.status})`);
    }
    assertLandedOnVersion(await res.json().catch(() => null), template);
    return;
  }
  // Pull the diff so we adopt exactly what the template ships now.
  const updatesRes = await apiFetch(`/api/agents/specialists/updates`);
  const updates = (await updatesRes.json().catch(() => null)) as {
    specialists?: {
      agentSlug: string;
      toolsAdded: string[];
      toolsRemoved: string[];
      skillsAdded: string[];
      skillsRemoved: string[];
    }[];
  } | null;
  const agentSlug = findMyInstanceId(fleetAgents, template.slug);
  const diff = updates?.specialists?.find((s) => s.agentSlug === agentSlug);
  const res = await apiFetch(`/api/agents/specialists/${template.slug}/apply`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      agentSlug,
      // The version THIS bundle is offering. A server on an older deployment
      // refuses rather than quietly applying its own older template.
      expectedVersion: template.version,
      addTools: diff?.toolsAdded ?? [],
      removeTools: diff?.toolsRemoved ?? [],
      addSkills: diff?.skillsAdded ?? [],
      removeSkills: diff?.skillsRemoved ?? [],
      adoptInstructions: true,
      adoptName: true,
      adoptDescription: true,
      adoptModel: true,
    }),
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(data?.error ?? `update failed (${res.status})`);
  }
  assertLandedOnVersion(await res.json().catch(() => null), template);
}

/**
 * A 200 says the request was handled, not that the instance moved. Both update
 * routes report the version they actually stamped (`toVersion`), so check it
 * against the version this bundle asked for and fail loudly when they differ —
 * without this, a skewed or otherwise no-op apply is indistinguishable from a
 * real one, which is how a green "All specialists updated." toast came to sit
 * on top of three consecutive 1.2.0 → 1.2.0 writes.
 */
function assertLandedOnVersion(body: unknown, template: SpecialistTemplate): void {
  const landed =
    body && typeof body === "object" ? (body as { toVersion?: unknown }).toVersion : undefined;
  // An older server that doesn't report `toVersion` can't be checked; treat the
  // 200 as the answer rather than failing an update that probably worked.
  if (typeof landed !== "string") return;
  if (landed !== template.version) {
    throw new Error(
      `${template.slug} reported success but landed on ${landed}, not ${template.version} — reload the page and try again.`,
    );
  }
}

export type { SpecialistUpdateEntry, SpecialistUpdateState } from "./specialist-update-store";

const SpecialistUpdateStoreContext = React.createContext<SpecialistUpdateStore | null>(null);

/**
 * Holds the app's one line of specialist updates above the pages, the way the
 * meeting recorder holds a recording: an update asked for in the Talent pool
 * keeps running, and keeps its progress, while the person moves around the
 * app (it used to live in the page and was forgotten the moment the page was
 * left). Ends each run with the agent list read again and a toast; a failure
 * toasts on whichever page is open. While anything waits or runs, reloading or
 * closing the tab asks first: that is the one exit that does stop the line.
 */
export function SpecialistUpdateQueueProvider({ children }: { children: React.ReactNode }) {
  const t = useT();
  const { locale } = useLocale();
  const queryClient = useQueryClient();
  const [store] = React.useState(() => new SpecialistUpdateStore());

  React.useEffect(() => {
    store.setHooks({
      onFailed: (job, reason) => {
        const name = (job.template.copy[locale] ?? job.template.copy[DEFAULT_LOCALE]).name;
        toast.error(<ToastDetails title={t("Couldn't update {name}", { name })}>{reason}</ToastDetails>);
      },
      onRunEnd: async ({ workspaceSlugs, updated, failed }) => {
        await Promise.all(
          workspaceSlugs.map((slug) =>
            queryClient
              .invalidateQueries({ queryKey: chatKeys.runtimeAgents(slug) })
              .catch(() => undefined),
          ),
        );
        window.dispatchEvent(new Event("agent-os:agent-saved"));
        if (failed === 0 && updated === 1) toast.success(t("Specialist updated"));
        else if (failed === 0 && updated > 1) toast.success(t("All specialists updated."));
      },
    });
  }, [locale, queryClient, store, t]);

  const busy = React.useSyncExternalStore(
    store.subscribe,
    () => store.busy(),
    () => false,
  );
  React.useEffect(() => {
    if (!busy) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [busy]);

  return (
    <SpecialistUpdateStoreContext.Provider value={store}>{children}</SpecialistUpdateStoreContext.Provider>
  );
}

function useSpecialistUpdateStore(): SpecialistUpdateStore {
  const store = React.useContext(SpecialistUpdateStoreContext);
  if (!store) throw new Error("useSpecialistUpdateQueue needs a SpecialistUpdateQueueProvider above it");
  return store;
}

export type SpecialistUpdateQueue = {
  /** This agent computer's updates asked for this session, by template slug. */
  entries: Readonly<Record<string, SpecialistUpdateEntry>>;
  /** Ask for these updates. A specialist already waiting, running or done is skipped. */
  enqueue: (templates: SpecialistTemplate[]) => void;
};

/** The current agent computer's updates asked for this session, by template slug. */
export function useSpecialistUpdateEntries(): Readonly<Record<string, SpecialistUpdateEntry>> {
  const store = useSpecialistUpdateStore();
  const workspaceSlug = useWorkspaceSlug();
  return React.useSyncExternalStore(
    store.subscribe,
    () => store.entries(workspaceSlug),
    () => store.entries(workspaceSlug),
  );
}

/**
 * The current agent computer's view of the update line. The update list's
 * rows, its "Update all", the gallery cards and the details sheet all ask
 * through here, and the rail's Talent dot reads it, so every surface shows the
 * same progress.
 */
export function useSpecialistUpdateQueue(): SpecialistUpdateQueue {
  const store = useSpecialistUpdateStore();
  const workspaceSlug = useWorkspaceSlug();
  const apiFetch = useWorkspaceApi();
  const { fleetAgents, agents } = useRuntimeAgents();
  const entries = useSpecialistUpdateEntries();
  const enqueue = React.useCallback(
    (templates: SpecialistTemplate[]) => {
      store.enqueue(
        templates.map((template) => ({
          workspaceSlug,
          template,
          startedFrom: findMyInstance(agents, template.slug)?.template_version ?? null,
          // Bound now, to this agent computer: switching to another one
          // while it waits doesn't send it there.
          run: () => updateSpecialistToLatest(apiFetch, template, fleetAgents),
        })),
      );
    },
    [agents, apiFetch, fleetAgents, store, workspaceSlug],
  );
  return { entries, enqueue };
}

/**
 * Call from the Talent pool page: each visit starts by dropping the finished
 * rows the previous visit already showed, and keeps the ones that finished
 * while the person was elsewhere, so coming back shows how the run ended.
 */
export function useSpecialistUpdateVisit(): void {
  const store = useSpecialistUpdateStore();
  const workspaceSlug = useWorkspaceSlug();
  // When the previous visit to this agent computer's pool ended, read once
  // per visit (a repeated mount effect must not move it).
  const visit = React.useRef<{ workspaceSlug: string; start: number } | null>(null);
  if (visit.current?.workspaceSlug !== workspaceSlug) {
    visit.current = { workspaceSlug, start: store.lastLeftAt(workspaceSlug) };
  }
  const visitStart = visit.current.start;
  React.useEffect(() => {
    store.settle(workspaceSlug, visitStart);
    return () => store.leave(workspaceSlug);
  }, [store, visitStart, workspaceSlug]);
}
