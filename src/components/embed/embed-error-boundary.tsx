"use client";

import * as React from "react";

/**
 * Minimal error boundary for the agent embed. An uncaught render error in a
 * cross-origin iframe otherwise unmounts to a blank white frame (the Next dev
 * overlay doesn't always surface inside the frame), which is impossible to
 * diagnose from the host page. This renders the message instead so failures are
 * visible. Embed-local on purpose — the app has its own boundaries.
 */
export class EmbedErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    // Surface in the iframe's console too (host devtools → frame context).
    console.error("[embed] render error", error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="grid min-h-svh place-items-center p-4">
          <div className="max-w-md text-center">
            <p className="text-sm font-medium text-destructive">
              Something went wrong loading this view.
            </p>
            <pre className="mt-2 overflow-auto whitespace-pre-wrap text-left text-xs text-muted-foreground">
              {this.state.error.message}
            </pre>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
