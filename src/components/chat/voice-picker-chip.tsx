"use client";

import { Tabs } from "@base-ui/react/tabs";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { AudioLines, Check, ChevronDown, CircleHelp, Loader2, Pause, Play, RotateCcw, Search } from "lucide-react";
import Image from "next/image";
import * as React from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useLocale } from "@/lib/i18n";
import { useWorkspaceJsonFetcher } from "@/lib/query/use-workspace-query";
import { cn } from "@/lib/utils";
import {
  agentVoicesScripts,
  parseVoicePick,
  PICKER_LANGUAGES,
  pickerLanguageForLocale,
  voicePickStorageKey,
  type AddVoiceResponse,
  type PickerVoice,
  type VoiceFailureReason,
  type VoicePick,
  type VoicesResponse,
} from "@/lib/voices/voice-choice";

/**
 * The voice an agent that voices scripts (Voice Kai) uses for this person.
 *
 * The pick is the PERSON's, per agent, remembered in the browser like the
 * coding CLI pick, and sent with each message as `voice: { id, name }`. The
 * agent computer's `voice_generate` voices with it whenever a call names no
 * voice (docs/voice.md → "The voice picker"). An agent without
 * `voice_generate` has no picker (`enabled` is false) and sends nothing.
 */
export function useVoicePick(agent: { slug: string; tool_names?: readonly string[] | null } | null | undefined): {
  enabled: boolean;
  pick: VoicePick | null;
  setPick: (next: VoicePick | null) => void;
  /** The `voice` field of the chat request, or undefined when there is nothing to send. */
  requestRef: React.RefObject<VoicePick | undefined>;
} {
  const workspaceSlug = useWorkspaceSlug();
  const tools = agent?.tool_names?.join(" ") ?? "";
  const enabled = React.useMemo(() => agentVoicesScripts({ tool_names: tools.split(" ") }), [tools]);
  const storageKey = enabled && agent ? voicePickStorageKey(workspaceSlug, agent.slug) : null;
  const [pick, setStored] = React.useState<VoicePick | null>(null);

  // Browser storage is read after mount: the server render has no access to
  // it, and a private window may refuse it.
  React.useEffect(() => {
    if (!storageKey) {
      setStored(null);
      return;
    }
    try {
      const raw = window.localStorage.getItem(storageKey);
      setStored(raw ? parseVoicePick(JSON.parse(raw)) : null);
    } catch {
      setStored(null);
    }
  }, [storageKey]);

  const setPick = React.useCallback(
    (next: VoicePick | null) => {
      setStored(next);
      if (!storageKey) return;
      try {
        if (next) window.localStorage.setItem(storageKey, JSON.stringify(next));
        else window.localStorage.removeItem(storageKey);
      } catch {
        // The pick still applies to this page.
      }
    },
    [storageKey],
  );

  // Send paths are long-lived callbacks; they read the current pick here
  // instead of being rebuilt on every change.
  const requestRef = React.useRef<VoicePick | undefined>(undefined);
  React.useLayoutEffect(() => {
    requestRef.current = enabled && pick ? pick : undefined;
  }, [enabled, pick]);

  return { enabled, pick, setPick, requestRef };
}

type Source = "account" | "library";
const VOICE_TYPES = [
  { code: "", label: "Any voice" },
  { code: "female", label: "female" },
  { code: "male", label: "male" },
  { code: "neutral", label: "neutral" },
] as const;

