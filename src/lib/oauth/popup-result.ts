/**
 * How a page hears that a sign-in window finished.
 *
 * The page a callback ends on (`oauthResultPage`) tells the window that opened
 * it with `window.opener.postMessage`. That reaches nobody when the browser
 * opened the sign-in as an unrelated tab: `window.open` returns null in T3
 * Code's built-in browser and in other embedded browsers, and a provider page
 * may cut the opener link on purpose. Coming back from such a tab fires no
 * `focus` either, so the connection stayed "not connected" until a reload.
 *
 * So the result page also broadcasts to every page of its own origin, and a
 * listener takes whichever arrives. In an ordinary browser both arrive, so a
 * handler must be safe to run twice.
 */
export const OAUTH_RESULT_CHANNEL = "agent-os:oauth-result";

export type OAuthPopupResult = {
  ok: boolean;
  /**
   * False for an opener message from another host: callbacks are pinned to
   * one host (`callback-url.ts`), and the app may be open on an older address.
   */
  sameOrigin: boolean;
};

/** Listen for the result of the sign-in windows that report `messageTypes`. Returns the unsubscribe. */
export function onOAuthPopupResult(
  messageTypes: string | readonly string[],
  handler: (result: OAuthPopupResult) => void,
): () => void {
  const types = typeof messageTypes === "string" ? [messageTypes] : messageTypes;
  const deliver = (data: unknown, sameOrigin: boolean) => {
    const result = data as { type?: unknown; ok?: unknown } | null;
    if (typeof result?.type === "string" && types.includes(result.type)) {
      handler({ ok: result.ok === true, sameOrigin });
    }
  };
  const onMessage = (event: MessageEvent) => deliver(event.data, event.origin === window.location.origin);
  window.addEventListener("message", onMessage);
  const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(OAUTH_RESULT_CHANNEL) : null;
  if (channel) channel.onmessage = (event) => deliver(event.data, true);
  return () => {
    window.removeEventListener("message", onMessage);
    channel?.close();
  };
}
