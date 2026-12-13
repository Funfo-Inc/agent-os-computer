"use client";

import "@xterm/xterm/css/xterm.css";

import { FitAddon } from "@xterm/addon-fit";
import { Terminal, type ITheme } from "@xterm/xterm";
import * as React from "react";

import { browserSocketUrl } from "@/lib/runtime/browser-socket-url";

/**
 * What the terminal itself says, between the shell's own lines. Passed in,
 * already translated: this file is loaded only when a terminal opens.
 */
export type TerminalWords = {
  ended: string;
  lost: string;
};

type Props = {
  agentSlug: string;
  /** The conversation the terminal was opened from: the shell starts in its folder. */
  threadId: string | null;
  /** Counts up each time the person asks for a new shell. */
  restart: number;
  words: TerminalWords;
};

const OPEN = 1;

/** A CSS colour as `#rrggbb`. The app's colours are `oklch(…)`, which only the browser can read. */
function hex(color: string, fallback: string): string {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const pen = canvas.getContext("2d");
    if (!pen) return fallback;
    pen.fillStyle = fallback;
    pen.fillRect(0, 0, 1, 1);
    pen.fillStyle = color;
    pen.fillRect(0, 0, 1, 1);
    const [red, green, blue] = pen.getImageData(0, 0, 1, 1).data;
    return `#${[red, green, blue].map((part) => (part ?? 0).toString(16).padStart(2, "0")).join("")}`;
  } catch {
    return fallback;
  }
}

/** Sixteen colours that read on a light page, and sixteen for a dark one. */
const LIGHT: ITheme = {
  black: "#1f2328", red: "#cf222e", green: "#116329", yellow: "#7d4e00", blue: "#0969da", magenta: "#8250df",
  cyan: "#1b7c83", white: "#6e7781", brightBlack: "#57606a", brightRed: "#a40e26", brightGreen: "#1a7f37",
  brightYellow: "#633c01", brightBlue: "#218bff", brightMagenta: "#a475f9", brightCyan: "#3192aa", brightWhite: "#8c959f",
};
const DARK: ITheme = {
  black: "#484f58", red: "#ff7b72", green: "#3fb950", yellow: "#d29922", blue: "#58a6ff", magenta: "#bc8cff",
  cyan: "#39c5cf", white: "#b1bac4", brightBlack: "#6e7681", brightRed: "#ffa198", brightGreen: "#56d364",
  brightYellow: "#e3b341", brightBlue: "#79c0ff", brightMagenta: "#d2a8ff", brightCyan: "#56d4dd", brightWhite: "#f0f6fc",
};

/** The page's own colours for the terminal: it sits in a card like everything else. */
function themeFor(element: HTMLElement): ITheme {
  const style = getComputedStyle(element);
  const background = hex(style.backgroundColor, "#ffffff");
  const foreground = hex(style.color, "#1f2328");
  const dark = Number.parseInt(background.slice(1, 3), 16) + Number.parseInt(background.slice(3, 5), 16) +
    Number.parseInt(background.slice(5, 7), 16) < 384;
  return {
    ...(dark ? DARK : LIGHT),
    background,
    foreground,
    cursor: foreground,
    cursorAccent: background,
    selectionBackground: dark ? "#3a4a66" : "#b6d6fd",
  };
}

/**
 * One agent's shell, drawn in the page. It asks the web app for a pass, opens
 * the agent computer's terminal socket with it, and carries keys one way and
 * the screen the other (apps/mastra-runtime/src/terminal.ts). The shell keeps
 * running while this is not on screen: opening it again shows what it missed.
 */
