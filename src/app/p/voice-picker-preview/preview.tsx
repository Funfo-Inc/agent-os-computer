"use client";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ArrowUp } from "lucide-react";
import * as React from "react";

import { useVoicePick, VoicePickerChip, VoicePickerSetup } from "@/components/chat/voice-picker-chip";
import { LocaleProvider, type Locale } from "@/lib/i18n";
import type { PickerVoice, VoicesResponse } from "@/lib/voices/voice-choice";

/**
 * The welcome setup and in-chat voice picker on made-up voices, with no sign-in
 * and no backend: the picker's requests are answered here, its samples are
 * tones made in this page, and picking a library voice "adds" it here only.
 * The state select shows each answer the agent computer can give.
 *
 * Nothing else may get through: this page has no agent computer in its
 * address, so the server would answer for whichever one the browser used
 * last, and the picker would list that computer's real voices on its key.
 */

const AGENT = { slug: "voice", tool_names: ["voice_generate", "voice_list"] };

type Scenario =
  | "ready"
  | "empty"
  | "slow"
  | "no-key"
  | "not-approved"
  | "asleep"
  | "update-computer"
  | "failed-credits"
  | "failed-key"
  | "add-fails";

const SCENARIOS: { value: Scenario; label: string }[] = [
  { value: "ready", label: "Voices" },
  { value: "empty", label: "No voices" },
  { value: "slow", label: "Slow to load" },
  { value: "no-key", label: "No ElevenLabs key" },
  { value: "not-approved", label: "Key not allowed for this agent" },
  { value: "asleep", label: "Computer asleep" },
  { value: "update-computer", label: "Computer too old" },
  { value: "failed-credits", label: "Out of credits" },
  { value: "failed-key", label: "Key refused" },
  { value: "add-fails", label: "Adding a library voice fails (free plan)" },
];

const toneCache = new Map<number, string>();

