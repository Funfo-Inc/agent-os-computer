/**
 * What a person reads when the agent computer provider's management API has
 * refused a call because its request budget is spent.
 *
 * That budget is shared by every agent computer on the platform and refills
 * hourly, so the refusal says nothing about this machine: it keeps serving,
 * and whatever was asked (an update, a restart) simply did not happen yet. The
 * provider's own text ("API rate limit exceeded for this team.") read as an
 * outage — on 2026-10-26 a healthy agent computer was reported down from it,
 * and the failed update was stamped as a red "Last update error" that stayed
 * after the budget came back.
 *
 * The strings are dictionary keys, so the Status page renders them in the
 * reader's language. Dependency-free so client components can import it.
 */

/** An update / restart was refused before anything changed. */
export const PROVIDER_BUSY_CHANGE_ERROR =
  "The agent computer service is busy. Nothing was changed — try again later.";

/** A live status / size read was refused. */
export const PROVIDER_BUSY_READ_ERROR =
  "The agent computer service is busy, so live status is unavailable right now. Try again later.";

/**
 * A restart stopped the machine, then a call to start it again was refused.
 * Unlike the two above, something DID change — say so.
 */
export const RESTART_START_FAILED_ERROR =
  "The agent computer was stopped but may not have started again. Retry the restart in a few minutes.";
