"use client";

import * as React from "react";
import { Check, Languages, Loader2, Palette, Save, Type, Upload, X } from "lucide-react";

import { MacCloudAccount } from "@/components/settings/mac-cloud-account";
import { SettingsPage, SettingsRefreshButton } from "@/components/settings/settings-page";
import type { MacCloudProfile } from "@/lib/mac-cloud-profile";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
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
import { Skeleton } from "@/components/ui/skeleton";
import {
  LOCALE_LABELS,
  SUPPORTED_LOCALES,
  useLocale,
  type Locale,
} from "@/lib/i18n";
import { isLocalEdition } from "@/lib/local-edition";
import { ThemeSegmentedControl } from "@/components/theme/theme-picker";
import { useFontSizePreference } from "@/hooks/use-theme-preference";
import { FONT_SIZES } from "@/lib/theme";
import { cn } from "@/lib/utils";

const USERNAME_MAX = 48;
const AVATAR_CROP_SIZE = 512;

type Profile = {
  id: string;
  email: string | null;
  username: string;
  avatarUrl: string | null;
  locale: Locale;
};

type CropDraft = {
  file: File;
  objectUrl: string;
};

export function AccountProfileSettings() {
  const { locale, setLocale, t } = useLocale();
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const cropCanvasRef = React.useRef<HTMLCanvasElement | null>(null);
  const [profile, setProfile] = React.useState<Profile | null>(null);
  const [usernameDraft, setUsernameDraft] = React.useState("");
  const [avatarUrlDraft, setAvatarUrlDraft] = React.useState("");
  const [localeDraft, setLocaleDraft] = React.useState<Locale>(locale);
  const [loading, setLoading] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [uploading, setUploading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);
  const [cropDraft, setCropDraft] = React.useState<CropDraft | null>(null);
  const [cropZoom, setCropZoom] = React.useState(1);
  const [cropOffsetX, setCropOffsetX] = React.useState(0);
  const [cropOffsetY, setCropOffsetY] = React.useState(0);

  const refresh = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/account/profile", { cache: "no-store" });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        profile?: Profile;
      };
      if (!res.ok || !body.profile) {
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      setProfile(body.profile);
      setUsernameDraft(body.profile.username);
      setAvatarUrlDraft(body.profile.avatarUrl ?? "");
      setLocaleDraft(body.profile.locale);
      setLocale(body.profile.locale);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [setLocale]);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  React.useEffect(() => {
    if (!cropDraft) return;
    let cancelled = false;
    const image = new Image();
    image.onload = () => {
      if (cancelled || !cropCanvasRef.current) return;
      drawAvatarCrop(cropCanvasRef.current, image, {
        zoom: cropZoom,
        offsetX: cropOffsetX,
        offsetY: cropOffsetY,
      });
    };
    image.src = cropDraft.objectUrl;
    return () => {
      cancelled = true;
    };
  }, [cropDraft, cropOffsetX, cropOffsetY, cropZoom]);

  React.useEffect(() => {
    return () => {
      if (cropDraft) URL.revokeObjectURL(cropDraft.objectUrl);
    };
  }, [cropDraft]);

  const isDirty =
    profile !== null &&
    (usernameDraft.trim() !== profile.username ||
      avatarUrlDraft.trim() !== (profile.avatarUrl ?? "") ||
      localeDraft !== profile.locale);

  const save = async (cloudProfile?: MacCloudProfile) => {
    if (!profile) return;
    const username = usernameDraft.trim().replace(/\s+/g, " ");
    if (!cloudProfile && !username) {
      setError(t("Username can't be empty."));
      return;
    }
    if (!cloudProfile && username.length > USERNAME_MAX) {
      setError(t("Username must be {count} characters or fewer.", { count: USERNAME_MAX }));
      return;
    }
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/account/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(cloudProfile ?? {
          username,
          avatarUrl: avatarUrlDraft.trim() || null,
          locale: localeDraft,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        profile?: Profile;
      };
      if (!res.ok || !body.profile) {
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      setProfile(body.profile);
      setUsernameDraft(body.profile.username);
      setAvatarUrlDraft(body.profile.avatarUrl ?? "");
      setLocaleDraft(body.profile.locale);
      setLocale(body.profile.locale);
      setMessage(t(cloudProfile ? "Cloud profile applied to this Mac." : "Profile saved."));
      window.dispatchEvent(new Event("agent-os:profile-updated"));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const uploadAvatar = async (file: File | null | undefined) => {
    if (!file) return;
    setUploading(true);
    setError(null);
    setMessage(null);
    try {
      const form = new FormData();
      form.set("file", file);
      const res = await fetch("/api/account/avatar", {
        method: "POST",
        body: form,
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        avatarUrl?: string;
      };
      if (!res.ok || !body.avatarUrl) {
        throw new Error(body.error ?? `HTTP ${res.status}`);
      }
      setAvatarUrlDraft(body.avatarUrl);
      await refresh();
      setMessage(t("Profile image uploaded."));
      window.dispatchEvent(new Event("agent-os:profile-updated"));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const openAvatarCrop = (file: File | null | undefined) => {
    if (!file) return;
    setError(null);
    setMessage(null);
    const objectUrl = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      setCropDraft((previous) => {
        if (previous) URL.revokeObjectURL(previous.objectUrl);
        return { file, objectUrl };
      });
      setCropZoom(1);
      setCropOffsetX(0);
      setCropOffsetY(0);
    };
    image.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      setError(t("Couldn't read that image. Try a different file."));
      if (fileInputRef.current) fileInputRef.current.value = "";
    };
    image.src = objectUrl;
  };

  const closeCrop = React.useCallback(() => {
    setCropDraft((previous) => {
      if (previous) URL.revokeObjectURL(previous.objectUrl);
      return null;
    });
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, []);

  const uploadCroppedAvatar = async () => {
    if (!cropDraft) return;
    setError(null);
    try {
      const cropped = await cropDraftToFile(cropDraft, {
        zoom: cropZoom,
        offsetX: cropOffsetX,
        offsetY: cropOffsetY,
      });
      closeCrop();
      await uploadAvatar(cropped);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  // A local edition's owner address is made up for sign-in: never show it, nor
  // a name cut from it.
  const emailName = isLocalEdition() ? undefined : profile?.email?.split("@")[0];
  const previewName = usernameDraft.trim() || emailName || t("User");
  const previewAvatar = avatarUrlDraft.trim() || null;

  return (
    <SettingsPage
      title={t("Account")}
      description={t(isLocalEdition()
        ? "Set your name, picture, language and appearance."
        : "Set the name and profile image shown in agent computer member lists, task assignees, and the sidebar account menu.")}
      actions={<SettingsRefreshButton onClick={() => void refresh()} loading={loading} disabled={isDirty || saving || uploading} />}
    >
      {isLocalEdition() && (
        <MacCloudAccount
          current={profile}
          dirty={isDirty}
          disabled={!profile || loading || isDirty || saving || uploading || !!cropDraft}
          onImport={details => void save(details)}
        />
      )}
      {error ? (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/5 p-3 text-sm">
          <span className="font-medium text-rose-700 dark:text-rose-300">
            {error}
          </span>
        </div>
      ) : null}
      {message ? (
        <div role="status" className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 text-sm text-emerald-700 dark:text-emerald-300">
          {message}
        </div>
      ) : null}

      {profile === null && loading ? (
        <Skeleton className="h-64 w-full" />
      ) : profile ? (
        <section className="overflow-hidden rounded-xl border bg-card">
          <header className="border-b bg-muted/20 px-5 py-4 text-sm font-medium">
            {t(isLocalEdition() ? "Profile on this Mac" : "Profile")}
          </header>
          <div className="grid gap-8 p-5 @xl/agent:grid-cols-[160px_minmax(0,1fr)]">
            <div className="flex flex-col items-center self-start rounded-xl bg-muted/20 px-3 py-5 text-center">
              <Avatar className="size-24">
                {previewAvatar ? (
                  <AvatarImage src={previewAvatar} alt={previewName} />
                ) : null}
                <AvatarFallback className="text-lg font-medium">
                  {initials(previewName)}
                </AvatarFallback>
              </Avatar>
              <div className="mt-3 max-w-full truncate text-sm font-medium">
                {previewName}
              </div>
              {isLocalEdition() ? null : <div className="max-w-full truncate text-xs text-muted-foreground">
                {profile.email ?? t("No email")}
              </div>}
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(event) => openAvatarCrop(event.target.files?.[0])}
              />
              <Button
                size="sm"
                variant="outline"
                className="mt-4 gap-1.5"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading}
              >
                {uploading ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Upload className="size-3.5" />
                )}
                {t("Upload image")}
              </Button>
              <p className="mt-2 text-[11px] leading-4 text-muted-foreground">
                {t("JPEG, PNG, or WebP. Max 2 MB.")}
              </p>
            </div>

            <div className="grid min-w-0 gap-6">
              <div className="flex flex-col gap-2">
                <label htmlFor="account-username" className="text-sm font-medium">
                  {t("Username")}
                </label>
                <Input
                  id="account-username"
                  value={usernameDraft}
                  onChange={(event) => setUsernameDraft(event.target.value)}
                  maxLength={USERNAME_MAX}
                  disabled={saving}
                  placeholder={emailName ?? t("Your name")}
                />
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {t(isLocalEdition() ? "Shown in the app and to your agents." : "Shown to teammates.")} {usernameDraft.length}/{USERNAME_MAX}.
                </p>
              </div>

              <div className="flex flex-col gap-2">
                <label htmlFor="account-avatar-url" className="text-sm font-medium">
                  {t("Profile image URL")}
                </label>
                <div className="flex gap-2">
                  <Input
                    id="account-avatar-url"
                    value={avatarUrlDraft}
                    onChange={(event) => setAvatarUrlDraft(event.target.value)}
                    disabled={saving || uploading}
                    placeholder="https://..."
                  />
                  <Button
                    size="icon-sm"
                    variant="outline"
                    onClick={() => setAvatarUrlDraft("")}
                    disabled={!avatarUrlDraft || saving || uploading}
                    title={t("Clear image")}
                  >
                    <X className="size-3.5" />
                  </Button>
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {t("Upload an image or paste a public image URL.")}
                </p>
              </div>

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="account-language-group"
                  className="flex items-center gap-1.5 text-sm font-medium"
                >
                  <Languages className="size-3" />
                  {t("Language")}
                </label>
                <div
                  id="account-language-group"
                  role="radiogroup"
                  aria-label={t("Interface language")}
                  data-i18n-skip
                  className={cn(
                    "grid grid-cols-3 gap-1 rounded-lg border border-input bg-muted/30 p-1 text-sm shadow-xs",
                    saving && "pointer-events-none opacity-60",
                  )}
                >
                  {SUPPORTED_LOCALES.map((option) => {
                    const active = option === localeDraft;
                    return (
                      <button
                        key={option}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        disabled={saving}
                        onClick={() => setLocaleDraft(option)}
                        className={cn(
                          "group flex h-9 items-center justify-center gap-1.5 rounded-md px-2 text-sm font-medium outline-none transition-colors",
                          "focus-visible:ring-3 focus-visible:ring-ring/40",
                          active
                            ? "bg-background text-foreground shadow-xs ring-1 ring-border"
                            : "text-muted-foreground hover:text-foreground hover:bg-background/60",
                        )}
                      >
                        <span className="truncate" lang={option}>
                          {LOCALE_LABELS[option]}
                        </span>
                        {active ? (
                          <Check className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {t("Choose the language used for app-owned UI copy.")}
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setUsernameDraft(profile.username);
                    setAvatarUrlDraft(profile.avatarUrl ?? "");
                    setLocaleDraft(profile.locale);
                    setError(null);
                    setMessage(null);
                  }}
                  disabled={!isDirty || saving}
                >
                  {t("Reset")}
                </Button>
                <Button
                  size="sm"
                  onClick={() => void save()}
                  disabled={!isDirty || saving || uploading}
                  className="gap-1.5"
                >
                  {saving ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <Save className="size-3.5" />
                  )}
                  {t("Save profile")}
                </Button>
              </div>
            </div>
          </div>
        </section>
      ) : null}

      {/* Saved on this device the moment it is picked, so it sits outside the
          profile form and its Save button (src/lib/theme.ts). */}
      <section className="overflow-hidden rounded-xl border bg-card">
        <header className="border-b bg-muted/20 px-5 py-4 text-sm font-medium">
          {t("Appearance")}
        </header>
        <div className="flex flex-col gap-1.5 p-5">
          <label htmlFor="account-theme-group" className="flex items-center gap-1.5 text-sm font-medium">
            <Palette className="size-3" />
            {t("Theme")}
          </label>
          <ThemeSegmentedControl id="account-theme-group" />
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t("System matches this device's light or dark setting. Saved on this device only.")}
          </p>
        </div>
        <FontSizeSlider />
      </section>

      <Dialog open={cropDraft !== null} onOpenChange={(open) => (!open ? closeCrop() : null)}>
        <DialogContent className="max-w-[420px]">
          <DialogHeader>
            <DialogTitle>{t("Crop profile image")}</DialogTitle>
            <DialogDescription>
              {t("Position your avatar inside the square. The uploaded image will be saved as a 512px PNG.")}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 px-5 pb-2">
            <div className="mx-auto size-64 overflow-hidden rounded-xl border bg-muted">
              <canvas
                ref={cropCanvasRef}
                width={AVATAR_CROP_SIZE}
                height={AVATAR_CROP_SIZE}
                className="size-full"
              />
            </div>
            <CropSlider
              label={t("Zoom")}
              isZoom
              min={1}
              max={3}
              step={0.01}
              value={cropZoom}
              onChange={setCropZoom}
            />
            <CropSlider
              label={t("Horizontal")}
              min={-AVATAR_CROP_SIZE / 2}
              max={AVATAR_CROP_SIZE / 2}
              step={1}
              value={cropOffsetX}
              onChange={setCropOffsetX}
            />
            <CropSlider
              label={t("Vertical")}
              min={-AVATAR_CROP_SIZE / 2}
              max={AVATAR_CROP_SIZE / 2}
              step={1}
              value={cropOffsetY}
              onChange={setCropOffsetY}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={closeCrop} disabled={uploading}>
              {t("Cancel")}
            </Button>
            <Button onClick={() => void uploadCroppedAvatar()} disabled={uploading}>
              {uploading ? <Loader2 className="size-3.5 animate-spin" /> : null}
              {t("Upload crop")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsPage>
  );
}

function FontSizeSlider() {
  const { t } = useLocale();
  const [size, setSize] = useFontSizePreference();
  const id = React.useId();
  const lastStop = FONT_SIZES.length - 1;

  return (
    <div className="mx-5 mb-5">
      <div className="flex items-baseline justify-between gap-3 text-sm font-medium">
        <label htmlFor={id} className="flex items-center gap-1.5">
          <Type className="size-3" aria-hidden />
          {t("Font size")}
        </label>
        <span className="tabular-nums" aria-hidden>{size}%</span>
      </div>
      <input
        id={id}
        type="range"
        min={0}
        max={lastStop}
        step={1}
        value={FONT_SIZES.indexOf(size)}
        onChange={(event) => setSize(FONT_SIZES[event.currentTarget.valueAsNumber])}
        list={`${id}-stops`}
        aria-valuetext={`${size}%`}
        aria-describedby={`${id}-hint`}
        className="block h-8 w-full cursor-pointer accent-primary focus-visible:outline-2 focus-visible:outline-ring"
      />
      <datalist id={`${id}-stops`}>
        {FONT_SIZES.map((percent, index) => <option key={percent} value={index} label={`${percent}%`} />)}
      </datalist>
      <div aria-hidden className="flex justify-between text-xs tabular-nums text-muted-foreground">
        <span>{FONT_SIZES[0]}%</span>
        <span>{FONT_SIZES[lastStop]}%</span>
      </div>
      <p id={`${id}-hint`} className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
        {t("100% is the default. Your choice is saved in this browser.")}
      </p>
    </div>
  );
}

function CropSlider({
  label,
  isZoom = false,
  min,
  max,
  step,
  value,
  onChange,
}: {
  label: string;
  isZoom?: boolean;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="grid gap-1.5">
      <div className="flex items-center justify-between gap-3 text-xs">
        <span className="font-medium">{label}</span>
        <span className="tabular-nums text-muted-foreground">
          {isZoom ? `${value.toFixed(2)}x` : Math.round(value)}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="w-full accent-primary"
      />
    </label>
  );
}

type CropSettings = {
  zoom: number;
  offsetX: number;
  offsetY: number;
};

async function cropDraftToFile(draft: CropDraft, settings: CropSettings): Promise<File> {
  const image = await loadImage(draft.objectUrl);
  const canvas = document.createElement("canvas");
  canvas.width = AVATAR_CROP_SIZE;
  canvas.height = AVATAR_CROP_SIZE;
  drawAvatarCrop(canvas, image, settings);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((value) => {
      if (value) resolve(value);
      else reject(new Error("Couldn't create cropped image."));
    }, "image/png");
  });
  const originalName = draft.file.name.replace(/\.[^.]+$/, "") || "avatar";
  return new File([blob], `${originalName}-cropped.png`, { type: "image/png" });
}

function drawAvatarCrop(canvas: HTMLCanvasElement, image: HTMLImageElement, settings: CropSettings) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.clearRect(0, 0, AVATAR_CROP_SIZE, AVATAR_CROP_SIZE);
  ctx.fillStyle = "hsl(0 0% 96%)";
  ctx.fillRect(0, 0, AVATAR_CROP_SIZE, AVATAR_CROP_SIZE);
  const baseScale = Math.max(
    AVATAR_CROP_SIZE / image.naturalWidth,
    AVATAR_CROP_SIZE / image.naturalHeight,
  );
  const scale = baseScale * settings.zoom;
  const drawWidth = image.naturalWidth * scale;
  const drawHeight = image.naturalHeight * scale;
  const offsetX = clampCropOffset(settings.offsetX, drawWidth);
  const offsetY = clampCropOffset(settings.offsetY, drawHeight);
  ctx.drawImage(
    image,
    (AVATAR_CROP_SIZE - drawWidth) / 2 + offsetX,
    (AVATAR_CROP_SIZE - drawHeight) / 2 + offsetY,
    drawWidth,
    drawHeight,
  );
}

function clampCropOffset(value: number, drawnSize: number): number {
  const max = Math.max(0, (drawnSize - AVATAR_CROP_SIZE) / 2);
  return Math.min(max, Math.max(-max, value));
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Couldn't load image for cropping."));
    image.src = src;
  });
}

function initials(name: string): string {
  return (
    name
      .split(" ")
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join("") || "U"
  );
}