/** A short WAV tone as a data URL, so a sample plays without leaving the page. */
function tone(hz: number): string {
  const cached = toneCache.get(hz);
  if (cached) return cached;
  const rate = 8000;
  const samples = rate * 1.2;
  const bytes = new Uint8Array(44 + samples * 2);
  const view = new DataView(bytes.buffer);
  const text = (at: number, value: string) => [...value].forEach((ch, i) => view.setUint8(at + i, ch.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + samples * 2, true);
  text(8, "WAVE");
  text(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, samples * 2, true);
  for (let i = 0; i < samples; i += 1) {
    const fade = Math.min(1, i / 400, (samples - i) / 400);
    view.setInt16(44 + i * 2, Math.sin((2 * Math.PI * hz * i) / rate) * 9000 * fade, true);
  }
  let binary = "";
  bytes.forEach((byte) => (binary += String.fromCharCode(byte)));
  const url = `data:audio/wav;base64,${btoa(binary)}`;
  toneCache.set(hz, url);
  return url;
}

function voice(index: number, over: Partial<PickerVoice>): PickerVoice {
  return {
    voice_id: `previewvoice${String(index).padStart(4, "0")}`,
    name: "Voice",
    source: "account",
    category: null,
    gender: null,
    age: null,
    accent: null,
    languages: [],
    use_case: null,
    description: null,
    preview_url: tone(220 + index * 30),
    public_owner_id: null,
    ...over,
  };
}

const ACCOUNT: PickerVoice[] = [
  voice(1, { name: "Kenji – calm narrator", gender: "male", age: "middle_aged", accent: "standard", use_case: "narrative_story", languages: ["ja"] }),
  voice(2, { name: "Aiko", gender: "female", age: "young", use_case: "conversational", languages: ["ja"] }),
  voice(3, { name: "Morning briefing voice with a name long enough to be cut off", gender: "female", use_case: "informative_educational" }),
  voice(4, { name: "No sample voice", gender: "neutral", preview_url: null }),
];

const LIBRARY_NAMES = [
  ["Haruto – news anchor", "male", "middle_aged", "informative_educational"],
  ["Yui – warm and bright", "female", "young", "conversational"],
  ["Sora – documentary", "male", "old", "narrative_story"],
  ["Mei – shop announcements", "female", "middle_aged", "advertisement"],
  ["Ren – gentle storyteller", "neutral", "young", "characters_animation"],
  ["Takumi – podcast host", "male", "young", "entertainment_tv"],
] as const;

function libraryPage(page: number, gender: string | null, search: string | null): { voices: PickerVoice[]; hasMore: boolean } {
  const all = Array.from({ length: 3 }, (_, round) =>
    LIBRARY_NAMES.map(([name, g, age, useCase], i) =>
      voice(100 + round * 10 + i, {
        name: round ? `${name} ${round + 1}` : name,
        gender: g,
        age,
        use_case: useCase,
        source: "library",
        public_owner_id: `owner${round}${i}`,
        description: "A Voice Library voice with a description its owner wrote.",
      }),
    ),
  )
    .flat()
    .filter((item) => !gender || item.gender === gender)
    .filter((item) => !search || item.name.toLowerCase().includes(search.toLowerCase()));
  const size = 6;
  return { voices: all.slice(page * size, page * size + size), hasMore: all.length > (page + 1) * size };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const scenarioRef: { current: Scenario } = { current: "ready" };
let fetchInstalled = false;
const addedAccountVoices = new Map<string, PickerVoice>();

function installFetch(): void {
  if (fetchInstalled) return;
  fetchInstalled = true;
  const original = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(href, window.location.origin);
    if (url.origin !== window.location.origin || !url.pathname.startsWith("/api/")) {
      return original(input, init);
    }
    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const scenario = scenarioRef.current;
    if (url.pathname === `/api/agents/${AGENT.slug}/voices`) {
      await new Promise((resolve) => setTimeout(resolve, scenario === "slow" ? 2500 : 350));
      if (method === "POST") {
        if (scenario === "add-fails") return json({ state: "failed", reason: "plan" });
        const body = JSON.parse(String(init?.body ?? "{}")) as { voiceId?: string };
        const chosen = [0, 1, 2].flatMap((page) => libraryPage(page, null, null).voices).find((item) => item.voice_id === body.voiceId);
        if (!chosen) return json({ state: "failed", reason: "not-found" });
        const voiceId = `added${chosen.voice_id}`;
        addedAccountVoices.set(voiceId, { ...chosen, voice_id: voiceId, source: "account" });
        return json({ state: "ready", voiceId });
      }
      const answer: VoicesResponse = (() => {
        switch (scenario) {
          case "no-key":
          case "not-approved":
          case "asleep":
          case "update-computer":
            return { state: scenario };
          case "failed-credits":
            return { state: "failed", reason: "credits" };
          case "failed-key":
            return { state: "failed", reason: "key" };
          case "empty":
            return { state: "ready", voices: [], hasMore: false };
          default: {
            const page = Number(url.searchParams.get("page") ?? "0");
            const search = url.searchParams.get("search");
            if (url.searchParams.get("source") === "library") {
              return { state: "ready", ...libraryPage(page, url.searchParams.get("gender"), search) };
            }
            const voices = [...ACCOUNT, ...addedAccountVoices.values()].filter((item) => !search || item.name.toLowerCase().includes(search.toLowerCase()));
            return { state: "ready", voices, hasMore: false };
          }
        }
      })();
      return json(answer);
    }
    if (method !== "GET") return json({ error: "This is a preview: nothing is saved." }, 403);
    return json({ error: "Not available in this preview." }, 404);
  };
}

function Composer({ width, welcome }: { width: number; welcome: boolean }) {
  const voicePick = useVoicePick(AGENT);
  const [sent, setSent] = React.useState<unknown>(null);
  return (
    <div style={{ width }} className="mx-auto flex max-w-full flex-col gap-3">
      {welcome ? (
        <>
          <h2 className="text-center text-2xl font-semibold">Voice Kai</h2>
          <div className="mb-3 mt-5 px-2">
            <VoicePickerSetup agentSlug={AGENT.slug} pick={voicePick.pick} onChange={voicePick.setPick} />
          </div>
        </>
      ) : null}
      <div className="@container/composer max-w-full rounded-2xl border bg-background p-2 shadow-sm">
        <div className="min-h-12 px-2 pt-1 text-sm text-muted-foreground">Voice this script for our launch video…</div>
        <div className="flex items-center justify-end gap-1">
          {!welcome ? <VoicePickerChip agentSlug={AGENT.slug} pick={voicePick.pick} onChange={voicePick.setPick} /> : null}
          <button type="button" onClick={() => setSent(voicePick.requestRef.current ?? null)} aria-label="Send (preview)" className="inline-flex size-8 items-center justify-center rounded-full bg-primary text-primary-foreground">
            <ArrowUp className="size-4" aria-hidden="true" />
          </button>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Sent with the next message: <code data-testid="voice-request">{JSON.stringify(voicePick.pick ?? null)}</code>
      </p>
      <p className="text-xs text-muted-foreground">Last sent: <code data-testid="sent-voice-request">{JSON.stringify(sent)}</code></p>
    </div>
  );
}

export function VoicePickerPreview() {
  const [ready, setReady] = React.useState(false);
  React.useEffect(() => {
    installFetch();
    setReady(true);
  }, []);
  const [client, setClient] = React.useState(() => new QueryClient());
  const [locale, setLocale] = React.useState<Locale>("en");
  const [scenario, setScenario] = React.useState<Scenario>("ready");
  const [dark, setDark] = React.useState(false);
  const [width, setWidth] = React.useState(640);
  const [welcome, setWelcome] = React.useState(true);
  React.useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);
  if (!ready) return null;
  return (
    <LocaleProvider initialLocale={locale} key={locale}>
      <QueryClientProvider client={client}>
        <main className="min-h-screen bg-background p-5 text-foreground sm:p-8">
          <div className="flex flex-wrap items-center gap-3 pb-6 text-sm">
            <h1 className="text-lg font-semibold">Voice picker preview</h1>
            <select aria-label="Language" value={locale} onChange={(event) => setLocale(event.target.value as Locale)} className="rounded border bg-background p-2">
              <option value="en">English</option>
              <option value="ja">日本語</option>
              <option value="zh-CN">中文</option>
            </select>
            <select
              aria-label="Answer"
              value={scenario}
              onChange={(event) => {
                scenarioRef.current = event.target.value as Scenario;
                setScenario(event.target.value as Scenario);
                setClient(new QueryClient());
              }}
              className="rounded border bg-background p-2"
            >
              {SCENARIOS.map((item) => (
                <option key={item.value} value={item.value}>{item.label}</option>
              ))}
            </select>
            <select aria-label="Chat view" value={welcome ? "welcome" : "chat"} onChange={(event) => setWelcome(event.target.value === "welcome")} className="rounded border bg-background p-2">
              <option value="welcome">Welcome screen</option>
              <option value="chat">Ongoing chat</option>
            </select>
            <select aria-label="Composer width" value={width} onChange={(event) => setWidth(Number(event.target.value))} className="rounded border bg-background p-2">
              <option value={640}>Wide composer</option>
              <option value={360}>Phone composer</option>
            </select>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={dark} onChange={(event) => setDark(event.target.checked)} />
              Dark
            </label>
          </div>
          <div className={welcome ? "py-6" : "pt-72"}>
            <Composer key={`${scenario}-${locale}`} width={width} welcome={welcome} />
          </div>
        </main>
      </QueryClientProvider>
    </LocaleProvider>
  );
}
