/**
 * The full address of a socket the web app handed the browser
 * (`runtimeSocketUrl` in src/lib/runtime/browser-address.ts).
 *
 * That is usually a full `ws://` or `wss://` address already, and comes back
 * as it is. Behind the Mac app's front door it is a path on the page's own
 * address (`/_agent-computer/terminal`), which becomes `ws://` or `wss://` on
 * the host the page was opened on, matching the page's `http` or `https`.
 * Browsers now accept a path in `new WebSocket()` themselves, but not every
 * WebKit the Mac app may run on does, so the address is made in full here.
 *
 * `page` is the page's `location` (`globalThis.location`, which is undefined
 * outside a browser, as in tests); without one a path is returned as it is.
 */
export function browserSocketUrl(wsUrl: string, page: { protocol: string; host: string } | undefined): string {
  if (!wsUrl.startsWith("/") || !page) return wsUrl;
  const scheme = page.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${page.host}${wsUrl}`;
}
