"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";

import { BrandMark } from "@/components/agent-art/agent-avatar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  consumeProvisionStream,
  PROVISION_STAGE_LABEL,
} from "@/lib/api/provision-stream";
import type { ProvisioningStage } from "@/lib/api/runtime-provisioning";
import { useT } from "@/lib/i18n";

const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,23}[a-z0-9])?$/;
const WORKSPACE_NAME_MAX = 64;

type SlugAvailability =
  | { status: "idle" }
  | { status: "checking"; slug: string }
  | { status: "available"; slug: string }
  | { status: "taken"; slug: string }
  | { status: "invalid"; slug: string };

/**
 * Shared "create runtime" form.
 *
 * Used both by Settings → Runtime (defensive empty state) and the
 * onboarding modal that gates the app for users without a runtime. On
 * success calls `router.refresh()` so the server-side gate in
 * `[[...slug]]/page.tsx` recomputes and the modal disappears without a
 * manual navigation.
 */
export function RuntimeCreateForm({
  className,
  onSuccess,
  onPendingChange,
  submitLabel = "Create agent computer",
  presentation = "compact",
}: {
  className?: string;
  onSuccess?: () => void;
  onPendingChange?: (pending: boolean) => void;
  submitLabel?: string;
  presentation?: "compact" | "dialog";
}) {
  const t = useT();
  const router = useRouter();
  const [workspaceName, setWorkspaceName] = React.useState("");
  const [slug, setSlug] = React.useState("");
  // Whether the user has hand-edited the slug. Until they do, the slug tracks
  // the name (transliterated where we can). Once edited it's independent, so a
  // Japanese display name like "Agent OS経理" can still get a clean ASCII slug the
  // user types (`funfo-keiri`) instead of the lossy auto-derivation (`funfo`).
  const [slugEdited, setSlugEdited] = React.useState(false);
  const [availability, setAvailability] = React.useState<SlugAvailability>({
    status: "idle",
  });
  const [pending, setPending] = React.useState(false);
  const [provisionStage, setProvisionStage] =
    React.useState<ProvisioningStage | null>(null);
  const [provisionStartedAt, setProvisionStartedAt] = React.useState<
    number | null
  >(null);
  const [error, setError] = React.useState<string | null>(null);
  const isDialogPresentation = presentation === "dialog";

  const onNameChange = React.useCallback(
    (value: string) => {
      setWorkspaceName(value);
      // Mirror the name into the slug only while the user hasn't taken it over.
      if (!slugEdited) setSlug(slugFromWorkspaceName(value));
    },
    [slugEdited],
  );
  const onSlugChange = React.useCallback((value: string) => {
    const next = normalizeSlugInput(value);
    setSlug(next);
    // Emptying the field hands control back to name-based auto-suggestion.
    setSlugEdited(next.length > 0);
  }, []);

  React.useEffect(() => {
    onPendingChange?.(pending);
  }, [onPendingChange, pending]);

  React.useEffect(() => {
    setError(null);
    const candidate = slug.trim();
    if (!candidate) {
      setAvailability({ status: "idle" });
      return;
    }
    if (!SLUG_PATTERN.test(candidate)) {
      setAvailability({ status: "invalid", slug: candidate });
      return;
    }

    const ctrl = new AbortController();
    const timer = window.setTimeout(() => {
      setAvailability({ status: "checking", slug: candidate });
      void (async () => {
        try {
          const res = await fetch(
            `/api/admin/tenants?slug=${encodeURIComponent(candidate)}`,
            { cache: "no-store", signal: ctrl.signal },
          );
          if (!res.ok) {
            setAvailability({ status: "invalid", slug: candidate });
            return;
          }
          const body = (await res.json()) as { available?: boolean };
          setAvailability({
            status: body.available ? "available" : "taken",
            slug: candidate,
          });
        } catch (err) {
          if ((err as { name?: string } | null)?.name === "AbortError") return;
          setAvailability({ status: "invalid", slug: candidate });
        }
      })();
    }, 300);

    return () => {
      ctrl.abort();
      window.clearTimeout(timer);
    };
  }, [slug]);

  const onSubmit = React.useCallback(
    async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (pending) return;
      setError(null);

      const name = workspaceName.trim().replace(/\s+/g, " ");
      if (!name) {
        setError(t("Agent computer name is required."));
        return;
      }

      const trimmedSlug = slug.trim();
      if (!SLUG_PATTERN.test(trimmedSlug)) {
        setError(
          t("Slug must be 2–24 lowercase letters, numbers, or dashes."),
        );
        return;
      }
      if (
        availability.status === "taken" &&
        availability.slug === trimmedSlug
      ) {
        setError(t("That agent computer name is already taken. Try another name."));
        return;
      }

      setPending(true);
      setProvisionStage("create-runtime");
      setProvisionStartedAt(Date.now());
      try {
        const res = await fetch("/api/admin/tenants", {
          method: "POST",
          headers: {
            Accept: "text/event-stream",
            "Content-Type": "application/json",
            "X-Funfo-Provision-Stream": "1",
          },
          body: JSON.stringify({
            slug: trimmedSlug,
            name,
          }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as {
            error?: string;
            stage?: string;
          };
          const stage = body.stage ? ` [${body.stage}]` : "";
          throw new Error(`${body.error ?? `HTTP ${res.status}`}${stage}`);
        }
        if (!res.body) {
          throw new Error("provision response was empty");
        }

        const result = await consumeProvisionStream(res.body, (stage) =>
          setProvisionStage(stage),
        );
        if (!result) {
          throw new Error(
            "provision stream ended without a result — refresh to see current state",
          );
        }
        if (!result.ok) {
          const stage = result.stage ? ` [${result.stage}]` : "";
          throw new Error(`${result.error ?? "provision failed"}${stage}`);
        }

        setWorkspaceName("");
        if (result.warning) {
          setError(t("Created with warning: {warning}", { warning: result.warning }));
        }
        onSuccess?.();
        window.dispatchEvent(new Event("agent-os:runtime-created"));
        // Re-runs the catch-all server component which recomputes the
        // tenant-membership count, so the onboarding modal disappears
        // and Settings flips to its populated state automatically.
        router.push(`/${result.tenant?.slug ?? trimmedSlug}`);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      } finally {
        setPending(false);
        setProvisionStage(null);
        setProvisionStartedAt(null);
      }
    },
    [availability, pending, workspaceName, slug, onSuccess, router, t],
  );

  if (pending) {
    return (
      <div
        className={
          className ??
          (isDialogPresentation
            ? "flex flex-col gap-4 px-5 pb-5 pt-2"
            : "flex flex-col gap-3")
        }
      >
        <ProvisionLoader stage={provisionStage} startedAt={provisionStartedAt} />
        <p className="text-center text-[11px] text-muted-foreground">
          {t("This takes about 3-5 minutes the first time. Don't refresh.")}
        </p>
      </div>
    );
  }

  return (
    <form
      onSubmit={onSubmit}
      className={
        className ??
        (isDialogPresentation
          ? "flex flex-col gap-4 px-5 pb-5 pt-2"
          : "flex flex-col gap-3")
      }
    >
      <label className="flex flex-col gap-1.5 text-xs">
        <span className="font-medium text-foreground">{t("Agent computer name")}</span>
        <Input
          name="workspaceName"
          placeholder="Acme"
          autoComplete="off"
          maxLength={WORKSPACE_NAME_MAX}
          disabled={pending}
          value={workspaceName}
          onChange={(event) => onNameChange(event.target.value)}
          className={isDialogPresentation ? "h-10 px-3 text-sm" : undefined}
        />
      </label>
      {/* Slug is its own editable field. It auto-fills from the name (so the
          common ASCII case needs no thought), but the user can override it —
          which is the only way a non-ASCII display name like "Agent OS経理" can
          get a clean slug (`funfo-keiri`) instead of the lossy derivation. */}
      <label className="flex flex-col gap-1.5 text-xs">
        <span className="font-medium text-foreground">{t("Slug")}</span>
        <Input
          name="workspaceSlug"
          placeholder="acme"
          autoComplete="off"
          maxLength={24}
          disabled={pending}
          value={slug}
          onChange={(event) => onSlugChange(event.target.value)}
          className={`font-mono ${isDialogPresentation ? "h-10 px-3 text-sm" : ""}`.trim()}
        />
        <span className="min-h-4 text-[11px] leading-4 text-muted-foreground">
          {slug ? (
            <>
              <span className="font-mono text-foreground">/{slug}</span>
              <span aria-hidden> · </span>
              {availabilityMessage(availability, t)}
            </>
          ) : (
            t("Used in URLs and the agent computer hostname. Cannot be changed after provisioning.")
          )}
        </span>
      </label>
      <Button
        type="submit"
        size="sm"
        disabled={
          pending ||
          workspaceName.trim().length === 0 ||
          slug.trim().length === 0 ||
          availability.status === "checking" ||
          availability.status === "taken" ||
          availability.status === "invalid"
        }
        className={isDialogPresentation ? "h-9 w-full gap-2" : "gap-1.5"}
      >
        <Plus className="size-3.5" />
        {t(submitLabel)}
      </Button>
      {error ? (
        <p className="text-[11px] text-rose-700 dark:text-rose-400">{error}</p>
      ) : null}
    </form>
  );
}

function availabilityMessage(
  availability: SlugAvailability,
  t: (key: string) => string,
): string {
  if (availability.status === "checking") return t("Checking agent computer name...");
  if (availability.status === "available") return t("Agent computer name is available.");
  if (availability.status === "taken") {
    return t("That agent computer name is already taken. Try another name.");
  }
  if (availability.status === "invalid") {
    return t("Slug must be 2–24 lowercase letters, numbers, or dashes.");
  }
  return t("Used in URLs and the agent computer hostname. Cannot be changed after provisioning.");
}

// Light, live sanitization for the slug input: lowercase, collapse anything
// outside [a-z0-9-] (incl. spaces) into single dashes, cap at the 24-char id
// limit. Leading/trailing dashes are left as typed — SLUG_PATTERN rejects them
// on submit and the inline availability message flags it — so editing stays
// smooth (you can type "w-" before "personal").
function normalizeSlugInput(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-{2,}/g, "-")
    .slice(0, 24);
}

