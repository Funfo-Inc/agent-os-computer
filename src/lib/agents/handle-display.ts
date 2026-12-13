import { isLocalEdition } from "@/lib/local-edition";

/**
 * The hash a seeded agent's slug ends with: `agent-manager-0d15bdf4`,
 * `browser-0d15bdf4`. It keeps one member's Agent Manager apart from another's
 * (`shortUserHash` in src/lib/mastra/agent-slugs.ts).
 */
const MEMBER_HASH_SUFFIX = /-[0-9a-f]{8}$/i;

/**
 * An agent's handle or slug as a person reads it.
 *
 * In the cloud this is the value unchanged: two members' managers differ only
 * by the hash, so it has to show. A local edition has one person, so the hash
 * tells nobody apart and `@agent-manager-0d15bdf4` reads `@agent-manager`.
 *
 * For display only. The stored slug is still what addresses, mentions, avatars
 * and searches use.
 */
export function displayAgentHandle(handle: string, local: boolean = isLocalEdition()): string {
  return local ? handle.replace(MEMBER_HASH_SUFFIX, "") : handle;
}
