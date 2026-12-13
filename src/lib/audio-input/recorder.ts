import { AUDIO_INPUT_MAX_BYTES, AUDIO_INPUT_MAX_SECONDS } from "./protocol";

export type RecordingPhase = "idle" | "requesting" | "recording" | "transcribing";
type Dependencies = {
  getStream: () => Promise<MediaStream>;
  createRecorder: (stream: MediaStream) => MediaRecorder;
  transcribe: (audio: Blob, signal: AbortSignal) => Promise<string>;
  onPhase: (phase: RecordingPhase) => void;
  onText: (text: string) => void;
  onError: (message: string) => void;
};

/** One cancellable recording, including a permission dialog that may resolve after navigation. */
export class AudioInputRecorder {
  private generation = 0;
  private phase: RecordingPhase = "idle";
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private abort: AbortController | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  constructor(private deps: Dependencies) {}

  private setPhase(phase: RecordingPhase) {
    this.phase = phase;
    this.deps.onPhase(phase);
  }

  private release() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.stream?.getTracks().forEach((track) => track.stop());
    this.stream = null;
    this.recorder = null;
  }

  cancel() {
    this.generation += 1;
    this.abort?.abort();
    this.abort = null;
    const recorder = this.recorder;
    if (recorder && recorder.state !== "inactive") recorder.stop();
    this.release();
    this.setPhase("idle");
  }

  stop() {
    if (this.phase !== "recording" || !this.recorder) return;
    this.setPhase("transcribing");
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (this.recorder.state !== "inactive") this.recorder.stop();
  }

  async start() {
    if (this.phase !== "idle") return;
    const generation = ++this.generation;
    const current = () => generation === this.generation;
    this.setPhase("requesting");
    try {
      const stream = await this.deps.getStream();
      if (!current()) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      this.stream = stream;
      const recorder = this.deps.createRecorder(stream);
      this.recorder = recorder;
      const chunks: Blob[] = [];
      let size = 0;
      recorder.ondataavailable = (event) => {
        if (!current()) return;
        size += event.data.size;
        if (size > AUDIO_INPUT_MAX_BYTES) {
          this.cancel();
          this.deps.onError("The recording is too large. Try a shorter recording.");
        } else if (event.data.size) chunks.push(event.data);
      };
      recorder.onerror = () => {
        if (!current()) return;
        this.cancel();
        this.deps.onError("Microphone recording failed. Please try again.");
      };
      recorder.onstop = async () => {
        if (!current()) return;
        this.release();
        this.setPhase("transcribing");
        const abort = new AbortController();
        this.abort = abort;
        try {
          const audio = new Blob(chunks, { type: recorder.mimeType || chunks[0]?.type });
          if (!audio.size) throw new Error("No speech was detected. Please try again.");
          const text = await this.deps.transcribe(audio, abort.signal);
          if (current()) this.deps.onText(text);
        } catch (error) {
          if (current()) this.deps.onError(error instanceof Error ? error.message : "Could not transcribe the recording. Please try again.");
        } finally {
          if (current()) {
            this.abort = null;
            this.setPhase("idle");
          }
        }
      };
      recorder.start(250);
      this.setPhase("recording");
      this.timer = setTimeout(() => this.stop(), AUDIO_INPUT_MAX_SECONDS * 1000);
    } catch (error) {
      if (!current()) return;
      this.cancel();
      const name = error instanceof Error ? error.name : "";
      this.deps.onError(name === "NotAllowedError" || name === "SecurityError"
        ? "Microphone access was denied. Allow microphone access in your browser and try again."
        : name === "NotFoundError"
          ? "No microphone was found. Connect a microphone and try again."
          : "Microphone recording failed. Please try again.");
    }
  }
}
