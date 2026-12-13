// Which addresses an agent's browser tools may open.
//
// The browser is a server-side process: it does not run in the sandbox the
// agent's shell commands run in. A browser asked to open
// `file:///home/mastra/data/…`, or another agent's folder, reads it with the
// server's view of the disk and hands the page back in the next snapshot,
// which makes "go to this address" a way around the sandbox. Pages cannot do
// this to themselves (the browser refuses a web page's own navigation to a
// local file), so the one door is a tool call that names the address.
//
// So the tools that take an address open web addresses only. The person
// holding the controls during a takeover is not limited by this file; the
// takeover has its own check for the address the runtime types for them
// (`takeoverStartUrl`).

const WEB_PROTOCOLS = new Set(["http:", "https:"]);

export const WEB_ADDRESSES_ONLY_NOTE =
  "Only web addresses (http:// or https://) can be opened in the browser. " +
  "To read a file on this agent computer, use the file tools; to show a local HTML file, publish it and open its link.";

/**
 * True when a tool may open `value`. An address that names a scheme must name
 * a web one. Text with no scheme at all is left to the tool, which either
 * completes it to a web address or fails to navigate; it cannot name a file.
 */
export function isWebAddress(value: unknown): boolean {
  if (typeof value !== "string") return true;
  const raw = value.trim();
  if (!raw || raw === "about:blank") return true;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return true;
  }
  return WEB_PROTOCOLS.has(parsed.protocol);
}
