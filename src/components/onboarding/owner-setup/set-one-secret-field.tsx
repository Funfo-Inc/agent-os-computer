"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Check, Eye, EyeOff, Loader2 } from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { runtimeSecretNamespaceForKey } from "@/lib/api/runtime-secret-keys";
import { useWorkspaceApi } from "@/lib/api/workspace-fetch";
import { useT } from "@/lib/i18n";
import { providerKeyValueError } from "@/lib/models/provider-key-format";
import { settingsKeys } from "@/lib/query/keys";
import { cn } from "@/lib/utils";

/**
 * Saving one runtime secret, without the drawing. It writes to the exact same
 * endpoint + body shape as the Settings → Keychain panel
 * (`PUT /api/admin/tenants/{tenantId}/runtime-secrets`), reusing
 * `runtimeSecretNamespaceForKey` so e.g. `BRAVE_SEARCH_API_KEY` lands in the
 * `catalog` namespace — no logic forked from the settings panel.
 *
 * `SetOneSecretField` below draws it for the owner setup wizard; the Mac app's
 * welcome draws its own card around the same hook.
 */
export function useSetOneSecret({
  tenantId,
  secretKey,
  onSaved,
}: {
  tenantId: string;
  secretKey: string;
  onSaved?: () => void;
}) {
  const t = useT();
  const apiFetch = useWorkspaceApi();
  const queryClient = useQueryClient();
  const [value, setValueState] = React.useState("");
  const [show, setShow] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [saved, setSaved] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const setValue = (next: string) => {
    setValueState(next);
    if (saved) setSaved(false);
  };

  const save = async () => {
    const trimmed = value.trim();
    if (!trimmed || saving) return;
    const valueError = providerKeyValueError(secretKey, trimmed);
    if (valueError) {
      setError(t(valueError));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const namespace = runtimeSecretNamespaceForKey(secretKey);
      const res = await apiFetch(`/api/admin/tenants/${tenantId}/runtime-secrets`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          namespace,
          patch: { [secretKey]: trimmed },
          source: "onboarding",
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        // Runtime still provisioning → tell the user they can do this later.
        if (res.status === 409) {
          throw new Error(
            t("Your agent computer is still warming up — you can add this later in Settings → Providers."),
          );
        }
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      setSaved(true);
      setValueState("");
      setShow(false);
      // The "API key needed" notices keep their own view of which keys are
      // set; expire it so a key saved here unblocks chat at once, as a save in
      // Settings → Keychain does.
      void queryClient.invalidateQueries({ queryKey: settingsKeys.runtime("secrets-status") });
      onSaved?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return { value, setValue, show, setShow, saving, saved, error, save };
}

/** Inline "set one runtime secret" control for the owner setup wizard. */
export function SetOneSecretField({
  tenantId,
  secretKey,
  label,
  hint,
  icon,
  onSaved,
}: {
  tenantId: string;
  secretKey: string;
  label: string;
  hint: string;
  icon: React.ReactNode;
  onSaved?: () => void;
}) {
  const t = useT();
  const { value, setValue, show, setShow, saving, saved, error, save } = useSetOneSecret({
    tenantId,
    secretKey,
    onSaved,
  });

  return (
    <div className="rounded-lg border bg-card p-3">
      <div className="flex items-center gap-2">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-medium">{secretKey}</span>
            {saved ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                <Check className="size-3" />
                {t("Saved")}
              </span>
            ) : null}
          </div>
          <p className="text-[11px] leading-tight text-muted-foreground">{label}</p>
        </div>
      </div>

      <div className="mt-2.5 flex items-center gap-2">
        <div className="relative flex-1">
          <Input
            type={show ? "text" : "password"}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                void save();
              }
            }}
            placeholder={saved ? t("Key saved — replace it any time") : hint}
            autoComplete="off"
            spellCheck={false}
            className="pr-9 font-mono text-xs"
          />
          {value ? (
            <button
              type="button"
              aria-label={show ? t("Hide value") : t("Show value")}
              className="absolute inset-y-0 right-2 my-auto flex size-6 items-center justify-center rounded text-muted-foreground hover:text-foreground"
              onClick={() => setShow((prev) => !prev)}
            >
              {show ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
            </button>
          ) : null}
        </div>
        <Button
          type="button"
          size="sm"
          variant={saved ? "outline" : "default"}
          disabled={!value.trim() || saving}
          onClick={() => void save()}
        >
          {saving ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : saved ? (
            t("Update")
          ) : (
            t("Save")
          )}
        </Button>
      </div>

      {error ? (
        <p className={cn("mt-2 text-[11px] text-destructive")}>{error}</p>
      ) : null}
    </div>
  );
}
