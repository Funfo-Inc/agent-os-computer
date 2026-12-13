"use client";

import { Check, UserRound } from "lucide-react";

import { AgentOsCloudMark } from "@/components/icons/agent-os-cloud-mark";
import { MacCloudConnection } from "@/components/auth/mac-cloud-connection";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n";
import type { MacCloudProfile } from "@/lib/mac-cloud-profile";

export function MacCloudAccount({ current, disabled, dirty, onImport }: {
  current: { username: string; avatarUrl: string | null } | null;
  disabled: boolean;
  dirty: boolean;
  onImport: (profile: MacCloudProfile) => void;
}) {
  const t = useT();
  return (
    <section aria-labelledby="mac-cloud-title" className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-2 rounded-xl border bg-card p-5 @md/agent:items-start">
      <AgentOsCloudMark className="size-10 @md/agent:row-span-2" />
      <h2 id="mac-cloud-title" className="text-base font-semibold">Agent OS Cloud</h2>
      <div className="col-span-2 min-w-0 space-y-2 @md/agent:col-span-1">
        <MacCloudConnection account disabled={disabled}>
          {({ email, profile }, { busy, connect, unlink }) => {
            const hasProfile = Boolean(profile?.username || profile?.avatarUrl);
            const differs = Boolean(profile?.username && profile.username !== current?.username)
              || Boolean(profile?.avatarUrl && profile.avatarUrl !== current?.avatarUrl);
            return (
              <>
                <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
                  <Check aria-hidden className="size-4 shrink-0 text-emerald-600" />
                  <span className="break-all">{email ? t("Linked to {email}", { email }) : t("This Mac is linked.")}</span>
                </p>
                <p className="text-xs leading-relaxed text-muted-foreground">{t("Used to share files by link and for your cloud name and picture. Your agents, chats and files stay on this Mac and don't show in Agent OS Cloud.")}</p>
                {hasProfile && profile ? (
                  <div className="flex flex-wrap items-center gap-3 rounded-lg bg-muted/40 p-3">
                    <Avatar className="size-9">
                      {profile.avatarUrl && <AvatarImage src={profile.avatarUrl} alt="" />}
                      <AvatarFallback><UserRound className="size-4" /></AvatarFallback>
                    </Avatar>
                    <div className="min-w-0 flex-1 basis-32">
                      <p className="text-xs text-muted-foreground">{t("Cloud profile")}</p>
                      <p className="break-words text-sm font-medium">{profile.username ?? t("Profile image")}</p>
                    </div>
                    {differs ? <Button variant="outline" size="sm" disabled={disabled || busy || !current} onClick={() => onImport(profile)}>{t("Use on this Mac")}</Button>
                      : <span className="text-xs text-muted-foreground">{t("In use on this Mac")}</span>}
                  </div>
                ) : profile ? (
                  <p className="text-sm text-muted-foreground">{t("Your cloud account has no name or picture yet. You can edit your Mac profile below.")}</p>
                ) : null}
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <Button variant={profile ? "link" : "outline"} size="sm" className={profile ? "h-auto px-0" : ""} disabled={disabled || busy} onClick={connect}>
                    {t(profile ? "Refresh cloud profile" : "Import cloud profile")}
                  </Button>
                  <Button variant="link" size="sm" className="h-auto px-0 text-muted-foreground" disabled={busy} onClick={unlink}>{t("Unlink this Mac")}</Button>
                </div>
              </>
            );
          }}
        </MacCloudConnection>
        {dirty && <p className="text-xs text-muted-foreground">{t("Save or reset your profile edits before continuing.")}</p>}
      </div>
    </section>
  );
}
