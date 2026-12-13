import { FRONT_DOOR_AGENT_COMPUTER_PATH, behindFrontDoor } from "@/lib/local-edition";

/**
 * The agent computer's address as a BROWSER reaches it, for the sockets a
 * browser opens itself (voice, the live browser view, the terminal).
 *
 * Almost everywhere that is the address the web app uses too. Not in the Mac
 * app: there the web app runs inside the VM and reaches the agent computer at
 * the VM's own `127.0.0.1:8080`, which the browser cannot reach. Until
 * 2026-11-30 the sockets were handed the web app's address there, which nothing
 * on the Mac answers, so voice and the live browser view could not connect in
 * the Mac app.
 *
 * Behind the Mac app's front door (`behindFrontDoor()`) the answer is a path,
 * `/_agent-computer/<socket>`, on the page's own address: the front door
 * carries those three sockets to the agent computer, so they connect from any
 * address the page is opened on. The browser makes it a full address with
 * `browserSocketUrl` (src/lib/runtime/browser-socket-url.ts). Before the front
 * door, the VM tool carried the agent computer to the Mac at `127.0.0.1:8190`
 * and said so with `LOCAL_RUNTIME_BROWSER_URL`, which a web image built before
 * it still reads.
 */
export function runtimeSocketUrl(runtimeUrl: string, path: string): string {
  if (behindFrontDoor()) return `${FRONT_DOOR_AGENT_COMPUTER_PATH}${path}`;
  const forBrowser = process.env.LOCAL_RUNTIME_BROWSER_URL?.trim();
  const base = (forBrowser || runtimeUrl).replace(/\/+$/, "");
  return `${base.replace(/^http/, "ws")}${path}`;
}
