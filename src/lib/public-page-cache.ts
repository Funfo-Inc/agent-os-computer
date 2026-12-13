/**
 * The `Cache-Control` of a published page (`/p/<publicId>`, docs/public-pages.md).
 *
 * The page is the same bytes for every viewer, so anything shared may hold it
 * for a minute. A response that also carries a cookie is the exception: a
 * signed-in member who opens a public link can have their session renewed on
 * that very response, and a cache that kept it would hand their session to the
 * next visitors. Such a response is for that one browser and is never stored.
 */
export const PUBLIC_PAGE_SHARED_CACHE = "public, s-maxage=60, stale-while-revalidate=300";
export const PUBLIC_PAGE_NO_CACHE = "private, no-store";

export function publicPageCacheControl(carriesCookie: boolean): string {
  return carriesCookie ? PUBLIC_PAGE_NO_CACHE : PUBLIC_PAGE_SHARED_CACHE;
}

/** Whether a response sets any cookie, by header or by the cookie jar. */
export function responseCarriesCookie(response: {
  headers: { has(name: string): boolean };
  cookies?: { getAll(): unknown[] };
}): boolean {
  return response.headers.has("set-cookie") || (response.cookies?.getAll().length ?? 0) > 0;
}
