/**
 * The agent computer's folder (its volume), as the control plane names it.
 *
 * Agent OS Cloud mounts the volume at `/home/mastra`. The Mac app and the
 * Docker local edition mount it at `/home/agentos`, and the image keeps the old
 * path as a link to it (apps/mastra-runtime/src/root-move.ts). Each computer
 * knows its own folder as `MASTRA_ROOT`, so a script the control plane runs
 * there names the folder through that and serves both.
 */

/** Where Agent OS Cloud mounts every agent computer's volume. */
export const CLOUD_COMPUTER_ROOT = "/home/mastra";

/** The computer's folder as its own shell resolves it, double-quoted. */
export const COMPUTER_ROOT_SHELL = `"\${MASTRA_ROOT:-${CLOUD_COMPUTER_ROOT}}"`;

/** `<computer folder>/agents/<slug>` for a shell assignment on the computer. */
export function agentRootShell(slug: string): string {
  return `${COMPUTER_ROOT_SHELL}/agents/${JSON.stringify(slug)}`;
}
