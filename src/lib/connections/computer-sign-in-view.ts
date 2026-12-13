/**
 * What a sign-in made on the agent computer looks like to the page
 * (`computer-sign-in.ts` is the server half). No server imports here: the
 * connect cards read these types.
 */

export type ComputerSignInKind = "claude-code" | "github";
export type ComputerSignInAction = "status" | "start" | "input" | "cancel" | "signout";

export const COMPUTER_SIGN_IN_ACTIONS: readonly ComputerSignInAction[] = [
  "status",
  "start",
  "input",
  "cancel",
  "signout",
];

/** What the agent computer reports for one tool (the runtime's `CliSignInView`). */
export type ComputerSignInView = {
  kind: ComputerSignInKind;
  /** False when the tool is not on the agent computer yet (Settings → CLI). */
  installed: boolean;
  /** Null while a sign-in is running, or when the tool did not say. */
  signedIn: boolean | null;
  account: { name: string | null; plan: string | null } | null;
  session: {
    state: "running" | "succeeded" | "failed" | "cancelled";
    /** What the tool printed, unchanged apart from terminal colours. */
    output: string;
    takesCode: boolean;
  } | null;
};

/** The status payload of a lane whose sign-in is made on the agent computer. */
export type SignInLaneStatus = {
  mode?: "signin" | "token";
  /** "active" / "disconnected", or null when it is not known (asleep, no answer, the tool did not say). */
  status?: string | null;
  signIn?: ComputerSignInView | null;
  /** The agent computer is asleep; pressing a button wakes it. */
  asleep?: boolean;
  /** Why the agent computer could not be asked. */
  signInError?: string | null;
  canManage?: boolean;
  shared?: boolean;
  ownerOnly?: boolean;
};

/**
 * The vendor's sign-in page in what the tool printed: the first https link.
 * Shown as a button next to the tool's own words, never instead of them.
 */
export function signInLink(output: string): string | null {
  const link = output.match(/https:\/\/[^\s"'<>]+/)?.[0] ?? null;
  if (!link) return null;
  try {
    const url = new URL(link);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}
