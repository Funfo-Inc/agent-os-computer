// The voice a person picks in the message box for an agent that voices
// scripts (`voice_generate`: Voice Kai, or any agent given the
// voice-production bundle). docs/voice.md → "The voice picker".
//
// The pick is the PERSON's, per agent, remembered in the browser like the
// coding CLI pick (coding-cli-options.ts), and sent with each message. The chat
// route checks it and puts it in the run's request context; the agent
// computer's `voice_generate` voices with it whenever the call names no voice,
// and a note tells the agent the pick exists
// (apps/mastra-runtime/src/voice-choice.ts). The keys and checks here are kept
// in step with that file by the parity test next to this one.

/** Request-context keys; the same strings as the agent computer's voice-choice.ts. */
export const VOICE_ID_CONTEXT_KEY = "voice_id";
export const VOICE_NAME_CONTEXT_KEY = "voice_name";

/** The tool whose holders get the picker. */
export const VOICE_TOOL_ID = "voice_generate";

export type VoicePick = { id: string; name: string };

/** One voice as the picker lists it (the agent computer's `voice_list` shape). */
export type PickerVoice = {
  voice_id: string;
  name: string;
  source: "account" | "library";
  category: string | null;
  gender: string | null;
  age: string | null;
  accent: string | null;
  languages: string[];
  use_case: string | null;
  description: string | null;
  preview_url: string | null;
  public_owner_id: string | null;
};

/** What a person-facing failure was about, as the agent computer reports it. */
export type VoiceFailureReason =
  | "key"
  | "credits"
  | "plan"
  | "busy"
  | "not-found"
  | "invalid"
  | "unreachable"
  | "other";

export type VoicesResponse =
  | { state: "ready"; voices: PickerVoice[]; hasMore: boolean }
  | { state: "no-key" | "not-approved" | "asleep" | "update-computer" | "unavailable" }
  | { state: "failed"; reason: VoiceFailureReason };

export type AddVoiceResponse =
  | { state: "ready"; voiceId: string }
  | { state: "no-key" | "not-approved" | "asleep" | "update-computer" | "unavailable" }
  | { state: "failed"; reason: VoiceFailureReason };

/** Whether this agent voices scripts, and so gets the picker. */
export function agentVoicesScripts(agent: { tool_names?: readonly string[] | null } | null | undefined): boolean {
  return Boolean(agent?.tool_names?.includes(VOICE_TOOL_ID));
}

/** An ElevenLabs voice id: letters and digits (20 today). */
export function voiceIdOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const id = value.trim();
  return /^[A-Za-z0-9]{8,64}$/.test(id) ? id : null;
}

/** A voice's name fit to quote in the agent's note: one line, no backticks or quotes, 60 characters. */
export function voiceNameOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value
    .replace(/[\u0000-\u001f\u007f`"<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60)
    .trim();
  return name || null;
}

/** A pick from an untrusted value (a request body, browser storage), or null. */
export function parseVoicePick(value: unknown): VoicePick | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const raw = value as { id?: unknown; name?: unknown };
  const id = voiceIdOrNull(raw.id);
  if (!id) return null;
  return { id, name: voiceNameOrNull(raw.name) ?? id };
}

/**
 * The request-context entries for a chat request to this agent: nothing for an
 * agent that doesn't voice scripts or for no pick, the checked pick otherwise.
 */
export function voiceChoiceRequestContext(
  agent: { tool_names?: readonly string[] | null } | null | undefined,
  value: unknown,
): Record<string, string> {
  if (!agentVoicesScripts(agent)) return {};
  const pick = parseVoicePick(value);
  if (!pick) return {};
  return { [VOICE_ID_CONTEXT_KEY]: pick.id, [VOICE_NAME_CONTEXT_KEY]: pick.name };
}

/** Where the browser remembers a person's pick for one agent. */
export function voicePickStorageKey(workspaceSlug: string | null | undefined, agentSlug: string): string {
  return `agent-os:voice-pick:${workspaceSlug ?? ""}:${agentSlug}`;
}

/** The library languages the picker offers, by ISO 639-1 code; the person's own language comes first. */
export const PICKER_LANGUAGES = [
  { code: "ja", label: "Japanese" },
  { code: "en", label: "English" },
  { code: "zh", label: "Chinese" },
  { code: "ko", label: "Korean" },
  { code: "es", label: "Spanish" },
  { code: "fr", label: "French" },
  { code: "de", label: "German" },
  { code: "pt", label: "Portuguese" },
  { code: "it", label: "Italian" },
  { code: "hi", label: "Hindi" },
  { code: "vi", label: "Vietnamese" },
  { code: "th", label: "Thai" },
  { code: "id", label: "Indonesian" },
] as const;

/** The library language to start on for a UI locale. */
export function pickerLanguageForLocale(locale: string): string {
  if (locale.startsWith("ja")) return "ja";
  if (locale.startsWith("zh")) return "zh";
  return "en";
}
