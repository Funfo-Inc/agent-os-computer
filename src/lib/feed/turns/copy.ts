import { translate } from "@/lib/i18n/translate";

import { ACCESS_ERROR_PREFIX, UNSUPPORTED_ERROR } from "./delivery";

/**
 * The note a failed turn leaves in the group when it never posted a card, in
 * the language of the person who asked. It says what happened and what to
 * do, so a failure never reads as the agent ignoring someone.
 */
export type TurnFailureKind = "unreachable" | "unsupported" | "lost" | "access";

export function turnFailureKind(error: string): TurnFailureKind {
  if (error === UNSUPPORTED_ERROR) return "unsupported";
  return error.startsWith(ACCESS_ERROR_PREFIX) ? "access" : "unreachable";
}

export function turnFailureBody(kind: TurnFailureKind, locale: string | null, agentName: string): string {
  const values = { agent: agentName };
  switch (kind) {
    case "unsupported":
      return translate(locale, "{agent} can't answer here yet: its agent computer needs an update (Settings → Overview).", values);
    case "access":
      return translate(
        locale,
        "{agent} didn't answer: access to this conversation changed before the reply could start.",
        values,
      );
    case "lost":
      return translate(locale, "{agent} stopped responding before finishing. Try mentioning {agent} again.", values);
    case "unreachable":
      return translate(
        locale,
        "{agent} couldn't be reached, so this message wasn't answered. Try mentioning {agent} again in a moment.",
        values,
      );
  }
}
