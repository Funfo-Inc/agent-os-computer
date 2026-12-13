"use client";

import * as React from "react";
import { CheckCircle2, Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";

import { AgentOsCloudMark } from "@/components/icons/agent-os-cloud-mark";
import { useMacPlace } from "@/components/shell/mac-place-switch";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLocale, useT } from "@/lib/i18n";
import { showMacPlace } from "@/lib/mac-app";
import { supabaseBrowser } from "@/lib/supabase/browser";

const OTP_LENGTH = 6;

/**
 * The link page (`/auth/mac`): Share on the Mac opens it, in the Mac app's
 * window or the browser. Signed out: email, then the emailed code; an address
 * with no account gets a free one first (`/api/mac/link/sign-in`). Signed in:
 * approve the Mac, showing the code the Mac shows so a link someone else sent
 * can't pass for your own. Then back to the Mac, which finds out by itself.
 */
export function MacLinkCard({ code, displayCode, macName, email, needsAgreement, includeProfile }: {
  code: string | null; displayCode: string | null; macName: string | null; email: string | null; needsAgreement: boolean; includeProfile: boolean;
}) {
  const t = useT();
  return (
    <section className="w-full max-w-md space-y-5 rounded-2xl border bg-card p-6 shadow-sm" aria-labelledby="mac-link-title">
      <div className="flex items-start gap-3">
        <AgentOsCloudMark className="size-10 shrink-0" />
        <div>
          <h1 id="mac-link-title" className="text-lg font-semibold tracking-tight">{t(includeProfile ? "Sign in to Agent OS Cloud" : "Share from your Mac")}</h1>
          <p className="mt-1 text-sm leading-6 text-muted-foreground">
            {t(includeProfile ? "Link your account to review your cloud profile on this Mac and share files by link." : "Link your Mac to a free Agent OS Cloud account to share files with a link anyone can open, even when your Mac is off.")}
          </p>
        </div>
      </div>
      {!code || !macName || !displayCode
        ? <p role="alert" className="rounded-md border bg-muted/40 p-3 text-sm">{t("This code has expired or was already used. Start again from your Mac.")}</p>
        : email
          ? <Approve includeProfile={includeProfile} code={code} displayCode={displayCode} macName={macName} email={email} needsAgreement={needsAgreement} />
          : <SignIn code={code} />}
    </section>
  );
}

function SignIn({ code }: { code: string }) {
  const t = useT();
  const { locale } = useLocale();
  const router = useRouter();
  const [email, setEmail] = React.useState("");
  const [otp, setOtp] = React.useState("");
  const [sentTo, setSentTo] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const send = async (address: string) => {
    setBusy(true); setError(null);
    try {
      const response = await fetch("/api/mac/link/sign-in", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, email: address, locale }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Could not send the code.");
      const { error: otpError } = await supabaseBrowser().auth.signInWithOtp({
        // The account exists by now: the sign-in service itself never makes one.
        email: address, options: { shouldCreateUser: false },
      });
      if (otpError) throw otpError;
      setSentTo(address);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not send the code.");
    } finally { setBusy(false); }
  };

  const verify = async () => {
    if (!sentTo) return;
    setBusy(true); setError(null);
    try {
      const { error: verifyError } = await supabaseBrowser().auth.verifyOtp({ email: sentTo, token: otp, type: "email" });
      if (verifyError) throw verifyError;
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Couldn't verify the code. Try resending.");
      setBusy(false);
    }
  };

  if (sentTo) {
    return (
      <form className="space-y-3" onSubmit={event => { event.preventDefault(); void verify(); }}>
        <div className="space-y-1 rounded-md border bg-muted/40 p-3 text-sm">
          <p className="font-medium">{t("Check your inbox")}</p>
          <p className="text-muted-foreground">
            {t("Enter the {count}-digit code we just sent to", { count: OTP_LENGTH })}{" "}
            <span className="font-medium text-foreground">{sentTo}</span>. {t("The code expires in a few minutes.")}
          </p>
        </div>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium">{t("Email sign-in code")}</span>
          <Input inputMode="numeric" autoComplete="one-time-code" maxLength={OTP_LENGTH} placeholder="123456" value={otp} disabled={busy}
            onChange={event => setOtp(event.target.value.replace(/\D/g, ""))} className="text-center font-mono text-lg tracking-[0.4em]" />
        </label>
        <Button type="submit" className="w-full" disabled={busy || otp.length !== OTP_LENGTH}>{busy ? t("Verifying…") : t("Verify and sign in")}</Button>
        <div className="flex items-center justify-between text-xs text-muted-foreground">
          <button type="button" className="underline-offset-4 hover:underline" disabled={busy} onClick={() => { setOtp(""); void send(sentTo); }}>{t("Resend code")}</button>
          <button type="button" className="underline-offset-4 hover:underline" disabled={busy} onClick={() => { setOtp(""); setSentTo(null); }}>{t("Use a different email")}</button>
        </div>
        {error && <p role="alert" className="text-xs text-destructive">{t(error)}</p>}
      </form>
    );
  }
  return (
    <form className="space-y-3" onSubmit={event => { event.preventDefault(); void send(email.trim()); }}>
      <label className="block space-y-1.5">
        <span className="text-sm font-medium">{t("Email")}</span>
        <Input type="email" autoComplete="email" required disabled={busy} value={email} placeholder="you@example.com" onChange={event => setEmail(event.target.value)} />
      </label>
      <Button type="submit" className="w-full" disabled={busy}>{busy ? t("Sending code…") : t("Send sign-in code")}</Button>
      <p className="text-[11px] leading-5 text-muted-foreground">
        {t("New to Agent OS Cloud? Sign in with your email to create a free account.")}
      </p>
      {error && <p role="alert" className="text-xs text-destructive">{t(error)}</p>}
    </form>
  );
}

