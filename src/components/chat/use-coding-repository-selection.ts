"use client";

import * as React from "react";

import { isCodingTarget } from "@/lib/chat/coding-repository";

const changeEvent = "agent-os:coding-repository-changed";
// A private window can refuse storage. Keep explicit choices across chats in that tab.
const sessionChoices = new Map<string, string | null>();

function readChoice(key: string | null): string | null {
  if (!key) return null;
  if (sessionChoices.has(key)) return sessionChoices.get(key) ?? null;
  try {
    const value = window.localStorage.getItem(key);
    return isCodingTarget(value) ? value : null;
  } catch {
    return null;
  }
}

function rememberChoice(key: string, name: string | null) {
  try {
    if (name === null) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, name);
    sessionChoices.delete(key);
  } catch {
    sessionChoices.set(key, name);
  }
  window.dispatchEvent(new window.Event(changeEvent));
}

function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(changeEvent, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(changeEvent, onChange);
  };
}

const noChoice = () => null;

export function useCodingRepositorySelection({ workspaceSlug, viewerId, agentSlug, draftStorageKey, threadRepository }: {
  workspaceSlug: string;
  viewerId?: string | null;
  agentSlug?: string | null;
  draftStorageKey: string | null;
  threadRepository?: string | null;
}) {
  const key = workspaceSlug && viewerId && agentSlug
    ? `agent-os:coding-repository:${JSON.stringify([workspaceSlug, viewerId, agentSlug])}`
    : null;
  const remembered = React.useSyncExternalStore(subscribe, () => threadRepository === undefined ? readChoice(key) : null, noChoice);
  const scope = agentSlug ? JSON.stringify([key, agentSlug, draftStorageKey]) : null;
  const [draft, setDraft] = React.useState<{ scope: string; name: string | null } | null>(null);
  const restoreRepository = React.useCallback((name: string | null) => {
    if (scope) setDraft({ scope, name });
  }, [scope]);

  const selectRepository = (name: string | null) => {
    if (key) rememberChoice(key, name);
    if (!key || threadRepository !== undefined) restoreRepository(name);
  };

  let repository = threadRepository === undefined ? remembered : threadRepository;
  if (scope && draft?.scope === scope) repository = draft.name;
  return { repository: scope ? repository : null, selectRepository, restoreRepository };
}