function slugFromWorkspaceName(value: string): string {
  return transliterateJapaneseForSlug(value)
    .trim()
    .normalize("NFKC")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24)
    .replace(/-+$/g, "");
}

const JAPANESE_SLUG_PHRASES: Array<[RegExp, string]> = [
  [/エージェントコンピューター|えーじぇんとこんぴゅーたー/g, " agent computer "],
  [/エージェント|えーじぇんと|エイジェント/g, " agent "],
  [/ワークスペース|わーくすぺーす/g, " workspace "],
  [/ランタイム|らんたいむ/g, " runtime "],
  [/ドライブ|どらいぶ/g, " drive "],
  [/オーエス|おーえす/g, " os "],
  [/ファンフォ|ふぁんふぉ/g, " funfo "],
];

const KANA_DIGRAPH_SLUGS: Record<string, string> = {
  きゃ: "kya",
  きゅ: "kyu",
  きょ: "kyo",
  しゃ: "sha",
  しゅ: "shu",
  しょ: "sho",
  ちゃ: "cha",
  ちゅ: "chu",
  ちょ: "cho",
  にゃ: "nya",
  にゅ: "nyu",
  にょ: "nyo",
  ひゃ: "hya",
  ひゅ: "hyu",
  ひょ: "hyo",
  みゃ: "mya",
  みゅ: "myu",
  みょ: "myo",
  りゃ: "rya",
  りゅ: "ryu",
  りょ: "ryo",
  ぎゃ: "gya",
  ぎゅ: "gyu",
  ぎょ: "gyo",
  じゃ: "ja",
  じゅ: "ju",
  じょ: "jo",
  びゃ: "bya",
  びゅ: "byu",
  びょ: "byo",
  ぴゃ: "pya",
  ぴゅ: "pyu",
  ぴょ: "pyo",
  ふぁ: "fa",
  ふぃ: "fi",
  ふぇ: "fe",
  ふぉ: "fo",
  うぃ: "wi",
  うぇ: "we",
  うぉ: "wo",
  しぇ: "she",
  じぇ: "je",
  ちぇ: "che",
  てぃ: "ti",
  でぃ: "di",
  キャ: "kya",
  キュ: "kyu",
  キョ: "kyo",
  シャ: "sha",
  シュ: "shu",
  ショ: "sho",
  チャ: "cha",
  チュ: "chu",
  チョ: "cho",
  ニャ: "nya",
  ニュ: "nyu",
  ニョ: "nyo",
  ヒャ: "hya",
  ヒュ: "hyu",
  ヒョ: "hyo",
  ミャ: "mya",
  ミュ: "myu",
  ミョ: "myo",
  リャ: "rya",
  リュ: "ryu",
  リョ: "ryo",
  ギャ: "gya",
  ギュ: "gyu",
  ギョ: "gyo",
  ジャ: "ja",
  ジュ: "ju",
  ジョ: "jo",
  ビャ: "bya",
  ビュ: "byu",
  ビョ: "byo",
  ピャ: "pya",
  ピュ: "pyu",
  ピョ: "pyo",
  ファ: "fa",
  フィ: "fi",
  フェ: "fe",
  フォ: "fo",
  ウィ: "wi",
  ウェ: "we",
  ウォ: "wo",
  シェ: "she",
  ジェ: "je",
  チェ: "che",
  ティ: "ti",
  ディ: "di",
};

