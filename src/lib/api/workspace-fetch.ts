"use client";

import * as React from "react";
import { useParams } from "next/navigation";

import { useWorkspaceFetchContext } from "./workspace-fetch-context";

export function useWorkspaceSlug(): string {
  // Both hooks run every render (rules of hooks); the context wins when present
  // (the embed shell knows the slug up front), otherwise fall back to the route.
  const ctx = useWorkspaceFetchContext();
  const params = useParams<{ workspaceSlug?: string | string[] }>();
  if (ctx?.workspaceSlug) return ctx.workspaceSlug;
  const raw = params?.workspaceSlug;
  const slug = Array.isArray(raw) ? raw[0] : raw;
  return slug ?? "";
}

export function workspacePath(workspaceSlug: string, path: string): string {
  if (!path.startsWith("/")) return path;
  if (!workspaceSlug) return path;
  if (path === "/") return `/${workspaceSlug}`;
  if (
    path.startsWith("/api/") ||
    path.startsWith("/auth/") ||
    path.startsWith("/login") ||
    path.startsWith("/invitations/") ||
    path.startsWith("/images/")
  ) {
    return path;
  }
  return `/${workspaceSlug}${path}`;
}

export function workspaceApiPath(workspaceSlug: string, path: string): string {
  if (!path.startsWith("/api/")) return path;
  if (!workspaceSlug) return path;
  if (
    path.startsWith("/api/account/") ||
    path.startsWith("/api/admin/tenants?") ||
    path === "/api/admin/tenants" ||
    path === "/api/me/active-workspace" ||
    path.startsWith("/api/invitations/") ||
    path.startsWith("/api/internal/")
  ) {
    return path;
  }
  return `/api/w/${encodeURIComponent(workspaceSlug)}${path.slice("/api".length)}`;
}

export function useWorkspacePath() {
  const workspaceSlug = useWorkspaceSlug();
  return React.useCallback(
    (path: string) => workspacePath(workspaceSlug, path),
    [workspaceSlug],
  );
}

/**
 * Merge injected headers (e.g. the embed's `Authorization: Bearer`) onto a
 * request init. Injected headers win over caller-supplied ones so the embed
 * always authenticates.
 */
function withInjectedHeaders(
  init: RequestInit | undefined,
  extra: Record<string, string>,
): RequestInit {
  const headers = new Headers(init?.headers);
  for (const [key, value] of Object.entries(extra)) headers.set(key, value);
  return { ...init, headers };
}

export function useWorkspaceApi() {
  const ctx = useWorkspaceFetchContext();
  const workspaceSlug = useWorkspaceSlug();
  return React.useCallback(
    (input: RequestInfo | URL, init?: RequestInit) => {
      const extra = ctx?.getAuthHeaders?.();
      const nextInit = extra ? withInjectedHeaders(init, extra) : init;
      if (typeof input === "string") {
        return fetch(workspaceApiPath(workspaceSlug, input), nextInit);
      }
      if (input instanceof URL && input.origin === window.location.origin) {
        const next = new URL(input);
        next.pathname = workspaceApiPath(workspaceSlug, next.pathname);
        return fetch(next, nextInit);
      }
      return fetch(input, nextInit);
    },
    [workspaceSlug, ctx],
  );
}
