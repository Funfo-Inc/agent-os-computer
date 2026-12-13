import { macWindowChannel } from "@/lib/mac-app";
import { canRecordMeetings } from "./recording";
import type { RuntimeAgentRow } from "@/components/shell/types";

export const MAC_MEETING_PROMPT = "agent-os:meeting-prompt";
const PREFS = "agent-os:meeting-prompts";

export function macMeetingPromptsAvailable() {
  return typeof document !== "undefined" && document.documentElement.hasAttribute("data-mac-meeting-prompts") && macWindowChannel();
}

export function meetingPromptAgent(agents: readonly RuntimeAgentRow[], mounted: readonly string[]) {
  const eligible = agents.filter((agent) => mounted.includes(agent.slug) && agent.can_run !== false
    && agent.status === "active" && agent.editor_status !== "archived" && canRecordMeetings(agent.tool_names));
  return eligible.find((agent) => agent.template_id === "meeting-minutes") ?? eligible[0];
}

type Preferences = { enabled: boolean; ignored: string[] };
let memory: string | null = null;

export function meetingPreferencesSnapshot() {
  if (memory !== null) return memory;
  try { return window.localStorage.getItem(PREFS); } catch { return null; }
}

export function meetingPreferences(raw: string | null): Preferences {
  try {
    const saved = JSON.parse(raw ?? "{}");
    return { enabled: saved.enabled !== false, ignored: Array.isArray(saved.ignored)
      ? saved.ignored.filter((name: unknown) => typeof name === "string") : [] };
  } catch { return { enabled: true, ignored: [] }; }
}

export function changeMeetingPreferences(change: Partial<Preferences>) {
  const value = JSON.stringify({ ...meetingPreferences(meetingPreferencesSnapshot()), ...change });
  try {
    window.localStorage.setItem(PREFS, value);
    memory = null;
  } catch {
    memory = value;
  }
  window.dispatchEvent(new Event(PREFS));
}

export function subscribeMeetingPreferences(listener: () => void) {
  window.addEventListener(PREFS, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(PREFS, listener);
    window.removeEventListener("storage", listener);
  };
}
