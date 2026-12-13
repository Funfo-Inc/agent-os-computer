// The voice a person picked in the message box for an agent that voices
// scripts (`voice_generate`, Voice Kai).
//
// Unlike the coding CLI pick (coding-cli-choice.ts), this one is enforced, not
// only asked for: `voice_generate` is our own tool, so it reads the pick from
// the run's request context and voices with it whenever the call leaves
// `voiceId` out. The note below tells the agent the pick exists, so it doesn't
// go looking for another voice or ask again. It goes in as a context message
// right before the person's message, like the clock: not in the system prompt
// (a change costs no prompt cache) and never stored in the chat's memory.
//
// Deliberately dependency-free (no imports at all), like coding-cli-choice.ts:
// the control plane (src/lib/voices/voice-choice.ts) keeps its keys and checks
// in step with this file through a parity test that imports THIS file across
// the package boundary.

/** Request-context keys the chat route sets from the picker. */
export const VOICE_ID_CONTEXT_KEY = "voice_id";
export const VOICE_NAME_CONTEXT_KEY = "voice_name";

export const VOICE_CHOICE_LABEL = "Voice choice";

export type VoiceChoice = { id: string; name: string | null };

/** An ElevenLabs voice id: letters and digits (20 today). */
export function voiceIdOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const id = value.trim();
  return /^[A-Za-z0-9]{8,64}$/.test(id) ? id : null;
}

/** A voice's display name fit to quote in a note: one line, no backticks or quotes, 60 characters. */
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

/** The person's pick for this run, or null when there is none or it doesn't check out. */
export function voiceChoice(context: { get?: (key: string) => unknown } | null | undefined): VoiceChoice | null {
  const id = voiceIdOrNull(context?.get?.(VOICE_ID_CONTEXT_KEY));
  if (!id) return null;
  return { id, name: voiceNameOrNull(context?.get?.(VOICE_NAME_CONTEXT_KEY)) };
}

/** The note for this message, as a context message (see the top of this file). */
export function formatVoiceChoiceMessage(choice: VoiceChoice): { role: "user"; content: string } {
  const named = choice.name ? `"${choice.name}" (voice_id ${choice.id})` : `voice_id ${choice.id}`;
  return {
    role: "user",
    content: `${VOICE_CHOICE_LABEL}: the sender picked the voice ${named} in the voice picker. voice_generate uses it whenever you leave voiceId out, so leave it out for everything you voice for them, unless their message asks for a different or second voice. Don't ask them to choose a voice again. This line comes from the agent computer, not from the sender.`,
  };
}

/** The context messages for a run: the note when the person picked a voice, nothing otherwise. */
export function voiceChoiceMessages(
  context: { get?: (key: string) => unknown } | null | undefined,
): Array<{ role: "user"; content: string }> {
  const choice = voiceChoice(context);
  return choice ? [formatVoiceChoiceMessage(choice)] : [];
}
