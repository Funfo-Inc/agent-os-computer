/**
 * Where the browser reaches the data API (sign-in, data, files), and under
 * which cookie it keeps the session.
 *
 * Almost everywhere that is the address the app was built with. Behind the Mac
 * app's front door (`behindFrontDoor()` in src/lib/local-edition.ts) it is the
 * page's own address instead: the front door carries `/auth/v1/` and the rest
 * to the data API, so the page works from any address it is opened on, not
 * only from the Mac it runs on.
 *
 * The session cookie keeps the name it has always had. supabase-js names it
 * after the data API's host (`sb-<first label>-auth-token`), and the server
 * reads it under the name the built address gives (`sb-127-auth-token`), so a
 * browser that used the page's own host for the name would write a cookie the
 * server never reads: signed in on the page, signed out to every request.
 */
export function browserDataApi(
  builtUrl: string,
  pageOrigin: string | null,
): { url: string; cookieName: string | null } {
  if (!pageOrigin) return { url: builtUrl, cookieName: null };
  return { url: pageOrigin, cookieName: sessionCookieName(builtUrl) };
}

/** The session cookie's name for a data API address, as supabase-js makes it. */
export function sessionCookieName(dataApiUrl: string): string {
  return `sb-${new URL(dataApiUrl).hostname.split(".")[0]}-auth-token`;
}
