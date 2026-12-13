"use client";

import { QueryClientProvider } from "@tanstack/react-query";
import { ReactQueryDevtools } from "@tanstack/react-query-devtools";
import { useSyncExternalStore, type ReactNode } from "react";

import { getQueryClient } from "@/lib/query/client";

const subscribeNoop = () => () => {};

/**
 * True when the page is rendered inside an editor's built-in browser (VS Code
 * Simple Browser, Cursor, Windsurf, …). Those panels are narrow and the
 * floating devtools button lands on top of the sidebar footer, so we hide it
 * there and keep it for regular browsers. The editor shells are Electron apps
 * and stamp `Electron/<version>` into the user agent.
 *
 * Server snapshot is `true` so the button never renders during SSR/hydration
 * and only appears after the client check runs — no hydration mismatch.
 */
function useIsEditorEmbeddedBrowser(): boolean {
  return useSyncExternalStore(
    subscribeNoop,
    () => /Electron\//.test(navigator.userAgent),
    () => true,
  );
}

export function AppQueryProvider({ children }: { children: ReactNode }) {
  const queryClient = getQueryClient();
  const hideDevtools = useIsEditorEmbeddedBrowser();

  return (
    <QueryClientProvider client={queryClient}>
      {children}
      {process.env.NODE_ENV !== "production" && !hideDevtools ? (
        <div className="fixed bottom-3 left-16 z-40">
          <ReactQueryDevtools initialIsOpen={false} buttonPosition="relative" />
        </div>
      ) : null}
    </QueryClientProvider>
  );
}