const KANA_SLUGS: Record<string, string> = {
  あ: "a",
  い: "i",
  う: "u",
  え: "e",
  お: "o",
  か: "ka",
  き: "ki",
  く: "ku",
  け: "ke",
  こ: "ko",
  さ: "sa",
  し: "shi",
  す: "su",
  せ: "se",
  そ: "so",
  た: "ta",
  ち: "chi",
  つ: "tsu",
  て: "te",
  と: "to",
  な: "na",
  に: "ni",
  ぬ: "nu",
  ね: "ne",
  の: "no",
  は: "ha",
  ひ: "hi",
  ふ: "fu",
  へ: "he",
  ほ: "ho",
  ま: "ma",
  み: "mi",
  む: "mu",
  め: "me",
  も: "mo",
  や: "ya",
  ゆ: "yu",
  よ: "yo",
  ら: "ra",
  り: "ri",
  る: "ru",
  れ: "re",
  ろ: "ro",
  わ: "wa",
  を: "wo",
  ん: "n",
  が: "ga",
  ぎ: "gi",
  ぐ: "gu",
  げ: "ge",
  ご: "go",
  ざ: "za",
  じ: "ji",
  ず: "zu",
  ぜ: "ze",
  ぞ: "zo",
  だ: "da",
  ぢ: "ji",
  づ: "zu",
  で: "de",
  ど: "do",
  ば: "ba",
  び: "bi",
  ぶ: "bu",
  べ: "be",
  ぼ: "bo",
  ぱ: "pa",
  ぴ: "pi",
  ぷ: "pu",
  ぺ: "pe",
  ぽ: "po",
  ゔ: "vu",
  ア: "a",
  イ: "i",
  ウ: "u",
  エ: "e",
  オ: "o",
  カ: "ka",
  キ: "ki",
  ク: "ku",
  ケ: "ke",
  コ: "ko",
  サ: "sa",
  シ: "shi",
  ス: "su",
  セ: "se",
  ソ: "so",
  タ: "ta",
  チ: "chi",
  ツ: "tsu",
  テ: "te",
  ト: "to",
  ナ: "na",
  ニ: "ni",
  ヌ: "nu",
  ネ: "ne",
  ノ: "no",
  ハ: "ha",
  ヒ: "hi",
  フ: "fu",
  ヘ: "he",
  ホ: "ho",
  マ: "ma",
  ミ: "mi",
  ム: "mu",
  メ: "me",
  モ: "mo",
  ヤ: "ya",
  ユ: "yu",
  ヨ: "yo",
  ラ: "ra",
  リ: "ri",
  ル: "ru",
  レ: "re",
  ロ: "ro",
  ワ: "wa",
  ヲ: "wo",
  ン: "n",
  ガ: "ga",
  ギ: "gi",
  グ: "gu",
  ゲ: "ge",
  ゴ: "go",
  ザ: "za",
  ジ: "ji",
  ズ: "zu",
  ゼ: "ze",
  ゾ: "zo",
  ダ: "da",
  ヂ: "ji",
  ヅ: "zu",
  デ: "de",
  ド: "do",
  バ: "ba",
  ビ: "bi",
  ブ: "bu",
  ベ: "be",
  ボ: "bo",
  パ: "pa",
  ピ: "pi",
  プ: "pu",
  ペ: "pe",
  ポ: "po",
  ヴ: "vu",
};

