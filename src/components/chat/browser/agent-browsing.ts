/**
 * What the chat's transcript and the Browser tab of the Files card beside it
 * say to each other. They are far apart in the page and neither draws the
 * other, so it goes through the window and through this module.
 *
 * "The agent is using its browser": said once per reply by the chat's
 * transcript, heard by the Files card beside it, which shows its Browser tab
 * (chat-left-panel.tsx). So a person who asked for something on the web sees
 * it happen without looking for where.
 *
 * Once per reply, not once per tool call: someone who goes back to Files
 * while the agent keeps browsing has chosen, and is not pulled back. The one
 * exception is the agent asking for the person's hands in its browser
 * (`browser_request_takeover`): that is said once per ask, since the agent
 * now needs them there.
 */
export const AGENT_BROWSING_EVENT = "agent-os:agent-browsing";

/** Replies already announced, so a transcript drawn again says nothing twice. */
const announced = new Set<string>();

/** Announce it for what `key` names (`browsingTurnId`, `takeoverRequestId`), unless that was done. Returns whether it was said now. */
export function announceAgentBrowsing(key: string): boolean {
  if (announced.has(key)) return false;
  // A long session: forget the oldest replies, which will not come again.
  if (announced.size >= 200) announced.clear();
  announced.add(key);
  window.dispatchEvent(new CustomEvent(AGENT_BROWSING_EVENT));
  return true;
}

/** Each agent's Browser tabs in the page (a chat's Files card), by whether each is on screen now. */
const tabs = new Map<string, Set<() => boolean>>();
const tabListeners = new Set<() => void>();

/**
 * A Files card with a Browser tab for `agentSlug` is in the page; `onScreen`
 * says whether it can be seen now (a narrow window keeps the card's copy
 * beside the chat in the page, hidden). Returns the goodbye.
 */
export function registerAgentBrowserTab(agentSlug: string, onScreen: () => boolean): () => void {
  const set = tabs.get(agentSlug) ?? new Set();
  set.add(onScreen);
  tabs.set(agentSlug, set);
  for (const listener of tabListeners) listener();
  return () => {
    set.delete(onScreen);
    if (!set.size) tabs.delete(agentSlug);
    for (const listener of tabListeners) listener();
  };
}

/**
 * Whether a Browser tab for `agentSlug` can be seen beside the chat now. The
 * card an agent posts when a step needs the person (browser-takeover-card.tsx)
 * asks: where one can, there is no card at all. The tab shows the agent's
 * browser live and takes the person's clicks, it came to the front when the
 * agent asked (`announceAgentBrowsing`), and the agent's reply says what to
 * do there. Where none can (a phone, a narrow window, a group or project
 * discussion), the card offers the browser in a window of its own.
 */
export function agentBrowserTabOnScreen(agentSlug: string): boolean {
  for (const onScreen of tabs.get(agentSlug) ?? []) if (onScreen()) return true;
  return false;
}

/**
 * For `useSyncExternalStore`: told when a Browser tab comes or goes, and when
 * the window changes size (a narrow window hides the one beside the chat).
 */
export function subscribeAgentBrowserTabs(listener: () => void): () => void {
  tabListeners.add(listener);
  window.addEventListener("resize", listener);
  return () => {
    tabListeners.delete(listener);
    window.removeEventListener("resize", listener);
  };
}
