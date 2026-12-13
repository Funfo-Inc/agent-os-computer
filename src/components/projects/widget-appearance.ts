"use client";

import * as React from "react";
import { parseEmbedScheme, type EmbedScheme } from "@/lib/projects/embed-theme";
import { useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useAppScheme } from "./embed-theme-toggle";

type WidgetAppearance = { widgets?: Record<string, EmbedScheme> };
const eventName = "agent-os:widget-appearance";
const memory = new Map<string, string>();

function read(key: string) {
  try { return memory.get(key) ?? window.localStorage.getItem(key); }
  catch { return memory.get(key) ?? null; }
}

function parse(raw: string | null): WidgetAppearance {
  try { return JSON.parse(raw ?? "{}") ?? {}; }
  catch { return {}; }
}

function subscribe(change: () => void) {
  window.addEventListener(eventName, change);
  window.addEventListener("storage", change);
  return () => {
    window.removeEventListener(eventName, change);
    window.removeEventListener("storage", change);
  };
}

/** Personal viewing choices for this Project. Page embeds keep the theme
 * stored on their embed line. */
export function useWidgetAppearance(projectId: string) {
  const workspace = useWorkspaceSlug();
  const key = eventName + ":" + workspace + ":" + projectId;
  const app = useAppScheme();
  const raw = React.useSyncExternalStore(subscribe, () => read(key), () => null);
  const settings = React.useMemo(() => parse(raw), [raw]);
  const preference = (path: string) => parseEmbedScheme(settings.widgets?.[path]);
  const schemeFor = (path: string) => preference(path) ?? app;
  function setScheme(path: string, scheme: EmbedScheme) {
    const current = parse(read(key));
    const next: WidgetAppearance = { widgets: { ...current.widgets, [path]: scheme } };
    const value = JSON.stringify(next);
    try { window.localStorage.setItem(key, value); memory.delete(key); }
    catch { memory.set(key, value); }
    window.dispatchEvent(new Event(eventName));
  }
  return { preference, schemeFor, setScheme };
}
