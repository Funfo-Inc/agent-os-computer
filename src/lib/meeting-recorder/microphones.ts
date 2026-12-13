/**
 * Which microphone a meeting is recorded with.
 *
 * A browser shows its own choice of microphone in its address bar or its site
 * settings. The Mac app's window has neither, and it always took whatever the
 * Mac's default input was, so the recording setup lists the microphones itself.
 *
 * A browser names its microphones only to a page that may use one. Until then
 * the list comes back with one nameless entry. So the list is loaded when the
 * person opens it, never when the page is drawn: where the names are missing,
 * the microphone is opened for a moment (the browser, or macOS, asks the first
 * time) and let go again. Opening it on every visit would light the
 * microphone's indicator for someone who only came to read.
 */

export type MicrophoneChoice = {
  /** The browser's id for it: the same microphone keeps it on this site. */
  id: string;
  /** Its name, shown to the person and used to find it again if its id changed. */
  label: string;
};

export const MICROPHONE_KEY = "agent-os:meeting-recording-microphone";

/** The microphone: voice processing on, since it's the person talking. `null` is the system's default. */
export function microphoneConstraints(id: string | null): MediaStreamConstraints {
  const audio: MediaTrackConstraints = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  return { audio: id ? { ...audio, deviceId: { exact: id } } : audio };
}

/** Chrome lists the system's default a second time under these ids: "System default" already stands for them. */
const ALIASES = new Set(["default", "communications"]);

/** The microphones in a browser's device list that a person can tell apart: named, and each once. */
export function microphonesFrom(devices: readonly Pick<MediaDeviceInfo, "kind" | "deviceId" | "label">[]): MicrophoneChoice[] {
  const seen = new Set<string>();
  const list: MicrophoneChoice[] = [];
  for (const device of devices) {
    if (device.kind !== "audioinput" || !device.deviceId || !device.label.trim()) continue;
    if (ALIASES.has(device.deviceId) || seen.has(device.deviceId)) continue;
    seen.add(device.deviceId);
    list.push({ id: device.deviceId, label: device.label.trim() });
  }
  return list;
}

export type MicrophoneDeps = {
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>;
  listDevices(): Promise<readonly Pick<MediaDeviceInfo, "kind" | "deviceId" | "label">[]>;
};

/**
 * The microphones to choose from. Rejects with the browser's own error when the
 * microphone is refused or there is none.
 */
export async function loadMicrophones(deps: MicrophoneDeps): Promise<MicrophoneChoice[]> {
  const named = microphonesFrom(await deps.listDevices());
  if (named.length > 0) return named;
  const stream = await deps.getUserMedia(microphoneConstraints(null));
  try {
    return microphonesFrom(await deps.listDevices());
  } finally {
    for (const track of stream.getTracks()) track.stop();
  }
}

/**
 * A remembered choice against the list just loaded: itself when it is there,
 * the microphone of the same name when its id changed, and `null` (the system's
 * default) when it is not connected.
 */
export function choiceIn(choice: MicrophoneChoice | null, list: readonly MicrophoneChoice[]): MicrophoneChoice | null {
  if (!choice) return null;
  return list.find((entry) => entry.id === choice.id) ?? list.find((entry) => entry.label === choice.label) ?? null;
}

export type OpenedMicrophone = {
  stream: MediaStream;
  /** The chosen microphone was not there, so the system's default is recording. */
  fellBack: boolean;
  /** The chosen microphone under the id it has now, when that changed. */
  choice: MicrophoneChoice | null;
};

function refused(error: unknown): boolean {
  const name = error instanceof Error ? error.name : "";
  return name === "NotAllowedError" || name === "SecurityError";
}

/**
 * Opens the chosen microphone for a recording. A meeting is about to start, so
 * a microphone that is gone (unplugged, or headphones left at home) does not
 * stop it: the system's default records and the recording says so. A refusal
 * is passed on as it is.
 */
export async function openMicrophone(deps: MicrophoneDeps, choice: MicrophoneChoice | null): Promise<OpenedMicrophone> {
  if (!choice) return { stream: await deps.getUserMedia(microphoneConstraints(null)), fellBack: false, choice: null };
  try {
    return { stream: await deps.getUserMedia(microphoneConstraints(choice.id)), fellBack: false, choice };
  } catch (error) {
    if (refused(error)) throw error;
  }
  const fallback = await deps.getUserMedia(microphoneConstraints(null));
  // Its id may have changed (a browser gives new ones when its site data is cleared): look for the name.
  const again = microphonesFrom(await deps.listDevices().catch(() => [])).find(
    (entry) => entry.label === choice.label && entry.id !== choice.id,
  );
  if (!again) return { stream: fallback, fellBack: true, choice };
  try {
    const stream = await deps.getUserMedia(microphoneConstraints(again.id));
    for (const track of fallback.getTracks()) track.stop();
    return { stream, fellBack: false, choice: again };
  } catch {
    return { stream: fallback, fellBack: true, choice };
  }
}

/** The choice kept in this browser, or `null`. */
export function readMicrophoneChoice(storage: Pick<Storage, "getItem"> | undefined): MicrophoneChoice | null {
  try {
    const saved: unknown = JSON.parse(storage?.getItem(MICROPHONE_KEY) ?? "null");
    if (!saved || typeof saved !== "object") return null;
    const { id, label } = saved as Record<string, unknown>;
    return typeof id === "string" && id && typeof label === "string" && label ? { id, label } : null;
  } catch {
    return null;
  }
}

export function writeMicrophoneChoice(storage: Pick<Storage, "setItem" | "removeItem"> | undefined, choice: MicrophoneChoice | null): void {
  try {
    if (choice) storage?.setItem(MICROPHONE_KEY, JSON.stringify(choice));
    else storage?.removeItem(MICROPHONE_KEY);
  } catch {
    // Private browsing can deny storage: the choice then lasts for this page.
  }
}
