"use client";

import { Bot, ChevronDown, Eye, Loader2, TriangleAlert } from "lucide-react";
import * as React from "react";

import { MemberOAuthConnectionCard } from "@/components/chat/member-oauth-card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useWorkspaceFileRef } from "@/components/chat/workspace-file-ref-context";
import { useT } from "@/lib/i18n";
import { onOAuthPopupResult } from "@/lib/oauth/popup-result";
import {
  TIKTOK_BRANDED_CONTENT_URL,
  TIKTOK_MAX_CAPTION_UNITS,
  TIKTOK_MUSIC_USAGE_URL,
  TIKTOK_PRIVACY_LABELS,
  emptyTiktokPostForm,
  settingsFromForm,
  tiktokCommercialLabel,
  tiktokConsentKind,
  tiktokFormProblem,
  type TiktokCreatorOptions,
  type TiktokFormProblem,
  type TiktokPostForm,
} from "@/lib/tiktok/post-settings";
import { cn } from "@/lib/utils";

/**
 * What the independent posting button needs from this form: whether the
 * post can go, and the step that saves the person's choices first.
 */
export type TiktokPostingAction = {
  canSubmit: boolean;
  /** Saves the choices; throws with a message when it can't. */
  submit: () => Promise<void>;
};

type ApiFetch = (input: string, init?: RequestInit) => Promise<Response>;

/**
 * A translated sentence with `{name}` slots filled by links. The sentence is
 * translated whole, so each language keeps its own word order.
 */
function withLinks(template: string, slots: Record<string, React.ReactNode>): React.ReactNode[] {
  return template.split(/(\{\w+\})/).map((part, index) => {
    const name = /^\{(\w+)\}$/.exec(part)?.[1];
    return <React.Fragment key={index}>{name && name in slots ? slots[name] : part}</React.Fragment>;
  });
}

const PROBLEM_TEXT: Record<TiktokFormProblem, string> = {
  "choose-privacy": "Choose who can see this post.",
  "privacy-unavailable": "TikTok doesn't offer that choice for this account right now. Choose another.",
  "choose-commercial": "You need to indicate if your content promotes yourself, a third party, or both.",
  "branded-private": "Branded content visibility cannot be set to private.",
  "caption-too-long": "The caption is too long for TikTok.",
};

/**
 * What the person has chosen so far on each open posting screen, kept outside
 * the component: the transcript is virtualized, so a card scrolled out of view
 * is unmounted and built again when it comes back, and a form kept in
 * component state would return empty. Account options are fetched on each
 * mount. A reload clears the draft.
 */
const cardDrafts = new Map<string, TiktokPostForm>();
const MAX_CARD_DRAFTS = 50;

function rememberCardDraft(formId: string, draft: TiktokPostForm): void {
  cardDrafts.delete(formId);
  cardDrafts.set(formId, draft);
  while (cardDrafts.size > MAX_CARD_DRAFTS) cardDrafts.delete(cardDrafts.keys().next().value as string);
}

/**
 * The body of the approval card for `tiktok_post`: TikTok's posting screen.
 *
 * TikTok's Content Sharing Guidelines decide what is on it and how it starts
 * (src/lib/tiktok/post-settings.ts has the rules): the account's name fetched
 * fresh from TikTok, the caption the person can edit, "who can see this" with
 * nothing selected, comments / Duet / Stitch all off until they turn them on,
 * the commercial content disclosure, and the consent sentence. The agent
 * supplied only the video and a draft caption.
 */
