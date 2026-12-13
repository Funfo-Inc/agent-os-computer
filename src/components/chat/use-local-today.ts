"use client";

import * as React from "react";

/** Keep local-calendar labels current in a panel left open overnight. */
export function useLocalToday() {
  const [today, setToday] = React.useState(() => new Date());
  React.useEffect(() => {
    const midnight = new Date(today);
    midnight.setHours(24, 0, 0, 0);
    const timer = window.setTimeout(() => setToday(new Date()), midnight.getTime() - Date.now());
    return () => window.clearTimeout(timer);
  }, [today]);
  return today;
}
