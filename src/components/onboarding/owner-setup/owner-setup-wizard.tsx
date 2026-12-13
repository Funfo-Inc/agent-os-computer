"use client";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowLeft, ArrowRight, Check, ChevronDown, Loader2, Mail, Sparkles, X } from "lucide-react";
import * as React from "react";
import toast from "react-hot-toast";

import { buildModuleUrl, updateShellUrl } from "@/components/shell/navigation";
import {
  parseInvitationEmails,
  sendWorkspaceInvitations,
  type InvitationSendResult,
} from "@/components/settings/workspace-invitations";
import { Button } from "@/components/ui/button";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import { ChatgptSubscriptionCard } from "./chatgpt-subscription-card";
import { SetOneSecretField } from "./set-one-secret-field";
import { useStartPersonalSetup } from "./use-start-personal-setup";

const STEPS = ["model", "team"] as const;
type Step = (typeof STEPS)[number];

/**
 * The two things a new owner does right after creating an agent computer:
 * connect a model (nothing replies until one is connected: agents start on
 * OpenAI models and the platform supplies no key) and invite the team. Both
 * can be skipped.
 *
 * Then the Agent Manager takes over: finishing with a model connected opens a
 * personal setup chat (its `personal-setup` skill asks about the owner's work
 * and builds a small system around it). Without a model it can't reply, so
 * the owner lands on HQ home instead and can start it later from "Set up my
 * agents" in the account menu.
 *
 * Shown once per (owner, agent computer); mounting and visibility are owned
 * by `AppShellWithOnboarding`. Any way out records completion on
 * `user_metadata.onboarded_workspaces` (POST /api/app/onboarding).
 */
export function OwnerSetupWizard({
  workspaceTenantId,
  onClose,
}: {
  workspaceTenantId: string;
  onClose: () => void;
}) {
  const t = useT();
  const reduce = useReducedMotion();
  const workspaceSlug = useWorkspaceSlug();
  const { start: startPersonalSetup } = useStartPersonalSetup();
  const [[stepIndex, dir], setStep] = React.useState<[number, number]>([0, 0]);
  const [modelConnected, setModelConnected] = React.useState(false);
  const [modelSkipped, setModelSkipped] = React.useState(false);
  const closedRef = React.useRef(false);
  const step: Step = STEPS[stepIndex]!;

  React.useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  const finish = React.useCallback(() => {
    if (!closedRef.current) {
      closedRef.current = true;
      // Fire-and-forget, idempotent server-side: the wizard won't auto-show again.
      void fetch("/api/app/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ tenantId: workspaceTenantId }),
      }).catch(() => {});
      const goHome = () => {
        if (workspaceSlug) updateShellUrl(buildModuleUrl(workspaceSlug, "chat"));
      };
      if (modelConnected) {
        void startPersonalSetup().catch((err: unknown) => {
          toast.error(
            t("Couldn't start the setup chat: {error}", {
              error: err instanceof Error ? err.message : String(err),
            }),
          );
          goHome();
        });
      } else {
        goHome();
      }
    }
    onClose();
  }, [modelConnected, onClose, startPersonalSetup, t, workspaceSlug, workspaceTenantId]);

  React.useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") finish();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [finish]);

  const go = (next: number) => {
    if (next < 0 || next >= STEPS.length) return;
    setStep([next, next > stepIndex ? 1 : -1]);
  };

  const variants = {
    enter: (d: number) => ({ opacity: 0, x: reduce ? 0 : d > 0 ? 32 : -32 }),
    center: { opacity: 1, x: 0 },
    exit: (d: number) => ({ opacity: 0, x: reduce ? 0 : d > 0 ? -32 : 32 }),
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t("Set up your agent computer")}
      className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-background/40 px-4 py-10 backdrop-blur-md"
    >
      <motion.div
        initial={{ opacity: 0, scale: reduce ? 1 : 0.97, y: reduce ? 0 : 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.25 }}
        className="relative w-full max-w-lg rounded-2xl border bg-background shadow-xl"
      >
        <div className="flex items-center justify-between px-5 pt-4">
          <span className="text-[11px] font-medium text-muted-foreground">
            {t("Step {current} of {total}", { current: stepIndex + 1, total: STEPS.length })}
          </span>
          <button
            type="button"
            onClick={finish}
            aria-label={t("Close")}
            className="-mr-1 flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="px-6 py-5">
          <AnimatePresence mode="wait" custom={dir} initial={false}>
            <motion.div
              key={step}
              custom={dir}
              variants={variants}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ duration: 0.22, ease: "easeOut" }}
            >
              {step === "model" ? (
                <ModelStep
                  tenantId={workspaceTenantId}
                  onConnected={() => setModelConnected(true)}
                />
              ) : (
                <TeamStep tenantId={workspaceTenantId} />
              )}
            </motion.div>
          </AnimatePresence>
        </div>

        <div className="border-t px-5 py-3">
          {step === "model" && modelSkipped && !modelConnected ? (
            <p role="status" className="mb-2 text-[11px] leading-4 text-amber-700 dark:text-amber-300">
              {t("Your agents won't reply until a model is connected. You can do it later in Settings → Providers.")}
            </p>
          ) : null}
          {step === "team" && modelConnected ? (
            <p className="mb-2 text-[11px] leading-4 text-muted-foreground">
              {t("Next, your Agent Manager asks about your work and sets up agents for it.")}
            </p>
          ) : null}
          <div className="flex items-center justify-between">
            {stepIndex > 0 ? (
              <Button type="button" variant="ghost" size="sm" onClick={() => go(stepIndex - 1)}>
                <ArrowLeft className="mr-1.5 size-3.5" />
                {t("Back")}
              </Button>
            ) : (
              <span />
            )}
            {step === "model" ? (
              modelConnected || modelSkipped ? (
                <Button type="button" size="sm" onClick={() => go(stepIndex + 1)}>
                  {t("Next")}
                  <ArrowRight className="ml-1.5 size-3.5" />
                </Button>
              ) : (
                <Button type="button" variant="ghost" size="sm" onClick={() => setModelSkipped(true)}>
                  {t("Skip for now")}
                </Button>
              )
            ) : (
              <Button type="button" size="sm" onClick={finish}>
                <Check className="mr-1.5 size-3.5" />
                {modelConnected ? t("Continue with my Agent Manager") : t("Finish")}
              </Button>
            )}
          </div>
        </div>
      </motion.div>
    </div>
  );
}

