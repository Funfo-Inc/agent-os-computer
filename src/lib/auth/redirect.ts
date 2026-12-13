/** Keep auth return paths on this origin; default sign-in enters the app. */
export function postLoginPath(next: unknown): string {
  if (
    typeof next !== "string" ||
    !next.startsWith("/") ||
    next.startsWith("//") ||
    /[\\\u0000-\u0020\u007f]/.test(next)
  ) {
    return "/app";
  }
  return next;
}
