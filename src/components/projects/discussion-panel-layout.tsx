"use client";

import * as React from "react";

type DiscussionPanelHost = {
  portalHost: HTMLDivElement | null;
  availableWidth: number;
  reserveWidth: (width: number) => void;
};

const DiscussionPanelContext = React.createContext<DiscussionPanelHost | null>(null);

/** The panel lives beside the artifact's scroller, not inside it. The portal
 * target stays mounted in both layouts so detaching never resets a draft or
 * the open message thread. */
export function DiscussionPanelLayout({ children }: { children: React.ReactNode }) {
  const container = React.useRef<HTMLDivElement>(null);
  const [portalHost, setPortalHost] = React.useState<HTMLDivElement | null>(null);
  const [availableWidth, setAvailableWidth] = React.useState(0);
  const [reservedWidth, reserveWidth] = React.useState(0);

  React.useLayoutEffect(() => {
    const element = container.current;
    if (!element) return;
    const measure = () => setAvailableWidth(
      window.innerWidth >= 768 ? element.getBoundingClientRect().width : 0,
    );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  const value = React.useMemo(
    () => ({ portalHost, availableWidth, reserveWidth }),
    [portalHost, availableWidth],
  );

  return (
    <DiscussionPanelContext.Provider value={value}>
      <div ref={container} className="relative flex min-h-0 min-w-0 flex-1">
        {children}
        <div
          ref={setPortalHost}
          data-discussion-host=""
          className="min-h-0 shrink-0"
          style={{ width: reservedWidth }}
        />
      </div>
    </DiscussionPanelContext.Provider>
  );
}

export function useDiscussionPanelHost() {
  return React.useContext(DiscussionPanelContext);
}