function StepHeader({ title, body }: { title: string; body: string }) {
  return (
    <div className="space-y-1.5 text-center">
      <h2 className="text-xl font-semibold tracking-tight text-balance">{title}</h2>
      <p className="mx-auto max-w-md text-sm text-balance text-muted-foreground">{body}</p>
    </div>
  );
}

function ModelStep({ tenantId, onConnected }: { tenantId: string; onConnected: () => void }) {
  const t = useT();
  const [showKey, setShowKey] = React.useState(false);

  return (
    <div className="space-y-4">
      <StepHeader
        title={t("Connect a model")}
        body={t(
          "Your agents need a model to think with. Connect your ChatGPT subscription once and every agent uses it.",
        )}
      />

      <ChatgptSubscriptionCard tenantId={tenantId} onConnected={onConnected} />

      <div className="rounded-xl border bg-card">
        <button
          type="button"
          onClick={() => setShowKey((prev) => !prev)}
          aria-expanded={showKey}
          className="flex w-full items-center gap-2 px-4 py-3 text-left"
        >
          <span className="text-sm font-medium">{t("Use an OpenAI API key instead")}</span>
          <ChevronDown
            className={cn("ml-auto size-4 text-muted-foreground transition-transform", showKey && "rotate-180")}
          />
        </button>
        {showKey ? (
          <div className="space-y-2.5 border-t px-4 py-3">
            <SetOneSecretField
              tenantId={tenantId}
              secretKey="OPENAI_API_KEY"
              label={t("Billed per use by OpenAI. Your agents start on OpenAI models.")}
              hint="sk-..."
              icon={<Sparkles className="size-4" />}
              onSaved={onConnected}
            />
          </div>
        ) : null}
      </div>

      <p className="text-center text-[11px] text-muted-foreground">
        {t("Other providers, such as Anthropic, are in Settings → Providers.")}
      </p>
    </div>
  );
}

