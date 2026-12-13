"use client";

/**
 * A guide through the Google Cloud console to the agent computer's own Google
 * app, and the two fields its keys go in (docs/integrations/google-own-app.md).
 *
 * The Mac app carries no Google app of ours, so the person makes one, once
 * per Mac: a Cloud project, the APIs turned on, a sign-in screen and a
 * "Desktop app" client. In the cloud it is a choice an owner or admin makes
 * for the whole agent computer (`callbackUrl` set): the same steps, but a
 * "Web application" client that lists our return address. Every Google
 * connection on the agent computer then signs in through it.
 * `MemberOAuthConnectionCard` shows this in place of its connect button;
 * saving the keys and opening Google's sign-in is one press. Settings →
 * Keychain shows it too, to save or replace the app with no agent to sign in
 * (`signIn={false}`).
 *
 * On a Google Ads card (`purpose="ads"`) the app is not a choice: Google Ads
 * signs in only through it, in the cloud too. The guide then turns on the
 * Google Ads API instead of the Workspace APIs, and ends with asking Google
 * for Explorer access, without which a new project reaches test accounts only.
 * In chat that card is one step of the agent's walkthrough (the runtime's
 * `google-ads-setup` skill), so it leads with the client step alone and folds
 * the whole list under "Setup steps" (`compact`).
 *
 * A Google Analytics & Search Console card (`purpose="analytics"`) is the same
 * shape: that lane also signs in only through the app, its guide turns on the
 * Analytics Admin, Analytics Data and Search Console APIs, and its agent walks
 * the person through it in chat (the runtime's `google-app-setup` skill).
 *
 * A Google Workspace card (no `purpose`) is walked through in chat by that
 * same skill since 2026-12-06, so in chat it leads with the client step too.
 *
 * Under the two keys is an optional name for the saved project, which is what
 * every Google card and Keychain then call it (2026-12-06: a project saved
 * from a card had none, and its seventy-character client id stood in). When
 * the keys arrive as Google's JSON file, the file's `project_id` is filled in
 * as a suggestion the person can change or clear. Left empty, the project is
 * called by its project number (`googleAppLabel`).
 */
import { ChevronRight, ExternalLink, Loader2, LogIn } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { parseGoogleAdsClient, pastedGoogleProjectId } from "@/lib/connections/google-ads-client-parse";
import { GOOGLE_OWN_APP_LINKS, type GoogleOwnAppPurpose } from "@/lib/connections/google-own-app";
import { useT } from "@/lib/i18n";

function ConsoleLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="inline-flex items-center gap-0.5 whitespace-nowrap text-foreground/80 underline underline-offset-2"
    >
      {children}
      <ExternalLink className="size-3" aria-hidden="true" />
    </a>
  );
}

/** The full list of steps, folded under a label the person can open. */
function FoldedSteps({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <details className="group max-w-prose text-[11px] leading-4 text-muted-foreground">
      <summary className="flex cursor-pointer list-none items-center gap-1 font-medium text-foreground/70 hover:text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-3 shrink-0 transition-transform group-open:rotate-90" />
        {label}
      </summary>
      <div className="mt-1.5">{children}</div>
    </details>
  );
}

