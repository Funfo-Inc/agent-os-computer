import "server-only";

import { isLocalEdition } from "@/lib/local-edition";
import { isRuntimeAsleepResponse, tenantRuntimeFetch } from "@/lib/runtime/client";

import type {
  ComputerSignInAction,
  ComputerSignInKind,
  ComputerSignInView,
} from "./computer-sign-in-view";

/**
 * Sign-ins that are made ON the agent computer, by the coding tool itself.
 *
 * In the Mac app, Claude Code and GitHub are signed in with each tool's own
 * sign-in command, run on the Mac's agent computer
 * (`apps/mastra-runtime/src/cli-signin.ts`). The person approves on the
 * vendor's page; the tool keeps the sign-in in its own files there and renews
 * it itself. Nothing is stored in our database, and no token passes through
 * this app: these functions only relay "start", "what did the tool print" and
 * the one line Claude Code asks for.
 *
 * There are two versions and nothing in between: the Mac app and the cloud.
 * An agent computer in the cloud keeps the connections it has today (a pasted
 * Claude Code token, our GitHub and ChatGPT sign-ins), which are stored
 * encrypted in the database and belong to the agent or the agent computer.
 */

export {
  COMPUTER_SIGN_IN_ACTIONS,
  type ComputerSignInAction,
  type ComputerSignInKind,
  type ComputerSignInView,
} from "./computer-sign-in-view";

export type ComputerSignInResult =
  | { ok: true; view: ComputerSignInView }
  /** A passive read found the agent computer asleep and did not wake it. */
  | { ok: true; asleep: true }
  | { ok: false; status: number; error: string };

/** True when coding tools sign in on the agent computer itself: the Mac app, and only there. */
export function signsInOnComputer(): boolean {
  return isLocalEdition();
}

/**
 * The agent computer answered 404: it is older than 0.289.0, which brought the
 * sign-in relay. Shown only in the Mac app (`signsInOnComputer`), where the
 * agent computer comes with the app and Settings → Overview has no update
 * control, so it says to update the app. The card translates it
 * (`cli-sign-in-panel.tsx`); keep the dictionary's entries in step.
 */
export const COMPUTER_SIGN_IN_TOO_OLD =
  "This agent computer is an older version that cannot sign in this way. Update Agent OS, then try again.";

export async function computerSignIn(
  tenantId: string,
  input: {
    kind: ComputerSignInKind;
    agentSlug?: string | null;
    action: ComputerSignInAction;
    /** `input`: the one-time code. Passed through, never logged or kept. */
    text?: string;
  },
): Promise<ComputerSignInResult> {
  try {
    const { response } = await tenantRuntimeFetch(tenantId, "/admin/cli-signin", {
      method: "POST",
      body: JSON.stringify({
        kind: input.kind,
        ...(input.agentSlug ? { agentSlug: input.agentSlug } : {}),
        action: input.action,
        ...(input.action === "input" ? { text: input.text ?? "" } : {}),
      }),
      // Looking at a card must not wake a sleeping agent computer; pressing a
      // button on it does.
      passive: input.action === "status",
    });
    if (isRuntimeAsleepResponse(response)) return { ok: true, asleep: true };
    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      const said = typeof payload.error === "string" ? payload.error : null;
      // An agent computer from before this endpoint answers 404 with no reason.
      if (response.status === 404 && !said) return { ok: false, status: 409, error: COMPUTER_SIGN_IN_TOO_OLD };
      const status = response.status >= 400 && response.status < 500 ? response.status : 502;
      return { ok: false, status, error: said ?? "The agent computer could not run the sign-in." };
    }
    return { ok: true, view: payload as unknown as ComputerSignInView };
  } catch (err) {
    console.warn(
      `[computer-sign-in] tenant=${tenantId} kind=${input.kind} action=${input.action} failed:`,
      err instanceof Error ? err.message : err,
    );
    return { ok: false, status: 502, error: "The agent computer did not answer. Try again in a moment." };
  }
}

/**
 * The status a connection card and the connections checklist read, built from
 * what the agent computer reports. `status` and `tokenHint` are the fields the
 * checklist already understands: connected or not, and who.
 */
export function signInLanePayload(result: ComputerSignInResult): Record<string, unknown> {
  const base = { mode: "signin", tokenHint: null, accountEmail: null, error: null, connectedAt: null };
  // `status: null` is "not known": the agent computer is asleep, could not be
  // asked, or the tool did not say. Never "disconnected", which would tell a
  // signed-in person to sign in again.
  if (!result.ok) return { ...base, status: null, signIn: null, signInError: result.error };
  if ("asleep" in result) return { ...base, status: null, signIn: null, asleep: true };
  const { view } = result;
  return {
    ...base,
    status: view.signedIn === true ? "active" : view.signedIn === false ? "disconnected" : null,
    // Who is signed in, under both names the checklist reads.
    tokenHint: view.signedIn === true ? (view.account?.name ?? null) : null,
    accountEmail: view.signedIn === true ? (view.account?.name ?? null) : null,
    signIn: view,
  };
}

/** The tool still holds its sign-in after a sign-out: say so instead of reporting it gone. */
export const SIGN_OUT_DID_NOT_HAPPEN =
  "The sign-out did not go through on the agent computer, so the sign-in is still there. Try again in a moment.";
