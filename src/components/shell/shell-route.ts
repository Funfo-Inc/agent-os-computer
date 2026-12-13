export type ShellRoute = {
  pathname: string;
  search: string;
};

export function getBrowserShellRoute(): ShellRoute {
  if (typeof window === "undefined") return { pathname: "/", search: "" };
  return {
    pathname: window.location.pathname,
    search: window.location.search,
  };
}

export function searchParamsFromString(search: string): URLSearchParams {
  return new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
}
