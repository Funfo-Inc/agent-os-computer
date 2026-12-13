"use client";

// Browser side of a realtime voice call: microphone in, speech out.
//
// Audio goes browser → our runtime → OpenAI rather than browser → OpenAI over
// WebRTC. That costs a little latency and buys the thing that matters: tool
// execution, the voice tool policy and the transcript all run server-side, so a
// web call and a phone call are the SAME session code with one codec swapped.

import { MAC_MICROPHONE_BLOCKED, inMacApp } from "@/lib/mac-app";
import { browserSocketUrl } from "@/lib/runtime/browser-socket-url";

import {
  VOICE_SAMPLE_RATE,
  floatToPcm16Base64,
  pcm16Base64ToFloat,
} from "./pcm";

export type VoiceClientEvents = {
  onStatus?: (status: VoiceStatus) => void;
  onTranscript?: (role: "user" | "assistant", text: string) => void;
  onError?: (message: string) => void;
  /** Tool ids the session withheld, so the UI can say what it can't do. */
  onReady?: (withheldTools: string[]) => void;
  /** Microphone level, normalized to 0–1 and throttled for the visualizer. */
  onAudioLevel?: (level: number) => void;
};

export type VoiceStatus = "idle" | "connecting" | "listening" | "closed";

/**
 * Capture runs in an AudioWorklet rather than the deprecated
 * ScriptProcessorNode: the processor callback happens on the audio thread, so a
 * busy main thread (React re-rendering the transcript, say) cannot drop frames
 * mid-sentence. The module is loaded from a Blob URL so this ships as one file
 * with no public asset to keep in sync.
 */
const CAPTURE_WORKLET = `
class CaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel && channel.length) {
      // Copy: the same backing buffer is reused for the next render quantum,
      // so posting it directly would deliver whatever comes next instead.
      this.port.postMessage(new Float32Array(channel));
    }
    return true;
  }
}
registerProcessor('capture-processor', CaptureProcessor);
`;

export class VoiceClient {
  private ws: WebSocket | null = null;
  private mediaStream: MediaStream | null = null;
  private captureContext: AudioContext | null = null;
  private playbackContext: AudioContext | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  /** Sources currently scheduled, so barge-in can stop them. */
  private scheduled = new Set<AudioBufferSourceNode>();
  /** When the next chunk should start, in playback-context time. */
  private nextStartTime = 0;
  private status: VoiceStatus = "idle";
  private stopped = false;
  private muted = false;
  private lastLevelAt = 0;

  constructor(private readonly events: VoiceClientEvents = {}) {}

  private setStatus(status: VoiceStatus) {
    if (this.status === status) return;
    this.status = status;
    this.events.onStatus?.(status);
  }

  async start(input: { wsUrl: string; token: string; agentSlug: string }): Promise<void> {
    if (this.stopped) return;
    this.setStatus("connecting");
    try {
      // Ask for the mic FIRST. The permission prompt can sit for a long time,
      // and holding an open socket (and a realtime session, which is billed)
      // behind it would waste both.
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      // End call can happen while the browser's permission prompt is open.
      if (this.stopped) {
        for (const track of stream.getTracks()) track.stop();
        return;
      }
      this.mediaStream = stream;
      this.setMuted(this.muted);
    } catch {
      if (this.stopped) return;
      this.events.onError?.(
        inMacApp() ? MAC_MICROPHONE_BLOCKED
          : "Microphone access was blocked. Allow it in your browser's site settings and try again.",
      );
      this.setStatus("idle");
      return;
    }

    try {
      await this.openSocket(input);
      if (this.stopped) return;
      await this.startCapture();
      if (this.stopped) return;
      this.setStatus("listening");
    } catch (error) {
      if (this.stopped) return;
      this.events.onError?.(error instanceof Error ? error.message : String(error));
      await this.stop();
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    for (const track of this.mediaStream?.getAudioTracks() ?? []) track.enabled = !muted;
    if (muted) this.events.onAudioLevel?.(0);
  }

  private openSocket(input: { wsUrl: string; token: string; agentSlug: string }): Promise<void> {
    return new Promise((resolve, reject) => {
      // The token rides in the query string because a browser WebSocket cannot
      // set headers. It is short-lived and single-agent scoped for exactly that
      // reason — a URL is the most loggable place a credential can sit.
      const ws = new WebSocket(`${browserSocketUrl(input.wsUrl, globalThis.location)}?token=${encodeURIComponent(input.token)}`);
      this.ws = ws;
      const failed = () => reject(new Error("Could not reach the voice service."));
      ws.addEventListener("open", () => {
        if (this.stopped) { reject(new Error("Call ended.")); return; }
        ws.send(JSON.stringify({ type: "start", agentSlug: input.agentSlug }));
        resolve();
      });
      ws.addEventListener("error", failed);
      ws.addEventListener("close", (event) => {
        // A close before the call went live is the failure the user sees, so
        // carry the code/reason — it separates "runtime refused the socket"
        // from "never reached it", which a bare generic message hides.
        if (this.status === "connecting") {
          const error = new Error(
            `The voice connection closed before the call started (code ${event.code}${
              event.reason ? `: ${event.reason}` : ""
            }).`,
          );
          this.events.onError?.(error.message);
          reject(error);
        }
        // Settle an in-flight connect even when the user cancelled it.
        reject(new Error("Call ended."));
        void this.stop();
      });
      ws.addEventListener("message", (event) => this.onServerMessage(String(event.data)));
    });
  }

  private onServerMessage(raw: string): void {
    if (this.stopped) return;
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }
    switch (msg.type) {
      case "ready":
        this.events.onReady?.(Array.isArray(msg.withheldTools) ? (msg.withheldTools as string[]) : []);
        return;
      case "audio":
        if (typeof msg.audio === "string") this.enqueueAudio(msg.audio);
        return;
      case "clear":
        // Barge-in: the user started talking. Everything already scheduled is
        // the sentence they interrupted, so drop it — otherwise they keep
        // hearing it for as long as we buffered ahead.
        this.stopPlayback();
        return;
      case "transcript":
        if (typeof msg.text === "string" && (msg.role === "user" || msg.role === "assistant")) {
          this.events.onTranscript?.(msg.role, msg.text);
        }
        return;
      case "error":
        if (typeof msg.error === "string") this.events.onError?.(msg.error);
        return;
      default:
        return;
    }
  }