export default function TerminalView({ agentSlug, threadId, restart, words }: Props) {
  const holder = React.useRef<HTMLDivElement | null>(null);
  const restartShell = React.useRef<(() => void) | null>(null);
  const wordsRef = React.useRef(words);
  React.useEffect(() => {
    wordsRef.current = words;
  }, [words]);

  React.useEffect(() => {
    const element = holder.current;
    if (!element) return;
    const terminal = new Terminal({
      cursorBlink: true,
      fontFamily: 'ui-monospace, "SF Mono", SFMono-Regular, Menlo, Monaco, Consolas, monospace',
      fontSize: 12,
      lineHeight: 1.25,
      scrollback: 5000,
      macOptionIsMeta: true,
      theme: themeFor(element),
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(element);
    const fitNow = () => {
      // Hidden, or not laid out yet: there is no size to fit to.
      if (element.clientWidth > 0 && element.clientHeight > 0) fit.fit();
    };
    fitNow();
    terminal.focus();

    const encoder = new TextEncoder();
    let socket: WebSocket | null = null;
    let gone = false;
    /** Set while there is no shell: the next key starts or finds one. */
    let waiting: "ended" | "lost" | null = null;
    /** The person asked for a new shell: start one as soon as this one has ended. */
    let restarting = false;
    let tries = 0;
    let retry: ReturnType<typeof setTimeout> | null = null;
    /** Counts the tries to connect, so one that was overtaken by a newer one stops. */
    let attempt = 0;

    const say = (text: string) => terminal.write(`\r\n\x1b[2m${text}\x1b[0m\r\n`);

    const lost = (reason?: string) => {
      if (gone) return;
      if (!reason && tries < 3) {
        tries += 1;
        retry = setTimeout(() => void connect(), 400 * tries);
        return;
      }
      waiting = "lost";
      say(reason ? `${reason}\r\n${wordsRef.current.lost}` : wordsRef.current.lost);
    };

    const connect = async () => {
      waiting = null;
      attempt += 1;
      const mine = attempt;
      // One window on the shell at a time: two would each draw what it shows.
      const before = socket;
      socket = null;
      before?.close();
      try {
        const response = await fetch(`/api/agents/${encodeURIComponent(agentSlug)}/terminal/token`, { method: "POST" });
        const pass = (await response.json().catch(() => null)) as { wsUrl?: string; token?: string; error?: string } | null;
        if (gone || mine !== attempt) return;
        if (!response.ok || !pass?.wsUrl || !pass.token) {
          lost(pass?.error ?? `The terminal answered ${response.status}.`);
          return;
        }
        const thread = threadId ? `&thread=${encodeURIComponent(threadId)}` : "";
        const opened = new WebSocket(
          `${browserSocketUrl(pass.wsUrl, globalThis.location)}?token=${encodeURIComponent(pass.token)}&cols=${terminal.cols}&rows=${terminal.rows}${thread}`,
        );
        opened.binaryType = "arraybuffer";
        socket = opened;
        opened.onmessage = (event) => {
          if (typeof event.data !== "string") {
            terminal.write(new Uint8Array(event.data as ArrayBuffer));
            return;
          }
          let message: { type?: string; fresh?: boolean; error?: string } | null;
          try {
            message = JSON.parse(event.data) as { type?: string; fresh?: boolean; error?: string } | null;
          } catch {
            return;
          }
          if (message?.type === "ready") {
            tries = 0;
            // A shell that was already running sends what it showed so far:
            // start from an empty screen so nothing appears twice.
            if (!message.fresh) terminal.reset();
          } else if (message?.type === "exit") {
            if (restarting) {
              restarting = false;
              terminal.reset();
              void connect();
            } else {
              waiting = "ended";
              say(wordsRef.current.ended);
            }
          } else if (message?.type === "error") {
            waiting = "lost";
            say(`${message.error ?? ""}\r\n${wordsRef.current.lost}`);
          }
        };
        opened.onclose = () => {
          if (gone || socket !== opened) return;
          socket = null;
          if (waiting === null) lost();
        };
      } catch (error) {
        if (mine === attempt) lost(error instanceof Error ? error.message : String(error));
      }
    };

    const send = (bytes: Uint8Array) => {
      if (waiting) {
        // No shell: any key asks for one.
        void connect();
        return;
      }
      if (socket?.readyState === OPEN) socket.send(bytes);
    };
    const typed = terminal.onData((text) => send(encoder.encode(text)));
    const typedBytes = terminal.onBinary((text) => send(Uint8Array.from(text, (character) => character.charCodeAt(0) & 255)));
    const resized = terminal.onResize(({ cols, rows }) => {
      if (socket?.readyState === OPEN) socket.send(JSON.stringify({ type: "resize", cols, rows }));
    });
    // Ctrl-` opens and closes the terminal: leave it to the page.
    terminal.attachCustomKeyEventHandler((event) => !(event.ctrlKey && event.key === "`"));

    restartShell.current = () => {
      if (waiting || socket?.readyState !== OPEN) {
        terminal.reset();
        void connect();
        return;
      }
      restarting = true;
      socket.send(JSON.stringify({ type: "end" }));
    };

    const sizeWatch = new ResizeObserver(fitNow);
    sizeWatch.observe(element);
    // Light and dark are a class on <html>: take the page's colours again when it changes.
    const themeWatch = new MutationObserver(() => {
      terminal.options.theme = themeFor(element);
    });
    themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "data-theme", "style"] });

    void connect();

    return () => {
      gone = true;
      restartShell.current = null;
      if (retry) clearTimeout(retry);
      sizeWatch.disconnect();
      themeWatch.disconnect();
      typed.dispose();
      typedBytes.dispose();
      resized.dispose();
      // Only this window lets go: the shell keeps running on the agent computer.
      socket?.close();
      terminal.dispose();
    };
  }, [agentSlug, threadId]);

  // Only when the count has moved. (Not "every run but the first": React runs
  // an effect twice in development, and the second run would start a second
  // shell's worth of drawing.)
  const seenRestart = React.useRef(restart);
  React.useEffect(() => {
    if (seenRestart.current === restart) return;
    seenRestart.current = restart;
    restartShell.current?.();
  }, [restart]);

  return <div ref={holder} className="h-full min-h-0 w-full overflow-hidden bg-card text-card-foreground" />;
}
