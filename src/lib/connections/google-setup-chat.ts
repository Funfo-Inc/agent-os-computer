/**
 * What a Google card hands to the agent's chat. In every Google lane the agent
 * walks the person through making the agent computer's own Google Cloud
 * project, one step per message (the runtime's `google-ads-setup` skill for
 * Google Ads, `google-app-setup` for Google Analytics & Search Console and for
 * Google Workspace), and the card is the last step of that
 * (`MemberOAuthConnectionCard`; docs/integrations/google-own-app.md, "Guided
 * setup in chat").
 *
 * The person presses send themselves: these only fill the composer, or, for a
 * refused save in a chat, send the card's own error text, which holds no
 * secret. Nothing here does a step in Google Cloud for anyone.
 *
 * Pure and client-safe.
 */
import type { GoogleOwnAppPurpose } from "@/lib/connections/google-own-app";

type Translate = (key: string, values?: Record<string, string | number | null | undefined>) => string;

/** What "Set it up in chat" types into the agent's chat. No purpose is Google Workspace. */
export function googleSetupAsk(purpose: GoogleOwnAppPurpose | undefined, t: Translate): string {
  if (purpose === "ads") return t("Please walk me through setting up Google Ads, one step at a time.");
  if (purpose === "analytics") {
    return t("Please walk me through connecting Google Analytics and Search Console, one step at a time.");
  }
  return t("Please walk me through setting up a Google Cloud project for Google Workspace, one step at a time.");
}

/** What "Ask the agent about this" sends for a save or sign-in the card refused. */
export function googleCardErrorAsk(purpose: GoogleOwnAppPurpose | undefined, error: string, t: Translate): string {
  if (purpose === "ads") return t("The Google Ads card says: {error} What should I do?", { error });
  if (purpose === "analytics") return t("The Google Analytics card says: {error} What should I do?", { error });
  return t("The Google Workspace card says: {error} What should I do?", { error });
}

/**
 * Whether the card on the agent's page offers "Set it up in chat".
 *
 * `needsAppFirst`: the lane signs in only through the agent computer's own
 * project and none is saved (Google Ads, Google Analytics, and Google
 * Workspace in the Mac app). Google Workspace in the cloud signs in through
 * Agent OS's project with one click, so there the offer waits until the person
 * has opened the guide for a project of their own (`chosenGuideOpen`): nobody
 * is steered into a ten-minute setup they don't need.
 */
export function offersGoogleSetupInChat(input: {
  surface: "page" | "chat";
  /** The card belongs to an agent, whose chat the offer opens. */
  hasAgent: boolean;
  /** A Google lane, and the viewer may add the project. */
  needsAppFirst: boolean;
  chosenGuideOpen: boolean;
}): boolean {
  return input.surface === "page" && input.hasAgent && (input.needsAppFirst || input.chosenGuideOpen);
}
