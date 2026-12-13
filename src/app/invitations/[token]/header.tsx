"use client";

import { useT } from "@/lib/i18n";

export function InvitationPageHeader({
  valid,
  tenantName,
  role,
}: {
  valid: boolean;
  tenantName: string | null;
  role: string | null;
}) {
  const t = useT();

  return (
    <>
      <h1 className="text-lg font-semibold tracking-tight">
        {valid ? t("You've been invited") : t("Invitation unavailable")}
      </h1>
      {valid && tenantName ? (
        <p className="text-sm text-balance text-muted-foreground">
          {t("Join")} <span className="font-semibold">{tenantName}</span>{" "}
          {t("as")} <span className="font-mono">{role ? t(role) : ""}</span>.
        </p>
      ) : null}
    </>
  );
}
