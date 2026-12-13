"use client";

import * as React from "react";
import { useRouter } from "next/navigation";

import { postLoginPath } from "@/lib/auth/redirect";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/lib/i18n";
import { supabaseBrowser } from "@/lib/supabase/browser";

type Status =
  | { kind: "idle" }
  | { kind: "sending" }
  | { kind: "awaitingCode"; email: string }
  | { kind: "verifying"; email: string }
  // We carry the email through `error` so the OTP screen can stay
  // mounted (and keep rendering the code input) when verification fails.
  // `email === null` means the failure happened before we could send the
  // code at all, so we render the email-entry form instead.
  | { kind: "error"; email: string | null; message: string };

const OTP_LENGTH = 6;

/**
 * Email + OTP sign-in.
 *
 * Step 1 (`signInWithOtp`) emails a 6-digit code. The Supabase email
 * template should render the code prominently — see
 * [docs/supabase-email-templates.md](../../../docs/supabase-email-templates.md)
 * for the canonical templates that go in the Auth → Email Templates
 * dashboard.
 *
 * Step 2 (`verifyOtp`) trades the code for a session. The session
 * cookies are set by `@supabase/ssr` so the proxy (src/proxy.ts) refreshes
 * them on the next request and the server-side gate at
 * [src/app/[[...slug]]/page.tsx](../../app/[[...slug]]/page.tsx) lets the
 * caller in.
 *
 * The magic-link fallback at `/auth/callback` keeps working — users who
 * click the link in the email get redirected through `exchangeCodeForSession`
 * the same as before.
 */