  private async startCapture(): Promise<void> {
    const context = new AudioContext({ sampleRate: VOICE_SAMPLE_RATE });
    this.captureContext = context;
    const moduleUrl = URL.createObjectURL(
      new Blob([CAPTURE_WORKLET], { type: "application/javascript" }),
    );
    try {
      await context.audioWorklet.addModule(moduleUrl);
    } finally {
      URL.revokeObjectURL(moduleUrl);
    }
    if (this.stopped) return;
    const source = context.createMediaStreamSource(this.mediaStream!);
    const node = new AudioWorkletNode(context, "capture-processor");
    node.port.onmessage = (event: MessageEvent<Float32Array>) => {
      if (this.stopped || this.ws?.readyState !== WebSocket.OPEN) return;
      // Silence queued pre-mute frames too, while keeping VAD's audio clock
      // moving so an utterance can finish after the user presses Mute.
      const samples = this.muted ? new Float32Array(event.data.length) : event.data;
      const now = performance.now();
      if (now - this.lastLevelAt >= 50) {
        this.lastLevelAt = now;
        const meanSquare = samples.reduce((sum, value) => sum + value * value, 0) / Math.max(1, samples.length);
        this.events.onAudioLevel?.(Math.min(1, Math.sqrt(meanSquare) * 5));
      }
      this.ws.send(
        JSON.stringify({ type: "audio", audio: floatToPcm16Base64(samples) }),
      );
    };
    source.connect(node);
    // The worklet emits nothing, but an unconnected node is not guaranteed to
    // be pulled by the graph — routing it to the destination keeps it running.
    node.connect(context.destination);
    this.sourceNode = source;
    this.workletNode = node;
  }

  /**
   * Schedule a chunk immediately after whatever is already queued.
   *
   * A running cursor rather than "play on arrival" is what removes the gaps:
   * chunks arrive in bursts, and starting each one at `currentTime` would make
   * them overlap, while waiting for `onended` would leave audible seams.
   */
  private enqueueAudio(base64: string): void {
    const samples = pcm16Base64ToFloat(base64);
    if (samples.length === 0) return;
    const context = this.ensurePlaybackContext();
    const buffer = context.createBuffer(1, samples.length, VOICE_SAMPLE_RATE);
    buffer.copyToChannel(samples, 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    // If the queue has drained, restart from now — plus a small cushion, so a
    // late chunk does not get scheduled in the past and dropped.
    const startAt = Math.max(this.nextStartTime, context.currentTime + 0.02);
    source.start(startAt);
    this.nextStartTime = startAt + buffer.duration;
    this.scheduled.add(source);
    source.onended = () => this.scheduled.delete(source);
  }

  private ensurePlaybackContext(): AudioContext {
    if (!this.playbackContext) {
      this.playbackContext = new AudioContext({ sampleRate: VOICE_SAMPLE_RATE });
      this.nextStartTime = 0;
    }
    return this.playbackContext;
  }

  private stopPlayback(): void {
    for (const source of this.scheduled) {
      try {
        source.stop();
      } catch {
        /* already finished */
      }
    }
    this.scheduled.clear();
    this.nextStartTime = 0;
  }

  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    this.setStatus("closed");
    this.events.onAudioLevel?.(0);
    this.stopPlayback();
    if (this.ws?.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify({ type: "stop" }));
      } catch {
        /* closing anyway */
      }
    }
    try {
      this.ws?.close();
    } catch {
      /* already closed */
    }
    this.ws = null;

    this.workletNode?.port.close();
    this.workletNode?.disconnect();
    this.sourceNode?.disconnect();
    this.workletNode = null;
    this.sourceNode = null;

    // Releasing the tracks is what turns off the browser's recording indicator.
    // Leaving it on after a call looks like we are still listening.
    for (const track of this.mediaStream?.getTracks() ?? []) track.stop();
    this.mediaStream = null;

    await this.captureContext?.close().catch(() => undefined);
    await this.playbackContext?.close().catch(() => undefined);
    this.captureContext = null;
    this.playbackContext = null;
  }
}