export function TiktokPostingForm({
  formId,
  args,
  apiFetch,
  onGate,
  onStatus,
  videoPreview,
  postButton,
}: {
  formId: string;
  args: { video: string; caption: string; aiGenerated: boolean };
  apiFetch: ApiFetch;
  onGate: (gate: TiktokPostingAction | null) => void;
  onStatus: (status: string) => void;
  videoPreview: React.ReactNode;
  postButton: React.ReactNode;
}) {
  const t = useT();
  const fileRef = useWorkspaceFileRef();
  const [creator, setCreator] = React.useState<TiktokCreatorOptions | null>(null);
  // `signIn`: the agent's TikTok sign-in is the problem, which waiting doesn't fix.
  const [loadError, setLoadError] = React.useState<{ message: string; signIn: boolean } | null>(null);
  const [form, setForm] = React.useState<TiktokPostForm>(() => cardDrafts.get(formId) ?? emptyTiktokPostForm(args.caption));
  const [loadAttempt, setLoadAttempt] = React.useState(0);

  React.useEffect(() => {
    if (!loadError?.signIn) return;
    const retry = () => {
      // Reconnecting can select a different account. Keep the caption, but
      // require fresh audience and interaction choices for that account.
      setForm(current => emptyTiktokPostForm(current.caption));
      setLoadAttempt(attempt => attempt + 1);
    };
    const stop = onOAuthPopupResult("agent-os:tiktok-oauth", (result) => {
      if (result.sameOrigin && result.ok) retry();
    });
    window.addEventListener("focus", retry);
    return () => {
      stop();
      window.removeEventListener("focus", retry);
    };
  }, [loadError?.signIn]);

  React.useEffect(() => {
    rememberCardDraft(formId, form);
  }, [formId, form]);

  // TikTok wants the account's options asked when the screen is shown, not
  // when the agent drafted the post.
  React.useEffect(() => {
    let cancelled = false;
    setCreator(null);
    setLoadError(null);
    (async () => {
      try {
        const res = await apiFetch(`/api/tiktok/posts/${encodeURIComponent(formId)}`, { cache: "no-store" });
        const body = (await res.json().catch(() => null)) as { creator?: TiktokCreatorOptions; error?: string; status?: string } | null;
        if (cancelled) return;
        if (res.ok && body?.status && body.status !== "ready") {
          cardDrafts.delete(formId);
          onStatus(body.status);
          return;
        }
        if (res.status === 410 || res.status === 404 || res.status === 403) {
          onStatus("unavailable");
          return;
        }
        if (!res.ok || !body?.creator) {
          // Stale options can't be approved on: without a fresh answer there is no form.
          setCreator(null);
          setLoadError({ message: body?.error || `HTTP ${res.status}`, signIn: res.status === 409 });
          return;
        }
        setCreator(body.creator);
      } catch (error) {
        if (cancelled) return;
        setCreator(null);
        setLoadError({ message: error instanceof Error ? error.message : String(error), signIn: false });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [apiFetch, formId, loadAttempt, onStatus]);

  const problem = creator ? tiktokFormProblem(form, creator) : null;
  const settings = creator ? settingsFromForm(form, creator) : null;

  // The gate only changes when "can this be submitted" changes; what gets
  // saved is read at submit time, so typing in the caption doesn't re-arm it.
  const canSubmit = Boolean(settings);
  const latest = React.useRef({ formId, settings, apiFetch });
  React.useLayoutEffect(() => {
    latest.current = { formId, settings, apiFetch };
  }, [formId, settings, apiFetch]);
  React.useEffect(() => {
    if (!canSubmit) {
      onGate(null);
      return;
    }
    onGate({
      canSubmit: true,
      submit: async () => {
        const now = latest.current;
        if (!now.formId || !now.settings) throw new Error("Choose who can see this post.");
        const res = await now.apiFetch(`/api/tiktok/posts/${encodeURIComponent(now.formId)}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ formId: now.formId, settings: now.settings }),
        });
        if (res.ok) cardDrafts.delete(now.formId);
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error || `HTTP ${res.status}`);
        }
      },
    });
  }, [canSubmit, onGate]);
  React.useEffect(() => () => onGate(null), [onGate]);

  const set = <K extends keyof TiktokPostForm>(key: K, value: TiktokPostForm[K]) => setForm((current) => ({ ...current, [key]: value }));

  if (loadError) {
    // TikTok's rule: if the account can't post now, stop and say to try later.
    return (
      <div className="space-y-3">
        <p role="alert" className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-3 text-sm leading-6">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
          <span>
            {loadError.signIn ? (
              t("Reconnect TikTok to continue. Your caption stays here; nothing has been posted.")
            ) : (
              <>
                {t("TikTok can't take a post for this account right now. Try again later.")}{" "}
                <span className="opacity-80">({loadError.message})</span>
              </>
            )}
          </span>
        </p>
        {loadError.signIn ? (fileRef?.agentSlug ? (
          <MemberOAuthConnectionCard provider="tiktok" agentSlug={fileRef.agentSlug} variant="reconnect" />
        ) : <p className="text-sm text-muted-foreground">{t("Reconnect TikTok on the agent's page, then return to this post.")}</p>) : null}
      </div>
    );
  }

  if (!creator) {
    return (
      <p role="status" className="flex items-center justify-center gap-2 rounded-xl bg-muted/40 px-3 py-8 text-sm text-muted-foreground">
        <Loader2 aria-hidden="true" className="size-4 animate-spin" /> {t("Asking TikTok what this account can post...")}
      </p>
    );
  }

  const label = tiktokCommercialLabel(form);
  const consent = tiktokConsentKind(form);
  const captionTooLong = form.caption.length > TIKTOK_MAX_CAPTION_UNITS;
  const audienceProblem = problem === "privacy-unavailable" || problem === "branded-private" ? problem : null;
  const interaction = (key: "allowComment" | "allowDuet" | "allowStitch", text: string, off: boolean) => (
    <label className={cn(
      "flex min-h-11 items-center justify-between gap-3 px-3 text-sm",
      off ? "cursor-not-allowed bg-muted/40 text-muted-foreground" : "cursor-pointer hover:bg-muted/40",
    )}>
      {t(text)}
      <input
        type="checkbox"
        className="size-4 shrink-0 cursor-inherit accent-foreground focus-visible:outline-2 focus-visible:outline-offset-2"
        checked={!off && form[key]}
        disabled={off}
        onChange={(event) => set(key, event.target.checked)}
      />
    </label>
  );
  const link = (href: string, text: string) => (
    <a href={href} target="_blank" rel="noreferrer" className="underline underline-offset-2">
      {t(text)}
    </a>
  );

  return (
    <div className="@container">
      <div className="grid min-w-0 gap-5 @[540px]:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] @[540px]:gap-x-6">
        {/* The two headings share a grid row when a long account name wraps. */}
        <figure className="flex min-w-0 flex-col gap-2 @[540px]:row-span-2 @[540px]:grid @[540px]:grid-rows-subgrid">
          <figcaption className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-sm">
            <span className="text-muted-foreground">{t("Post to TikTok as")}</span>
            <span className="break-all font-semibold">
              {creator.username && (!creator.nickname || creator.nickname === creator.username) ? `@${creator.username}` : creator.nickname}
            </span>
            {creator.username && creator.nickname && creator.nickname !== creator.username && (
              <span className="break-all text-muted-foreground">@{creator.username}</span>
            )}
          </figcaption>
          <div className="space-y-2">
            {videoPreview}
            {args.aiGenerated && (
              <p className="flex items-start gap-1.5 text-xs leading-5 text-muted-foreground">
                <Bot aria-hidden="true" className="mt-0.5 size-4 shrink-0" /> {t("TikTok will label it AI-generated")}
              </p>
            )}
          </div>
        </figure>

        <div className="flex min-w-0 flex-col gap-2 @[540px]:row-span-2 @[540px]:grid @[540px]:grid-rows-subgrid">
          <label className="self-start text-sm font-semibold @[540px]:self-end" htmlFor={`tiktok-caption-${formId}`}>{t("Caption")}</label>
          <div className={cn(
            "flex flex-1 flex-col rounded-xl border bg-background focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/30",
            captionTooLong && "border-destructive",
          )}>
            <textarea
              rows={6}
              id={`tiktok-caption-${formId}`}
              aria-invalid={captionTooLong || undefined}
              aria-describedby={`tiktok-caption-count-${formId}`}
              className="min-h-36 w-full resize-y rounded-t-xl bg-transparent px-3.5 pt-3 text-base leading-6 outline-none sm:text-sm @[540px]:flex-1 @[540px]:resize-none"
              value={form.caption}
              onChange={(event) => set("caption", event.target.value)}
            />
            <div id={`tiktok-caption-count-${formId}`} className={cn("flex flex-wrap items-baseline justify-end gap-x-2 px-3.5 py-2 text-xs text-muted-foreground", captionTooLong && "text-destructive")}>
              {captionTooLong && <span role="status" className="mr-auto">{t(PROBLEM_TEXT["caption-too-long"])}</span>}
              <span className="tabular-nums">{form.caption.length} / {TIKTOK_MAX_CAPTION_UNITS}</span>
            </div>
          </div>
        </div>

        <div className="min-w-0 space-y-2 @[540px]:col-start-2 @[540px]:row-start-3">
          <label id={`tiktok-privacy-label-${formId}`} htmlFor={`tiktok-privacy-${formId}`} className="block text-sm font-semibold">
            {t("Who can see this post")}
          </label>
          <DropdownMenu>
            <DropdownMenuTrigger render={
              <button
                type="button"
                id={`tiktok-privacy-${formId}`}
                aria-labelledby={`tiktok-privacy-label-${formId} tiktok-privacy-${formId}`}
                aria-describedby={!form.privacyLevel || audienceProblem ? `tiktok-audience-hint-${formId}` : undefined}
                className={cn(
                  "flex min-h-11 w-full items-center gap-3 rounded-xl border bg-background px-3 text-left text-base outline-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring data-popup-open:bg-muted/40 sm:text-sm",
                  audienceProblem && "border-destructive",
                )}
              >
                <Eye aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                <span className={cn("flex-1", !form.privacyLevel && "text-muted-foreground")}>
                  {/* No default: TikTok requires the person to choose. */}
                  {form.privacyLevel ? t(TIKTOK_PRIVACY_LABELS[form.privacyLevel]) : t("Choose...")}
                </span>
                <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              </button>
            } />
            <DropdownMenuContent align="start">
              <DropdownMenuRadioGroup value={form.privacyLevel} onValueChange={(value) => set("privacyLevel", value as TiktokPostForm["privacyLevel"])}>
                {creator.privacyOptions.map((level) => {
                  // Shown, not on hover: a disabled menu item gets no pointer events.
                  const blocked = level === "SELF_ONLY" && form.commercial && form.brandedContent;
                  return (
                    <DropdownMenuRadioItem key={level} value={level} disabled={blocked} className="min-h-10 py-2">
                      <span className="min-w-0">
                        {t(TIKTOK_PRIVACY_LABELS[level])}
                        {blocked ? <span className="mt-0.5 block text-xs leading-5">{t(PROBLEM_TEXT["branded-private"])}</span> : null}
                      </span>
                    </DropdownMenuRadioItem>
                  );
                })}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          {(!form.privacyLevel || audienceProblem) && (
            <p id={`tiktok-audience-hint-${formId}`} role={audienceProblem ? "status" : undefined}
              className={cn("text-xs leading-5 text-muted-foreground", audienceProblem && "text-destructive")}>
              {t(audienceProblem ? PROBLEM_TEXT[audienceProblem] : "Choose an audience to continue.")}
            </p>
          )}
        </div>

        <fieldset className="min-w-0 self-start @[540px]:col-start-1 @[540px]:row-span-2 @[540px]:row-start-3">
          <legend className="mb-2 text-sm font-semibold">{t("Allow people to")}</legend>
          <div className="divide-y overflow-hidden rounded-xl border bg-background">
            {interaction("allowComment", "Comment", creator.commentDisabled)}
            {interaction("allowDuet", "Duet", creator.duetDisabled)}
            {interaction("allowStitch", "Stitch", creator.stitchDisabled)}
          </div>
          {creator.commentDisabled || creator.duetDisabled || creator.stitchDisabled ? <p className="mt-2 text-xs leading-5 text-muted-foreground">{t("Unavailable options are turned off in this TikTok account's settings.")}</p> : null}
        </fieldset>

        <div className="self-start space-y-3 rounded-xl bg-muted/50 p-3.5 @[540px]:col-start-2 @[540px]:row-start-4">
          <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-sm">
            <span>
              <span className="font-medium">{t("Disclose commercial content")}</span>
              <span className="mt-1 block text-xs leading-5 text-muted-foreground">{t("Turn on if this post promotes you, a brand, a product or a service.")}</span>
            </span>
            <span className="relative flex h-6 w-10 shrink-0 items-center">
              <input
                type="checkbox"
                role="switch"
                className="peer absolute inset-0 z-10 size-full cursor-pointer opacity-0"
                checked={form.commercial}
                onChange={(event) => set("commercial", event.target.checked)}
              />
              <span aria-hidden="true" className="pointer-events-none h-6 w-10 rounded-full bg-muted-foreground/30 transition-colors peer-checked:bg-primary peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-2" />
              <span aria-hidden="true" className="pointer-events-none absolute left-0.5 size-5 rounded-full bg-white shadow-sm transition-transform peer-checked:translate-x-4" />
            </span>
          </label>
          {form.commercial ? (
            <div className="space-y-3 border-t pt-3">
              <label className="flex min-h-11 cursor-pointer items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 shrink-0 accent-foreground"
                  checked={form.yourBrand}
                  onChange={(event) => set("yourBrand", event.target.checked)}
                />
                <span>
                  {t("Your brand")}
                  <span className="mt-1 block text-xs leading-5 text-muted-foreground">{t("You are promoting yourself or your own business.")}</span>
                </span>
              </label>
              <label className="flex min-h-11 cursor-pointer items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 shrink-0 accent-foreground"
                  checked={form.brandedContent}
                  onChange={(event) => set("brandedContent", event.target.checked)}
                />
                <span>
                  {t("Branded content")}
                  <span className="mt-1 block text-xs leading-5 text-muted-foreground">{t("You are promoting another brand or a third party.")}</span>
                </span>
              </label>
              {label ? (
                <p className="text-xs leading-5 text-muted-foreground">
                  {label === "Paid partnership"
                    ? t("Your video will be labeled as 'Paid partnership'.")
                    : t("Your video will be labeled as 'Promotional content'.")}
                </p>
              ) : null}
            </div>
          ) : null}
          {problem === "choose-commercial" && <p role="status" className="text-xs leading-5 text-destructive">{t(PROBLEM_TEXT[problem])}</p>}
        </div>
      </div>

      <footer className="mt-5 space-y-2 border-t pt-4">
        <p className="text-xs leading-5">
          {withLinks(
            consent === "branded"
              ? t("By posting, you agree to TikTok's {branded} and {music}.")
              : t("By posting, you agree to TikTok's {music}."),
            {
              music: link(TIKTOK_MUSIC_USAGE_URL, "Music Usage Confirmation"),
              branded: link(TIKTOK_BRANDED_CONTENT_URL, "Branded Content Policy"),
            },
          )}
        </p>
        <div className="flex flex-col gap-3 @[540px]:flex-row @[540px]:items-center @[540px]:justify-between">
          <p className="text-xs leading-5 text-muted-foreground">
            {t("Nothing is sent to TikTok until you approve. After that it may take a few minutes for the video to be processed and show on the profile.")}
          </p>
          {postButton}
        </div>
      </footer>
    </div>
  );
}