function Approve({ code, displayCode, macName, email, needsAgreement, includeProfile }: {
  code: string; displayCode: string; macName: string; email: string; needsAgreement: boolean; includeProfile: boolean;
}) {
  const t = useT();
  const { locale } = useLocale();
  const router = useRouter();
  const inMacApp = useMacPlace() !== null;
  const [agreed, setAgreed] = React.useState(false);
  const [state, setState] = React.useState<"idle" | "sending" | "done">("idle");
  const [error, setError] = React.useState<string | null>(null);

  const approve = async () => {
    setState("sending"); setError(null);
    try {
      const response = await fetch("/api/mac/link/approve", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code, agreed, locale, includeProfile }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error ?? "Could not approve. Try again.");
      setState("done");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not approve. Try again.");
      setState("idle");
    }
  };

  if (state === "done") {
    return (
      <div className="space-y-4 text-center">
        <CheckCircle2 aria-hidden className="mx-auto size-8 text-emerald-600" />
        <p className="text-sm leading-6">{t(includeProfile ? "{mac} is linked. Return to Account on your Mac to review your profile." : "{mac} is linked. Go back to your Mac: Share is ready there.", { mac: macName })}</p>
        {inMacApp
          ? <Button className="w-full" onClick={() => showMacPlace("mac", { leave: true })}>{t("Back to This Mac")}</Button>
          : <p className="text-xs text-muted-foreground">{t("You can close this page.")}</p>}
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <dl className="space-y-2 rounded-md border bg-muted/40 p-3 text-sm">
        <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{t("Mac")}</dt><dd className="truncate font-medium">{macName}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{t("Mac linking code")}</dt><dd className="font-mono font-medium tracking-widest">{displayCode}</dd></div>
        <div className="flex justify-between gap-3"><dt className="text-muted-foreground">{t("Account")}</dt><dd className="truncate font-medium">{email}</dd></div>
      </dl>
      <p className="text-xs leading-5 text-muted-foreground">
        {t(includeProfile ? "Check that the code matches your Mac. Approving sends your cloud name and picture to this Mac once and lets you share files you choose by link." : "Approve only if your Mac shows this same code. The Mac will be able to share files you choose with a public link, up to 1 GB at a time. It can't see anything else in your account.")}
      </p>
      {needsAgreement && (
        <label className="flex items-start gap-2 text-xs leading-5">
          <input type="checkbox" className="mt-0.5" checked={agreed} onChange={event => setAgreed(event.target.checked)} />
          <span>
            {t("I agree to the Terms of Service and the Privacy Policy.")}{" "}
            <a href="/terms" target="_blank" rel="noreferrer" className="underline underline-offset-2">{t("Terms of Service")}</a>
            {" · "}
            <a href="/privacy" target="_blank" rel="noreferrer" className="underline underline-offset-2">{t("Privacy Policy")}</a>
          </span>
        </label>
      )}
      <Button className="w-full" onClick={() => void approve()} disabled={state === "sending" || (needsAgreement && !agreed)}>
        {state === "sending" && <Loader2 className="size-4 animate-spin" />}{t("Link this Mac")}
      </Button>
      <div className="text-center">
        {/* Signs out here and stays on this page (the sign-out route goes to /login, which is invite-only). */}
        <button type="button" className="text-xs text-muted-foreground underline-offset-4 hover:underline" disabled={state === "sending"}
          onClick={() => void supabaseBrowser().auth.signOut().finally(() => router.refresh())}>{t("Use another account")}</button>
      </div>
      {error && <p role="alert" className="text-xs text-destructive">{t(error)}</p>}
    </div>
  );
}
