"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useT } from "@/lib/i18n";
import { supabaseBrowser } from "@/lib/supabase/browser";

const USERNAME_MAX = 48;

export function UsernameSetupModal({
  email,
}: {
  email: string | null;
}) {
  const t = useT();
  const router = useRouter();
  const [username, setUsername] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  const trimmed = username.trim().replace(/\s+/g, " ");
  const disabled = saving || !trimmed || trimmed.length > USERNAME_MAX;

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (!trimmed) {
      setError(t("Enter a username to continue."));
      return;
    }
    if (trimmed.length > USERNAME_MAX) {
      setError(t("Username must be {count} characters or fewer.", { count: USERNAME_MAX }));
      return;
    }

    setSaving(true);
    try {
      const res = await fetch("/api/account/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: trimmed }),
      });
      const body = (await res.json().catch(() => null)) as {
        error?: string;
      } | null;
      if (!res.ok) {
        throw new Error(body?.error ?? t("Could not save username."));
      }
      await supabaseBrowser().auth.refreshSession();
      window.dispatchEvent(new Event("agent-os:profile-updated"));
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Could not save username."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open>
      <DialogContent showCloseButton={false} className="max-w-md overflow-hidden">
        <form onSubmit={onSubmit}>
          <DialogHeader className="border-b bg-muted/30 px-6 py-5 text-center">
            <div className="mx-auto mb-2 flex size-12 items-center justify-center rounded-2xl bg-background shadow-sm ring-1 ring-border/70">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/images/agent-os-mark.svg"
                alt=""
                className="size-8"
                aria-hidden="true"
              />
            </div>
            <DialogTitle className="text-xl">{t("Welcome to Agent OS")}</DialogTitle>
            <DialogDescription className="mx-auto max-w-[23rem] text-balance text-sm leading-5">
              {t("Choose the username teammates and agents will see across chat, tasks, and agent computer activity.")}
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-3 px-6 py-5">
            {email ? (
              <p className="rounded-lg border bg-muted/20 px-3 py-2 text-xs text-muted-foreground">
                {t("Signed in as")} <span className="font-medium text-foreground">{email}</span>
              </p>
            ) : null}
            <label
              htmlFor="username-setup-input"
              className="text-[10px] uppercase tracking-wide text-muted-foreground"
            >
              {t("Your username")}
            </label>
            <Input
              id="username-setup-input"
              autoFocus
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              maxLength={USERNAME_MAX}
              disabled={saving}
              placeholder={email?.split("@")[0] ?? t("Your name")}
              className="h-10 text-sm"
            />
            <p className="text-[11px] text-muted-foreground">
              {t("Keep it recognizable. You can change it later in account settings.")}
              <span className="float-right tabular-nums">
                {username.length}/{USERNAME_MAX}
              </span>
            </p>
            {error ? <p className="text-xs text-destructive">{error}</p> : null}
          </div>

          <DialogFooter className="px-6">
            <Button type="submit" disabled={disabled} className="w-full sm:w-auto">
              {saving ? <Loader2 className="size-3.5 animate-spin" /> : null}
              {saving ? t("Saving...") : t("Continue to Agent OS")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