function VoiceLibraryFilter({ label, value, options, onChange, disabled }: {
  label: string;
  value: string;
  options: readonly { code: string; label: string }[];
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const { t } = useLocale();
  const selected = options.find((option) => option.code === value);
  const selectedLabel = selected ? t(selected.label) : value;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={disabled}
        aria-label={`${label}: ${selectedLabel}`}
        render={<Button type="button" variant="outline" className="h-8 min-w-0 flex-1 justify-between text-xs font-normal" />}
      >
        <span className="truncate">{selectedLabel}</span>
        <ChevronDown aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent aria-label={label}>
        <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
          {options.map((option) => (
            <DropdownMenuRadioItem key={option.code} value={option.code} closeOnClick className="py-1.5 text-xs">
              {t(option.label)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const STATE_MESSAGES = {
  "no-key": "This agent computer has no ElevenLabs key yet. Its owner adds one under Settings → Keychain → ElevenLabs.",
  "not-approved": "This agent isn't allowed to use the agent computer's ElevenLabs key. An owner or admin can allow it under Settings → Keychain.",
  asleep: "The agent computer is starting. Try again in a moment.",
  "update-computer": "Update the agent computer to choose voices here (Settings → Overview).",
  unavailable: "Couldn't load voices. Try again.",
} as const;

const FAILURE_MESSAGES: Record<VoiceFailureReason, string> = {
  key: "ElevenLabs refused the agent computer's key. Its owner can check it under Settings → Keychain.",
  credits: "The ElevenLabs account is out of credits.",
  plan: "The ElevenLabs plan doesn't include this voice. Free plans can't use Voice Library voices.",
  busy: "ElevenLabs is busy. Try again in a moment.",
  "not-found": "ElevenLabs no longer has this voice.",
  invalid: "ElevenLabs couldn't take this request.",
  unreachable: "Couldn't reach ElevenLabs. Try again.",
  other: "ElevenLabs couldn't answer. Try again.",
};

// ElevenLabs' labels that have a translation; anything else (an accent, a
// label a voice's owner wrote) shows as ElevenLabs gives it.
const TRAIT_LABELS: Record<string, string> = {
  female: "female",
  male: "male",
  neutral: "neutral",
  young: "young",
  middle_aged: "middle-aged",
  "middle aged": "middle-aged",
  old: "older",
  narrative_story: "narration",
  conversational: "conversational",
  informative_educational: "informative",
  social_media: "social media",
  entertainment_tv: "entertainment",
  advertisement: "advertising",
  characters_animation: "characters",
};

/** The short description under a voice's name: what it sounds like and what it's for. */
function voiceTraits(voice: PickerVoice, t: (key: string) => string): string {
  return [voice.gender, voice.age, voice.accent, voice.use_case]
    .filter((part): part is string => Boolean(part))
    .map((part) => {
      const known = TRAIT_LABELS[part.toLowerCase()];
      return known ? t(known) : part.replace(/_/g, " ");
    })
    .join(" · ");
}

function ElevenLabsHelp() {
  const { t } = useLocale();
  return (
    <Popover>
      <PopoverTrigger
        type="button"
        aria-label={t("About ElevenLabs voices")}
        className="ml-auto inline-flex h-7 shrink-0 items-center gap-1 rounded-md px-1 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 [@media(pointer:coarse)]:h-11"
      >
        <Image src="/logo/elevenlabs.svg" alt="" width={16} height={16} />
        ElevenLabs
        <CircleHelp aria-hidden="true" className="size-3.5" />
      </PopoverTrigger>
      <PopoverContent align="end" side="bottom" aria-label={t("About ElevenLabs voices")} className="w-64 max-w-[calc(100vw-2rem)] text-xs leading-relaxed">
        {t("Picking a library voice adds it to the ElevenLabs account. Samples are ElevenLabs' own previews; voicing is billed to that account.")}
      </PopoverContent>
    </Popover>
  );
}

// Provider names often include a tagline, e.g. "Haru - Calm & Friendly Japanese Female".
function voiceLabel(name: string) {
  const [title, ...detail] = name.split(/\s+[-–—]\s+/u);
  return { title, subtitle: detail.join(" – ") };
}

type SampleVoice = Pick<PickerVoice, "voice_id" | "name" | "preview_url">;

type VoicePickerProps = {
  agentSlug: string;
  pick: VoicePick | null;
  onChange: (next: VoicePick | null) => void;
  disabled?: boolean;
};

/** Ongoing chats keep the voice control beside Send. */
export function VoicePickerChip(props: VoicePickerProps) {
  return <VoicePicker {...props} />;
}

/** The welcome screen exposes the same voice browser above the composer. */
export function VoicePickerSetup(props: VoicePickerProps) {
  return <VoicePicker {...props} inline />;
}

function VoicePicker({ agentSlug, pick, onChange, disabled, inline = false }: VoicePickerProps & { inline?: boolean }) {
  const { locale, t } = useLocale();
  const workspace = useWorkspaceSlug();
  const fetchJson = useWorkspaceJsonFetcher();
  const api = useWorkspaceApi();
  const queryClient = useQueryClient();
  const headingId = React.useId();
  const [expanded, setExpanded] = React.useState(false);
  const showingSummary = Boolean(inline && pick && !expanded);
  const open = inline || expanded;
  const changeButton = React.useRef<HTMLButtonElement>(null);
  const searchInput = React.useRef<HTMLInputElement>(null);
  const [lastChosen, setLastChosen] = React.useState<PickerVoice | null>(null);
  const [source, setSource] = React.useState<Source>("account");
  const [typed, setTyped] = React.useState("");
  const [search, setSearch] = React.useState("");
  const [language, setLanguage] = React.useState(() => pickerLanguageForLocale(locale));
  const [gender, setGender] = React.useState("");
  const [adding, setAdding] = React.useState<string | null>(null);
  const [addFailure, setAddFailure] = React.useState<string | null>(null);
  // Adding a library voice can give it a different account id. Keep its row
  // selected while browsing, without changing the id sent for generation.
  const [addedVoices, setAddedVoices] = React.useState<Record<string, string>>({});

  // Search as the person types, once they pause.
  React.useEffect(() => {
    const timer = window.setTimeout(() => setSearch(typed.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [typed]);

  // A restored selection may be outside the first page of account voices.
  // Resolve its sample by searching the account, independently of the last library filters.
  const querySource = showingSummary ? "account" : source;
  const querySearch = showingSummary && pick ? voiceLabel(pick.name).title : search;
  const voices = useInfiniteQuery({
    queryKey: ["voice-picker", workspace, agentSlug, querySource, querySearch, querySource === "library" ? language : "", querySource === "library" ? gender : ""],
    queryFn: ({ pageParam, signal }) => {
      const params = new URLSearchParams({ source: querySource, page: String(pageParam) });
      if (querySearch) params.set("search", querySearch);
      if (querySource === "library") {
        params.set("language", language);
        if (gender) params.set("gender", gender);
      }
      return fetchJson<VoicesResponse>(`/api/agents/${encodeURIComponent(agentSlug)}/voices?${params}`, { signal });
    },
    initialPageParam: 0,
    getNextPageParam: (last, pages) =>
      querySource === "library" && last.state === "ready" && last.hasMore ? pages.length : undefined,
    enabled: open && !disabled,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const first = voices.data?.pages[0];
  const list = React.useMemo(() => {
    const seen = new Set<string>();
    return (voices.data?.pages ?? [])
      .flatMap((page) => (page.state === "ready" ? page.voices : []))
      .filter((voice) => (seen.has(voice.voice_id) ? false : (seen.add(voice.voice_id), true)));
  }, [voices.data]);

  // One sample plays at a time; closing or leaving the picker stops it.
  const audioRef = React.useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = React.useState<string | null>(null);
  const [loadingSample, setLoadingSample] = React.useState<string | null>(null);
  const stopSample = React.useCallback(() => {
    audioRef.current?.pause();
    audioRef.current = null;
    setPlaying(null);
    setLoadingSample(null);
  }, []);
  React.useEffect(() => {
    if (!open || disabled) stopSample();
  }, [open, disabled, stopSample]);
  React.useEffect(() => () => audioRef.current?.pause(), []);

  const toggleSample = (voice: SampleVoice) => {
    if (!voice.preview_url) return;
    if (playing === voice.voice_id) {
      stopSample();
      return;
    }
    stopSample();
    const audio = new Audio();
    audioRef.current = audio;
    audio.src = voice.preview_url;
    const finished = () => {
      if (audioRef.current === audio) stopSample();
    };
    audio.onended = finished;
    audio.onerror = finished;
    setLoadingSample(voice.voice_id);
    setPlaying(voice.voice_id);
    audio
      .play()
      .then(() => { if (audioRef.current === audio) setLoadingSample(null); })
      .catch(finished);
  };

  const sampleButton = (voice: SampleVoice) => {
    const isPlaying = playing === voice.voice_id;
    return (
      <button
        type="button"
        disabled={disabled || !voice.preview_url}
        onClick={() => toggleSample(voice)}
        aria-pressed={isPlaying}
        aria-label={`${isPlaying ? t("Pause sample") : t("Play sample")}: ${voice.name}`}
        title={voice.preview_url ? (isPlaying ? t("Pause sample") : t("Play sample")) : t("No sample")}
        className="inline-flex size-9 shrink-0 items-center justify-center rounded-full border bg-background text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-40 [@media(pointer:coarse)]:size-11"
      >
        {loadingSample === voice.voice_id ? (
          <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
        ) : isPlaying ? (
          <Pause className="size-3.5" aria-hidden="true" />
        ) : (
          <Play className="size-3.5 translate-x-px" aria-hidden="true" />
        )}
      </button>
    );
  };

  const closeChoices = () => {
    stopSample();
    setExpanded(false);
    if (inline) requestAnimationFrame(() => changeButton.current?.focus({ preventScroll: true }));
  };

  const finishChoice = (voice: PickerVoice, accountId: string) => {
    setLastChosen({ ...voice, voice_id: accountId });
    onChange({ id: accountId, name: voice.name });
    closeChoices();
  };

  const choose = async (voice: PickerVoice) => {
    setAddFailure(null);
    const accountId = addedVoices[voice.voice_id];
    if (voice.source === "account" || accountId || !voice.public_owner_id) {
      finishChoice(voice, accountId ?? voice.voice_id);
      return;
    }
    // A Voice Library voice is added to the ElevenLabs account first, under
    // its own name; the pick is the id the account gives it.
    setAdding(voice.voice_id);
    try {
      const response = await api(`/api/agents/${encodeURIComponent(agentSlug)}/voices`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ voiceId: voice.voice_id, publicOwnerId: voice.public_owner_id, name: voice.name }),
      });
      const answer = (await response.json().catch(() => ({ state: "unavailable" }))) as AddVoiceResponse;
      if (answer.state === "ready") {
        setAddedVoices((current) => ({ ...current, [voice.voice_id]: answer.voiceId }));
        void queryClient.invalidateQueries({ queryKey: ["voice-picker", workspace, agentSlug, "account"] });
        finishChoice(voice, answer.voiceId);
      } else if (answer.state === "failed") {
        setAddFailure(t(FAILURE_MESSAGES[answer.reason]));
      } else {
        setAddFailure(t(STATE_MESSAGES[answer.state]));
      }
    } catch {
      setAddFailure(t(STATE_MESSAGES.unavailable));
    } finally {
      setAdding(null);
    }
  };

  const selected = pick ? list.find((voice) => voice.voice_id === pick.id) ?? (lastChosen?.voice_id === pick.id ? lastChosen : null) : null;
  const selectedLabel = pick ? voiceLabel(selected?.name ?? pick.name) : null;
  const label = selectedLabel?.title ?? t("Choose a voice");
  const title = pick ? `${t("Voice")}: ${pick.name}` : t("Choose a voice");
  const notice =
    first && first.state !== "ready"
      ? first.state === "failed"
        ? t(FAILURE_MESSAGES[first.reason])
        : t(STATE_MESSAGES[first.state])
      : voices.isError
        ? t(STATE_MESSAGES.unavailable)
        : null;
  const empty = first?.state === "ready" && list.length === 0;

  const content = (
    <fieldset disabled={disabled} className="flex min-h-0 min-w-0 flex-1 flex-col disabled:opacity-60">
      <Tabs.Root
        value={source}
        onValueChange={(value) => {
          setSource(value as Source);
          setAddFailure(null);
          stopSample();
        }}
        className="flex min-h-0 flex-1 flex-col"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 pb-1 pt-2">
          <Tabs.List aria-label={t("Choose a voice")} activateOnFocus className="flex min-w-0 items-center gap-1 rounded-xl bg-muted/60 p-1">
            {([
              { value: "account", label: "Your voices" },
              { value: "library", label: "Voice Library" },
            ] as const).map(({ value, label: tabLabel }) => (
              <Tabs.Tab
                key={value}
                value={value}
                disabled={disabled}
                className={cn("inline-flex items-center rounded-lg px-3 text-xs font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-active:bg-background data-active:text-foreground data-active:shadow-sm [@media(pointer:coarse)]:h-11", inline ? "h-10" : "h-7")}
              >
                {t(tabLabel)}
              </Tabs.Tab>
            ))}
          </Tabs.List>
          <ElevenLabsHelp />
        </div>

        <div className="flex flex-col gap-1.5 px-2.5 pb-2">
          <div className="flex items-center gap-2">
            <div className="relative min-w-0 flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                ref={searchInput}
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
                placeholder={source === "library" ? t("Search: calm, news, narrator…") : t("Search your voices")}
                aria-label={t("Search voices")}
                className="h-8 pl-8 text-sm"
              />
            </div>
            {pick ? (
              <button
                type="button"
                disabled={adding !== null}
                onClick={() => {
                  stopSample();
                  onChange(null);
                  searchInput.current?.focus();
                }}
                className="rounded px-1 text-xs text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                {t("Clear selection")}
              </button>
            ) : null}
          </div>
          {source === "library" ? (
            <div className="flex gap-1.5">
              <VoiceLibraryFilter
                label={t("Language")}
                value={language}
                options={PICKER_LANGUAGES}
                onChange={setLanguage}
                disabled={disabled}
              />
              <VoiceLibraryFilter
                label={t("Voice type")}
                value={gender}
                options={VOICE_TYPES}
                onChange={setGender}
                disabled={disabled}
              />
            </div>
          ) : null}
          {addFailure ? <p role="alert" className="text-xs text-destructive">{addFailure}</p> : null}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto border-t px-1.5 py-1.5" style={{ maxHeight: inline ? "min(14rem, 35vh)" : "min(22rem, 55vh)" }}>
          {voices.isPending && open ? (
            <div className="flex items-center gap-2 px-2.5 py-6 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              {t("Loading voices…")}
            </div>
          ) : notice ? (
            <div className="flex flex-col items-start gap-2 px-2.5 py-4 text-xs text-muted-foreground">
              <p role="status">{notice}</p>
              {first?.state !== "no-key" && first?.state !== "not-approved" && first?.state !== "update-computer" ? (
                <button
                  type="button"
                  onClick={() => void voices.refetch()}
                  className="inline-flex h-7 items-center gap-1.5 rounded-md px-2 font-medium text-foreground hover:bg-muted"
                >
                  <RotateCcw className="size-3" aria-hidden="true" />
                  {t("Try again")}
                </button>
              ) : null}
            </div>
          ) : empty ? (
            <p className="px-2.5 py-4 text-xs text-muted-foreground">
              {source === "account"
                ? t("No voices in the ElevenLabs account yet. Find one in the Voice Library.")
                : t("No voices match. Try another word, language or voice type.")}
            </p>
          ) : (
            <ul className="flex flex-col gap-0.5" aria-label={t(source === "account" ? "Your voices" : "Voice Library")}>
              {list.map((voice) => {
                const picked = pick?.id === (addedVoices[voice.voice_id] ?? voice.voice_id);
                const { title, subtitle } = voiceLabel(voice.name);
                const detail = subtitle || voiceTraits(voice, t) || voice.description;
                return (
                  <li key={voice.voice_id} className={cn("flex items-center gap-2.5 rounded-lg px-2 py-0.5 hover:bg-muted/50 focus-within:bg-muted/50", picked && "bg-accent text-accent-foreground")}>
                    {sampleButton(voice)}
                    <button
                      type="button"
                      disabled={adding !== null}
                      onClick={() => void choose(voice)}
                      aria-label={`${t("Use this voice")}: ${voice.name}`}
                      aria-pressed={picked}
                      className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-md px-1 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-wait [@media(pointer:coarse)]:min-h-11"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{title}</span>
                        {detail ? (
                          <span className="block truncate text-xs text-muted-foreground">{detail}</span>
                        ) : null}
                      </span>
                      {adding === voice.voice_id ? (
                        <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" aria-hidden="true" />
                      ) : picked ? (
                        <Check className="size-4 shrink-0" aria-hidden="true" />
                      ) : (
                        <span aria-hidden="true" className="size-4 shrink-0 rounded-full border border-input" />
                      )}
                    </button>
                  </li>
                );
              })}
              {voices.hasNextPage ? (
                <li>
                  <button
                    type="button"
                    onClick={() => void voices.fetchNextPage()}
                    disabled={voices.isFetchingNextPage}
                    className="mt-1 inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-md text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    {voices.isFetchingNextPage ? <Loader2 className="size-3 animate-spin" aria-hidden="true" /> : null}
                    {t("More voices")}
                  </button>
                </li>
              ) : null}
            </ul>
          )}
        </div>
      </Tabs.Root>
    </fieldset>
  );

  if (inline) {
    return (
      <section aria-labelledby={headingId} className="mx-auto w-full max-w-md" data-testid="voice-picker-setup">
        {showingSummary && pick && selectedLabel ? (
          <div className="rounded-2xl border bg-background px-3.5 pb-3.5 pt-2 text-left">
            <div className="flex items-center justify-between gap-2">
              <h2 id={headingId} className="text-xs font-medium text-muted-foreground">{t("Selected voice")}</h2>
              <ElevenLabsHelp />
            </div>
            <div className="mt-1 flex items-center gap-2.5">
              {sampleButton({ voice_id: pick.id, name: pick.name, preview_url: selected?.preview_url ?? null })}
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold">{selectedLabel.title}</div>
                <div className="line-clamp-2 text-xs text-muted-foreground">
                  {selectedLabel.subtitle || (selected && (voiceTraits(selected, t) || selected.description))}
                </div>
              </div>
              <Button
                ref={changeButton}
                type="button"
                variant="outline"
                size="sm"
                disabled={disabled}
                onClick={(event) => {
                  stopSample();
                  setExpanded(true);
                  if (event.detail === 0) requestAnimationFrame(() => searchInput.current?.focus({ preventScroll: true }));
                }}
              >
                {t("Change voice")}
              </Button>
            </div>
            {notice ? <p role="status" className="mt-2 text-xs text-muted-foreground">{notice}</p> : null}
          </div>
        ) : (
          <>
            <div className="mb-2 flex items-center justify-between">
              <h2 id={headingId} className="text-sm font-medium">{t("Choose a voice")}</h2>
              {pick ? (
                <button
                  type="button"
                  disabled={disabled || adding !== null}
                  className="rounded px-1.5 py-1 text-xs font-medium hover:bg-muted"
                  onClick={closeChoices}
                >
                  {t("Done")}
                </button>
              ) : null}
            </div>
            <div className="flex flex-col overflow-hidden rounded-2xl border bg-background text-left">
              {content}
            </div>
          </>
        )}
      </section>
    );
  }

  return (
    <Popover open={expanded} onOpenChange={setExpanded}>
      <PopoverTrigger
        render={
          <button
            type="button"
            disabled={disabled}
            aria-label={title}
            title={title}
            data-testid="voice-picker-chip"
            className="group inline-flex h-11 min-w-0 max-w-full items-center gap-1.5 rounded-lg px-1.5 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 data-popup-open:bg-muted data-popup-open:text-foreground @min-[480px]/composer:h-7 @min-[480px]/composer:px-2 [@media(pointer:coarse)]:h-11"
          >
            <AudioLines className="size-3.5 shrink-0 opacity-80" aria-hidden="true" />
            <span className={cn("max-w-28 truncate font-medium @min-[480px]/composer:max-w-40", pick ? "text-foreground/80" : "")}>
              {label}
            </span>
            <ChevronDown className="size-3 shrink-0 opacity-60 transition-transform motion-reduce:transition-none group-data-popup-open:rotate-180" aria-hidden="true" />
          </button>
        }
      />
      <PopoverContent
        align="end"
        side="top"
        sideOffset={10}
        aria-label={t("Choose a voice")}
        className="flex w-[23rem] max-w-[calc(100vw-1.5rem)] max-h-(--available-height) flex-col overflow-hidden rounded-2xl p-0 shadow-xl shadow-black/10"
      >
        {content}
      </PopoverContent>
    </Popover>
  );
}