function transliterateJapaneseForSlug(value: string): string {
  let text = value.normalize("NFKC");
  for (const [pattern, replacement] of JAPANESE_SLUG_PHRASES) {
    text = text.replace(pattern, replacement);
  }

  let output = "";
  for (let i = 0; i < text.length; i += 1) {
    const pair = text.slice(i, i + 2);
    if (KANA_DIGRAPH_SLUGS[pair]) {
      output += KANA_DIGRAPH_SLUGS[pair];
      i += 1;
      continue;
    }

    const char = text[i]!;
    if (char === "ー") {
      output += "-";
      continue;
    }
    if (char === "っ" || char === "ッ") continue;
    output += KANA_SLUGS[char] ?? char;
  }
  return output;
}

function formatElapsed(ms: number): string {
  if (ms < 1000) return "0:00";
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

/**
 * The whole "provisioning is running" panel: the Agent OS mark bobbing over a
 * breathing halo, the current stage, how long it has been going, and an
 * indeterminate bar.
 *
 * Every provisioning surface renders this one component — the create-workspace
 * dialog, the post-destroy "Create agent computer" empty state, and the missing-service
 * recovery panel — so the stage label and the elapsed counter can't drift apart
 * between them.
 *
 * The elapsed counter is cosmetic but load-bearing for trust: provisioning holds
 * a single stage for minutes at a time, and a number that keeps moving is the
 * difference between "still working" and "frozen, and I should refresh" (which
 * kills the stream and loses the result).
 */
export function ProvisionLoader({
  stage = null,
  startedAt = null,
}: {
  stage?: ProvisioningStage | null;
  /** `Date.now()` when provisioning started — drives the elapsed counter. */
  startedAt?: number | null;
}) {
  const t = useT();
  // Tick once a second so the elapsed label re-renders. Nothing here reads
  // absolute time outside the render, so React's identical-state bail-out is
  // fine.
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    if (startedAt == null) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [startedAt]);

  const elapsed = startedAt != null ? formatElapsed(now - startedAt) : null;

  return (
    <div className="flex flex-col items-center gap-4 py-4">
      {/* The Agent OS mark, gently bobbing over a halo that breathes on a slower
          cycle — an idle "still working" cue for a wait measured in minutes.
          Two out-of-phase loops read as alive where a single one reads as a
          spinner. Decorative: the stage line below carries the status. */}
      <div className="relative flex h-24 w-full items-center justify-center">
        <span
          aria-hidden
          className="absolute size-20 animate-agent-os-mark-halo rounded-full bg-primary/15 blur-2xl"
        />
        <BrandMark
          px={64}
          title=""
          className="relative size-16 animate-agent-os-agent-bob"
        />
      </div>

      {/* Status copy. min-h prevents layout jitter when the text wraps. */}
      <div className="flex flex-col items-center gap-1">
        <p
          className="min-h-[2.5rem] text-center text-sm font-medium text-foreground"
          aria-live="polite"
        >
          {stage ? t(PROVISION_STAGE_LABEL[stage]) : t("Starting…")}
        </p>
        {elapsed ? (
          <p className="font-mono text-[11px] text-muted-foreground">{elapsed}</p>
        ) : null}
      </div>

      {/* Indeterminate progress bar — a 33%-wide pill sweeping across. */}
      <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-muted">
        <span
          aria-hidden
          className="agent-os-progress-fill absolute inset-y-0 left-0 w-1/3 animate-progress-sweep rounded-full"
        />
      </div>
    </div>
  );
}