export function GoogleOwnAppSetup({
  busy,
  disabled,
  replacing,
  callbackUrl = null,
  signIn = true,
  purpose = "workspace",
  compact = false,
  initialName = "",
  onSubmit,
  onCancel,
}: {
  busy: boolean;
  disabled: boolean;
  /** An app is saved already; these keys would take its place. */
  replacing: boolean;
  /**
   * The cloud: the return address the app's Web application client must list.
   * Null in the Mac app, whose Desktop client needs none.
   */
  callbackUrl?: string | null;
  /** Saving also opens Google's sign-in (an agent's Google card). False in Settings → Keychain, which only saves. */
  signIn?: boolean;
  /** The lane whose card shows it: Google Ads turns on its own API and asks for Explorer access. */
  purpose?: GoogleOwnAppPurpose;
  /**
   * Lead with the client step (the type, the return address, the keys) and
   * fold the full list of steps away: the agent has already walked the person
   * through the earlier ones in chat.
   */
  compact?: boolean;
  /** The name the project has now (Keychain, replacing its keys). */
  initialName?: string;
  /** `name` is what the person calls the project, trimmed; empty when they gave none. */
  onSubmit: (keys: { clientId: string; clientSecret: string; name: string }) => void;
  onCancel?: () => void;
}) {
  const t = useT();
  const cloud = Boolean(callbackUrl);
  const ads = purpose === "ads";
  const analytics = purpose === "analytics";
  const [clientId, setClientId] = React.useState("");
  const [clientSecret, setClientSecret] = React.useState("");
  const [name, setName] = React.useState(initialName);
  // The project id this form last put in the name field itself. While the
  // field still holds it, the hint says where it came from.
  const [suggested, setSuggested] = React.useState<string | null>(null);
  const [problem, setProblem] = React.useState<string | null>(null);
  const nameId = React.useId();
  const nameHintId = React.useId();

  // Google's JSON file names its Cloud project: offer that as the name, into
  // an empty field or over an earlier suggestion, never over what was typed.
  const onKeys = (next: { clientId: string; clientSecret: string }) => {
    setClientId(next.clientId);
    setClientSecret(next.clientSecret);
    const projectId = pastedGoogleProjectId(next);
    if (projectId && (!name.trim() || name === suggested)) {
      setName(projectId);
      setSuggested(projectId);
    }
  };

  const submit = () => {
    // The downloaded JSON file pasted into either field counts as both keys.
    const parsed = parseGoogleAdsClient({ clientId, clientSecret });
    if (!parsed.ok) {
      setProblem(parsed.error);
      return;
    }
    setProblem(null);
    // The secret leaves the page once it is on its way.
    setClientSecret("");
    onSubmit({ clientId: parsed.clientId, clientSecret: parsed.clientSecret, name: name.trim() });
  };

  const inputClass = "h-8 font-mono text-xs";
  // What Google's create-client form needs, shown the way the form shows it:
  // its label, then the value to pick. The owner's first real run reached
  // that form without having noticed the type in the sentence that named it.
  const clientForm = (
    <>
      <span className="my-1 block w-fit rounded-md border border-border bg-muted/50 px-2 py-1 font-medium text-foreground">
        {cloud ? t("Application type: Web application") : t("Application type: Desktop app")}
      </span>
      {cloud ? (
        <>
          {t("Under Authorized redirect URIs, press Add URI and paste this address:")}
          <code className="my-1 block select-all break-all rounded-md bg-muted px-2 py-1 font-mono text-[11px] text-foreground">
            {callbackUrl}
          </code>
        </>
      ) : null}
      {t(
        "Any name works. Press Create, then copy the Client ID and Client secret into the boxes below, or paste the contents of the JSON file into either box. Do this before you close Google's dialog: Google shows the secret only once.",
      )}
    </>
  );
  const folded = compact && !replacing;
  // Every step, in order: the list an owner or admin follows on the agent's
  // page, and what "Setup steps" opens on the card in chat.
  const steps = (
    <ol className="max-w-prose list-decimal space-y-1.5 pl-4 text-[11px] leading-4 text-muted-foreground">
      <li>
        {t("Create a Google Cloud project. Any name works.")}{" "}
        <ConsoleLink href={GOOGLE_OWN_APP_LINKS.createProject}>{t("Create a project")}</ConsoleLink>
      </li>
      <li>
        {ads ? (
          <>
            {t("Turn on the Google Ads API in the project.")}{" "}
            <ConsoleLink href={GOOGLE_OWN_APP_LINKS.enableAdsApi}>{t("Turn on the Google Ads API")}</ConsoleLink>
          </>
        ) : analytics ? (
          <>
            {t("Turn on the Google Analytics Admin, Google Analytics Data and Search Console APIs, all on one page.")}{" "}
            <ConsoleLink href={GOOGLE_OWN_APP_LINKS.enableAnalyticsApis}>{t("Turn on the APIs")}</ConsoleLink>
          </>
        ) : (
          <>
            {t("Turn on the Google APIs your agents use, all on one page.")}{" "}
            <ConsoleLink href={GOOGLE_OWN_APP_LINKS.enableApis}>{t("Turn on the APIs")}</ConsoleLink>
          </>
        )}
      </li>
      <li>
        {t(
          "On the page that opens, press Get started, then enter an app name and your email. Audience decides which Google accounts can sign in:",
        )}{" "}
        <ConsoleLink href={GOOGLE_OWN_APP_LINKS.signInScreen}>{t("Open the sign-in screen")}</ConsoleLink>
        {/* The one choice on this page that is hard to undo by guessing:
            both values side by side, in Google's words, with who each
            lets in. An Internal app refuses a personal Gmail or another
            organization's account on Google's own page, where nothing
            of ours can explain why (2026-11-25). */}
        <span className="my-1 block space-y-1 rounded-md border border-border bg-muted/50 px-2 py-1.5">
          <span className="block">
            <span className="font-medium text-foreground">{t("Internal")}</span>
            {": "}
            {t(
              "only accounts in your own Google Workspace organization can sign in, and Google shows no warning. Google offers it only when the project belongs to an organization.",
            )}
          </span>
          <span className="block">
            <span className="font-medium text-foreground">{t("External")}</span>
            {": "}
            {t(
              "any Google account can sign in, such as a personal Gmail or another organization's account. Choose it to connect accounts from more than one place.",
            )}
          </span>
        </span>
        {t(
          "With External, press Publish app on the Audience page once the setup is finished: an app left in Testing signs you out every 7 days.",
        )}{" "}
        <ConsoleLink href={GOOGLE_OWN_APP_LINKS.audience}>{t("Open Audience")}</ConsoleLink>
      </li>
      <li>
        {t(
          "Create the project's OAuth client. When step 3 is finished, Google's OAuth overview page shows a Create OAuth client button: press it, or open the same page here.",
        )}{" "}
        <ConsoleLink href={GOOGLE_OWN_APP_LINKS.createClient}>{t("Create a client")}</ConsoleLink>
        {clientForm}
      </li>
      {ads ? (
        // Google gives a new project Test access, which reaches test
        // accounts only; Explorer reaches real ones (2,880 operations a
        // day) and is applied for on the API's page, usually approved
        // automatically (developers.google.com/google-ads/api/docs/access-levels).
        <li>
          {t(
            "Ask Google for Explorer access, so the agent reaches your real ad accounts and not only test accounts: on the project's Google Ads API Overview page, expand Upgrade access level and press Apply for access. Google usually approves it automatically. This can wait until after you sign in.",
          )}{" "}
          <ConsoleLink href={GOOGLE_OWN_APP_LINKS.adsApiPage}>{t("Open the Google Ads API Overview")}</ConsoleLink>
        </li>
      ) : null}
    </ol>
  );
  // Where people stop: Google's warning screen for an app it hasn't verified.
  const unverifiedNote = (
    <p className="max-w-prose text-[11px] leading-4 text-muted-foreground">
      {cloud
        ? t(
            "With an External app, Google says it hasn't verified the app when someone signs in. That is expected for an app only your own team uses: choose Advanced, then continue.",
          )
        : t(
            "With an External app, Google says it hasn't verified the app when you sign in. That is expected for an app only you use: choose Advanced, then continue.",
          )}
    </p>
  );
  return (
    <div className="space-y-2.5">
      <p className="max-w-prose text-xs leading-5 text-muted-foreground">
        {replacing
          ? t(
              "Enter the new Client ID and secret. Agents using the current keys will need to reconnect.",
            )
          : folded && analytics
            ? t(
                "Create an OAuth client in your Google Cloud project for Analytics and Search Console, then paste its keys here.",
              )
          : folded && ads
            ? t(
                "Create an OAuth client in your Google Cloud project for Google Ads, then paste its keys here.",
              )
          : folded
            ? t(
                "Create an OAuth client in your Google Cloud project for Google Workspace, then paste its keys here.",
              )
          : analytics && cloud
            ? t(
                "Set up a Google Cloud project for Analytics and Search Console. Reports use the project’s API quota. Setup takes about ten minutes, and other agents on this computer can use the same project.",
              )
          : ads && cloud
            ? t(
                "Set up a Google Cloud project for Google Ads. The project determines Ads access and daily limits. Allow about ten minutes for setup.",
              )
            : cloud
            ? t(
                "Set up a Google Cloud project so sign-ins use its API quota. Setup takes about ten minutes, and other agents on this computer can use the same project.",
              )
            : t(
                "Set up a Google Cloud project for this Mac. Sign-in stays between your Mac and Google. Allow about ten minutes for setup.",
              )}
      </p>
      {replacing && cloud ? (
        <p className="max-w-prose text-[11px] leading-4 text-muted-foreground">
          {t("The new OAuth client must be a Web application that lists this address under Authorized redirect URIs:")}
          <code className="my-1 block select-all break-all rounded-md bg-muted px-2 py-1 font-mono text-[11px] text-foreground">
            {callbackUrl}
          </code>
        </p>
      ) : null}
      {folded ? (
        <p className="max-w-prose text-[11px] leading-4 text-muted-foreground">
          <ConsoleLink href={GOOGLE_OWN_APP_LINKS.createClient}>{t("Create a client")}</ConsoleLink>
          {clientForm}
        </p>
      ) : null}
      {replacing || folded ? null : (
        <>
          {steps}
          {unverifiedNote}
        </>
      )}
      <div className="grid max-w-prose gap-2 sm:grid-cols-2">
        <Input
          value={clientId}
          onChange={(event) => onKeys({ clientId: event.target.value, clientSecret })}
          // "Client ID" / "Client secret" stay in English in every locale:
          // they are the labels on the client's page in the Cloud console.
          placeholder={t("Paste the Client ID")}
          aria-label="Client ID"
          autoComplete="off"
          spellCheck={false}
          disabled={busy}
          className={inputClass}
        />
        <Input
          value={clientSecret}
          onChange={(event) => onKeys({ clientId, clientSecret: event.target.value })}
          placeholder={t("Paste the Client Secret")}
          aria-label="Client secret"
          type="password"
          autoComplete="off"
          disabled={busy}
          className={inputClass}
        />
        <div className="grid gap-1 sm:col-span-2">
          <label htmlFor={nameId} className="text-xs font-medium">
            {t("Name (optional)")}
          </label>
          <Input
            id={nameId}
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={80}
            autoComplete="off"
            aria-describedby={nameHintId}
            disabled={busy}
            className="h-8 text-xs"
          />
          <p id={nameHintId} aria-live="polite" className="text-[11px] leading-4 text-muted-foreground">
            {suggested !== null && name === suggested
              ? t("Filled in with the project ID from the JSON file. Change it to any name you like.")
              : t("Shown on agents' Google cards and in Keychain. Without a name, the project number is shown.")}
          </p>
        </div>
      </div>
      {problem ? (
        <p role="alert" className="text-[11px] text-rose-700 dark:text-rose-300">
          {problem}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          onClick={submit}
          disabled={busy || disabled || !(clientId.trim() || clientSecret.trim())}
          className="gap-1.5"
        >
          {busy ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : signIn ? (
            <LogIn className="size-3.5" />
          ) : null}
          {signIn ? t("Save and sign in with Google") : t("Save Google Cloud project")}
        </Button>
        {onCancel ? (
          <Button size="sm" variant="ghost" onClick={onCancel} disabled={busy} className="text-muted-foreground">
            {t("Cancel")}
          </Button>
        ) : null}
      </div>
      {folded ? (
        <>
          {unverifiedNote}
          <FoldedSteps label={t("Setup steps")}>{steps}</FoldedSteps>
        </>
      ) : null}
    </div>
  );
}