function TeamStep({ tenantId }: { tenantId: string }) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const [emails, setEmails] = React.useState("");
  const [role, setRole] = React.useState<"member" | "admin">("member");
  const [sending, setSending] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [results, setResults] = React.useState<InvitationSendResult[]>([]);
  const parsed = React.useMemo(() => parseInvitationEmails(emails), [emails]);

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    if (sending) return;
    setError(null);
    if (parsed.invalidEmails.length > 0) {
      setError(t("Check these email addresses: {emails}", { emails: parsed.invalidEmails.join(", ") }));
      return;
    }
    if (parsed.emails.length === 0) {
      setError(t("Enter a valid email address."));
      return;
    }
    setSending(true);
    try {
      const sent = await sendWorkspaceInvitations(
        parsed.emails,
        (email) =>
          apiFetch(`/api/admin/tenants/${tenantId}/invitations`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email, role }),
          }),
        (result) => setResults((current) => [...current.filter((r) => r.email !== result.email), result]),
      );
      // Keep only the failed addresses in the box, so a retry never re-invites.
      setEmails(sent.filter((result) => result.status === "failed").map((result) => result.email).join("\n"));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-4">
      <StepHeader
        title={t("Invite your team")}
        body={t(
          "Teammates get their own Agent Manager and Project Manager, and can work with the agents you share.",
        )}
      />

      <form onSubmit={send} className="space-y-3 rounded-xl border bg-card p-4">
        <label htmlFor="owner-setup-invite" className="text-sm font-medium">
          {t("Email addresses")}
        </label>
        <textarea
          id="owner-setup-invite"
          rows={3}
          value={emails}
          onChange={(event) => {
            setEmails(event.target.value);
            setError(null);
          }}
          placeholder="teammate@company.com, another@company.com"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          disabled={sending}
          aria-invalid={Boolean(error)}
          className="block min-h-20 w-full min-w-0 resize-y rounded-lg border border-input bg-background px-3 py-2.5 text-sm leading-6 outline-none placeholder:text-muted-foreground/60 focus-visible:border-primary/50 focus-visible:ring-2 focus-visible:ring-primary/15 disabled:opacity-50 aria-invalid:border-destructive dark:bg-input/20"
        />
        <p className="text-xs text-muted-foreground">
          {t("Separate with commas or line breaks. Duplicates are removed.")}
        </p>
        {error ? (
          <p role="alert" className="break-words text-xs text-destructive">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div role="radiogroup" aria-label={t("Invite role")} className="flex gap-0.5 rounded-lg bg-muted/70 p-1">
            {(["member", "admin"] as const).map((option) => (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={role === option}
                disabled={sending}
                onClick={() => setRole(option)}
                className={cn(
                  "h-7 rounded-md px-3 text-xs transition-colors disabled:opacity-50",
                  role === option
                    ? "bg-background font-medium text-foreground shadow-xs ring-1 ring-border/50"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t(option === "member" ? "Member" : "Admin")}
              </button>
            ))}
          </div>
          <Button
            type="submit"
            size="sm"
            disabled={sending || (parsed.emails.length === 0 && parsed.invalidEmails.length === 0)}
          >
            {sending ? <Loader2 className="size-3.5 animate-spin" /> : <Mail className="size-3.5" />}
            {sending
              ? t("Sending {done}/{total}…", { done: results.length, total: parsed.emails.length })
              : parsed.emails.length > 1
                ? t("Send {count} invites", { count: parsed.emails.length })
                : t("Send invite")}
          </Button>
        </div>
      </form>

      {results.length > 0 ? (
        <ul aria-live="polite" className="space-y-1 text-xs">
          {results.map((result) => (
            <li key={result.email} className="flex items-center gap-2">
              {result.status === "failed" ? (
                <X className="size-3.5 shrink-0 text-destructive" />
              ) : (
                <Check className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              )}
              <span className="min-w-0 truncate font-mono">{result.email}</span>
              <span className="ml-auto shrink-0 text-muted-foreground">
                {result.status === "sent"
                  ? t("Invitation sent")
                  : result.status === "email-failed"
                    ? t("Invited, but the email didn't send")
                    : (result.error ?? t("Failed"))}
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      <p className="text-center text-[11px] text-muted-foreground">
        {t("You can invite people any time from Settings → Members.")}
      </p>
    </div>
  );
}