export function LoginForm({ next }: { next?: string }) {
  const t = useT();
  const router = useRouter();
  const [email, setEmail] = React.useState("");
  const [code, setCode] = React.useState("");
  const [status, setStatus] = React.useState<Status>({ kind: "idle" });
  const codeInputRef = React.useRef<HTMLInputElement>(null);

  const target = postLoginPath(next);

  async function sendOtp(event?: React.FormEvent<HTMLFormElement>) {
    if (event) event.preventDefault();
    if (status.kind === "sending") return;

    const trimmed = email.trim();
    if (!trimmed) {
      setStatus({ kind: "error", email: null, message: t("Email is required.") });
      return;
    }

    // Remember the email used for *this* request so we can keep the OTP
    // screen mounted on a subsequent error (resend, throttling, etc.).
    const wasAwaiting =
      status.kind === "awaitingCode" || status.kind === "verifying"
        ? status.email
        : null;

    setStatus({ kind: "sending" });
    try {
      const supabase = supabaseBrowser();
      // Keep a redirect configured for Supabase's token exchange metadata,
      // but our email template only renders the OTP code.
      const redirectTo = new URL("/auth/callback", window.location.origin);
      if (next) redirectTo.searchParams.set("next", next);

      const { error } = await supabase.auth.signInWithOtp({
        email: trimmed,
        options: {
          // Don't auto-create an auth.users row from the public client.
          // Agent OS is invite-only: new accounts come in through
          // `supabase.auth.admin.inviteUserByEmail` from the workspace
          // admin's invite flow. This must match the "Allow new users
          // to sign up" toggle in Authentication → User Signups.
          shouldCreateUser: false,
          emailRedirectTo: redirectTo.toString(),
        },
      });
      if (error) throw error;
      setStatus({ kind: "awaitingCode", email: trimmed });
      // Defer focus until the code field is mounted by the new render.
      setTimeout(() => codeInputRef.current?.focus(), 0);
    } catch (error) {
      setStatus({
        kind: "error",
        email: wasAwaiting,
        message: t(friendlyOtpError(error)),
      });
    }
  }

  async function verifyCode(event?: React.FormEvent<HTMLFormElement>) {
    if (event) event.preventDefault();
    if (status.kind !== "awaitingCode") return;

    const emailUsed = status.email;
    const cleaned = code.replace(/\D/g, "");
    if (cleaned.length !== OTP_LENGTH) {
      setStatus({
        kind: "error",
        email: emailUsed,
        message: t("Enter the {count}-digit code from your inbox.", {
          count: OTP_LENGTH,
        }),
      });
      return;
    }

    setStatus({ kind: "verifying", email: emailUsed });
    try {
      const supabase = supabaseBrowser();
      const { error } = await supabase.auth.verifyOtp({
        email: emailUsed,
        token: cleaned,
        type: "email",
      });
      if (error) throw error;
      // verifyOtp sets the session in the browser; the proxy will pick
      // up the refreshed cookies on the next request, but we need a hard
      // navigation to actually run the server-side auth gate.
      router.push(target);
      router.refresh();
    } catch (error) {
      setStatus({
        kind: "error",
        email: emailUsed,
        message:
          error instanceof Error
            ? error.message
            : t("Couldn't verify the code. Try resending."),
      });
    }
  }

  // Show the OTP entry screen whenever we have an email-in-flight: the
  // active awaiting/verifying states, plus error states that still know
  // which email the code went to (e.g. wrong code, expired code, etc.).
  const awaitingEmail =
    status.kind === "awaitingCode"
      ? status.email
      : status.kind === "verifying"
        ? status.email
        : status.kind === "error" && status.email !== null
          ? status.email
          : null;

  if (awaitingEmail) {
    const isVerifying = status.kind === "verifying";
    const isSending = status.kind === "sending";
    const errorMessage =
      status.kind === "error" ? status.message : null;
    return (
      <form onSubmit={verifyCode} className="space-y-3">
        <div className="space-y-1 rounded-md border bg-muted/40 p-3 text-sm">
          <p className="font-medium">{t("Check your inbox")}</p>
          <p className="text-muted-foreground">
            {t("Enter the {count}-digit code we just sent to", {
              count: OTP_LENGTH,
            })}{" "}
            <span className="font-medium text-foreground">{awaitingEmail}</span>.
            {" "}
            {t("The code expires in a few minutes.")}
          </p>
        </div>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">{t("Verification code")}</span>
          <Input
            ref={codeInputRef}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\d{6}"
            maxLength={OTP_LENGTH}
            placeholder="123456"
            value={code}
            disabled={isVerifying || isSending}
            onChange={(e) => {
              setCode(e.target.value.replace(/\D/g, ""));
              // Clear stale validation errors as the user retypes.
              if (status.kind === "error") {
                setStatus({ kind: "awaitingCode", email: awaitingEmail });
              }
            }}
            className="text-center font-mono text-lg tracking-[0.4em]"
          />
        </label>
        <Button
          type="submit"
          disabled={isVerifying || isSending || code.length !== OTP_LENGTH}
          className="w-full"
        >
          {isVerifying ? t("Verifying…") : t("Verify and sign in")}
        </Button>
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <button
            type="button"
            className="underline-offset-4 hover:underline"
            onClick={() => {
              setCode("");
              setEmail(awaitingEmail);
              void sendOtp();
            }}
            disabled={isVerifying || isSending}
          >
            {isSending ? t("Sending…") : t("Resend code")}
          </button>
          <button
            type="button"
            className="underline-offset-4 hover:underline"
            onClick={() => {
              setCode("");
              setEmail("");
              setStatus({ kind: "idle" });
            }}
            disabled={isVerifying || isSending}
          >
            {t("Use a different email")}
          </button>
        </div>
        {errorMessage ? (
          <p className="text-xs text-destructive">{errorMessage}</p>
        ) : null}
      </form>
    );
  }

  const isSending = status.kind === "sending";

  return (
    <form onSubmit={sendOtp} className="space-y-3">
      <label className="block space-y-1.5">
        <span className="text-sm font-medium">{t("Email")}</span>
        <Input
          type="email"
          name="email"
          autoComplete="email"
          required
          disabled={isSending}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="you@example.com"
        />
      </label>
      <Button type="submit" disabled={isSending} className="w-full">
        {isSending ? t("Sending code…") : t("Send sign-in code")}
      </Button>
      <p className="text-[11px] text-muted-foreground">
        {t("We'll email you a 6-digit code.")}
      </p>
      {status.kind === "error" && status.email === null ? (
        <p className="text-xs text-destructive">{status.message}</p>
      ) : null}
    </form>
  );
}

/**
 * Translate Supabase Auth errors into messages the actual user can act on.
 *
 * The most common case post sign-up-disable is "no account exists for this
 * email" — Supabase returns either `otp_disabled` (newer error code) or a
 * literal "Signups not allowed for otp" / "Signups not allowed for this
 * instance" string. Surface that as an invite-only nudge instead of a
 * cryptic Supabase string.
 */
function friendlyOtpError(error: unknown): string {
  const code = (error as { code?: string } | null)?.code ?? null;
  const raw =
    error instanceof Error ? error.message : error ? String(error) : "";
  const lower = raw.toLowerCase();
  if (
    code === "otp_disabled" ||
    code === "signup_disabled" ||
    lower.includes("signups not allowed") ||
    lower.includes("signup is disabled")
  ) {
    return "No account exists for that email. Agent OS is invite-only — ask an agent computer admin to invite you.";
  }
  if (code === "over_email_send_rate_limit" || lower.includes("rate limit")) {
    return "Too many sign-in attempts in a row. Try again in a minute.";
  }
  return raw || "Could not send the code.";
}
