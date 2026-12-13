/**
 * Terminal (local edition): the shells people type into, each inside one
 * agent's command sandbox.
 *
 * This file is the part that knows nothing about sandboxes: it keeps one
 * shell per agent and person, carries bytes between it and the browser's
 * socket, and keeps it running while nobody looks (terminal-shell.ts starts
 * the shell; server.ts decides who may open the socket).
 *
 * The shell needs a terminal device to behave like one (line editing,
 * Ctrl-C, full-screen programs). Node cannot make one without a native
 * module, and the sandbox gives every command a session of its own with no
 * terminal (`--new-session`, so a command cannot type into the server's). So
 * the device is made INSIDE the sandbox, by a few lines of Python
 * (`PTY_HELPER`) that every image already carries: it starts the shell on a
 * new terminal device and carries bytes between that and its own stdin and
 * stdout, which are plain pipes to this server. The sandbox's arguments are
 * exactly an agent's command's, and nothing here needs a compiler.
 *
 * To the helper, on stdin: frames of one byte (0 = what was typed, 1 = the
 * window's size as two 16-bit numbers, rows then columns), a 32-bit length,
 * and that many bytes. From it, on stdout: what the terminal shows, as it is.
 *
 * To the browser, on the socket: binary frames are what the terminal shows,
 * text frames are JSON (`ready`, `exit`, `error`). From it: binary frames are
 * what was typed, text frames are JSON (`resize`, `end`).
 */

import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { statSync } from "node:fs";
import { join } from "node:path";

import type { RawData, WebSocket } from "ws";

import { sanitizeWorkspaceSegment } from "./config.js";

export const TERMINAL_PATH = "/terminal";

/** How much of what a shell printed is kept for a window that opens later. */
const SCROLLBACK_BYTES = 256 * 1024;
/** Shells running at once. Past it the one left alone longest is ended. */
const MAX_SHELLS = 8;
/** How long a new shell takes to be ready for its first change of size. */
const SETTLED_MS = 2_000;
/** A shell nobody has looked at for this long is ended. */
const UNWATCHED_MS = 12 * 60 * 60_000;

export const PTY_HELPER = String.raw`
import fcntl, os, pty, select, signal, struct, sys, termios, time

def window(rows, cols):
    return struct.pack("HHHH", rows, cols, 0, 0)

def main():
    env = os.environ
    rows = int(env.pop("AGENT_OS_PTY_ROWS", "") or 24)
    cols = int(env.pop("AGENT_OS_PTY_COLS", "") or 80)
    shell = env.pop("AGENT_OS_PTY_SHELL", "") or "/bin/bash"
    env.pop("AGENT_OS_PTY_HELPER", None)
    env.pop("AGENT_OS_PTY_CWD", None)
    pid, master = pty.fork()
    if pid == 0:
        try:
            fcntl.ioctl(0, termios.TIOCSWINSZ, window(rows, cols))
        except OSError:
            pass
        args = [shell, "-i"]
        if os.path.basename(shell) == "bash":
            # Not the system's settings, which would replace the prompt given
            # here with one that names a user and a machine. The person's own,
            # if they made any, are read once, before the first prompt.
            args = [shell, "--norc", "-i"]
            env.setdefault("PROMPT_COMMAND", "unset PROMPT_COMMAND; [ -f ~/.bashrc ] && . ~/.bashrc")
        try:
            os.execvpe(shell, args, env)
        except OSError as error:
            os.write(2, ("could not start %s: %s\r\n" % (shell, error)).encode())
            os._exit(127)

    stdin, stdout = 0, 1
    os.set_blocking(master, False)
    typed = b""    # frames not yet whole
    waiting = b""  # typed bytes the terminal has not taken yet
    while True:
        reading = [master] if len(waiting) > 1048576 else [master, stdin]
        try:
            readable, writable, _ = select.select(reading, [master] if waiting else [], [])
        except InterruptedError:
            continue
        if master in readable:
            try:
                shown = os.read(master, 65536)
            except BlockingIOError:
                shown = None
            except OSError:
                break  # the shell ended
            if shown == b"":
                break
            while shown:
                shown = shown[os.write(stdout, shown):]
        if master in writable and waiting:
            try:
                waiting = waiting[os.write(master, waiting[:4096]):]
            except BlockingIOError:
                pass
            except OSError:
                break
        if stdin in readable:
            chunk = os.read(stdin, 65536)
            if not chunk:
                break  # the server let go: end the shell
            typed += chunk
            while len(typed) >= 5:
                kind, length = typed[0], struct.unpack(">I", typed[1:5])[0]
                if len(typed) < 5 + length:
                    break
                body, typed = typed[5:5 + length], typed[5 + length:]
                if kind == 0:
                    waiting += body
                elif kind == 1 and length == 4:
                    rows, cols = struct.unpack(">HH", body)
                    try:
                        fcntl.ioctl(master, termios.TIOCSWINSZ, window(rows, cols))
                    except OSError:
                        pass

    try:
        os.close(master)  # hangs up the terminal: the shell and what it runs are told to end
    except OSError:
        pass
    code = 0
    for _ in range(30):
        try:
            done, status = os.waitpid(pid, os.WNOHANG)
        except ChildProcessError:
            break
        if done:
            code = os.waitstatus_to_exitcode(status)
            break
        time.sleep(0.1)
    else:
        try:
            os.kill(pid, signal.SIGKILL)
        except OSError:
            pass
    sys.exit(code if 0 <= code < 256 else 1)

main()
`;

export type TerminalRequest = {
  agentSlug: string;
  /** The person, already made safe for a path (`sanitizeWorkspaceSegment`). */
  user: string;
  /** The conversation the terminal was opened from, to start in its folder. */
  thread: string | null;
  cols: number;
  rows: number;
};

type Shell = {
  process: ChildProcessWithoutNullStreams;
  sockets: Set<WebSocket>;
  scrollback: Buffer[];
  scrollbackBytes: number;
  startedAt: number;
  /** Set once the shell has ended. */
  exit: number | undefined;
  /** When the last window on it closed; null while one is open. */
  unwatchedSince: number | null;
  cols: number;
  rows: number;
};

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Where the shell starts: the folder of the conversation it was opened from
 * (where the agent has been working for this person), else the person's
 * folder, else the agent's.
 */
export function terminalStartFolder(agentRoot: string, user: string, thread: string | null): string {
  const personal = join(agentRoot, "users", user, "workspace");
  const conversation = thread ? sanitizeWorkspaceSegment(thread, "") : "";
  if (conversation && isDirectory(join(personal, conversation))) return join(personal, conversation);
  return isDirectory(personal) ? personal : agentRoot;
}

function frame(kind: 0 | 1, body: Buffer): Buffer {
  const head = Buffer.alloc(5);
  head[0] = kind;
  head.writeUInt32BE(body.length, 1);
  return Buffer.concat([head, body]);
}

function sizeFrame(rows: number, cols: number): Buffer {
  const body = Buffer.alloc(4);
  body.writeUInt16BE(rows, 0);
  body.writeUInt16BE(cols, 2);
  return frame(1, body);
}

/** A window size a terminal can have, whatever the address said. */
export function terminalSize(value: unknown, fallback: number): number {
  const number = typeof value === "string" ? Number.parseInt(value, 10) : typeof value === "number" ? value : Number.NaN;
  return Number.isInteger(number) && number >= 2 && number <= 1000 ? number : fallback;
}

function toBuffer(data: RawData): Buffer {
  if (Buffer.isBuffer(data)) return data;
  if (Array.isArray(data)) return Buffer.concat(data);
  return Buffer.from(data);
}

const OPEN = 1;

function tell(socket: WebSocket, message: Record<string, unknown>): void {
  if (socket.readyState !== OPEN) return;
  try {
    socket.send(JSON.stringify(message));
  } catch {
    // The window is gone.
  }
}

export type Terminals = {
  /** Give this socket the person's shell for this agent: the one running, or a new one. */
  attach: (socket: WebSocket, request: TerminalRequest) => void;
  /** Shells running now. */
  count: () => number;
  /** End every shell (the server is stopping, or a test is over). */
  endAll: () => void;
};

export function createTerminals(options: {
  /** Starts the helper in the agent's sandbox. Throws, with words a person can read, when it cannot. */
  start: (request: TerminalRequest) => ChildProcessWithoutNullStreams;
  now?: () => number;
  maxShells?: number;
}): Terminals {
  const now = options.now ?? Date.now;
  const maxShells = options.maxShells ?? MAX_SHELLS;
  const shells = new Map<string, Shell>();

  function running(): [string, Shell][] {
    return [...shells.entries()].filter(([, shell]) => shell.exit === undefined);
  }

  function end(shell: Shell): void {
    if (shell.exit !== undefined) return;
    // The helper ends the shell when its input closes. Not for ever, though.
    shell.process.stdin.end();
    setTimeout(() => {
      if (shell.exit === undefined) shell.process.kill("SIGKILL");
    }, 3_000).unref();
  }

  function resize(shell: Shell, cols: number, rows: number): void {
    if (shell.exit !== undefined || (shell.cols === cols && shell.rows === rows)) return;
    shell.cols = cols;
    shell.rows = rows;
    shell.process.stdin.write(sizeFrame(rows, cols));
  }

  function begin(key: string, request: TerminalRequest): Shell {
    const shell: Shell = {
      process: options.start(request),
      sockets: new Set(),
      scrollback: [],
      scrollbackBytes: 0,
      startedAt: now(),
      exit: undefined,
      unwatchedSince: null,
      cols: request.cols,
      rows: request.rows,
    };
    const show = (chunk: Buffer) => {
      shell.scrollback.push(chunk);
      shell.scrollbackBytes += chunk.length;
      while (shell.scrollbackBytes > SCROLLBACK_BYTES && shell.scrollback.length > 1) {
        shell.scrollbackBytes -= shell.scrollback.shift()?.length ?? 0;
      }
      for (const socket of shell.sockets) {
        if (socket.readyState === OPEN) socket.send(chunk, { binary: true });
      }
    };
    const ended = (code: number) => {
      if (shell.exit !== undefined) return;
      shell.exit = code;
      for (const socket of shell.sockets) tell(socket, { type: "exit", code });
      // Nobody is looking and there is nothing left to come back to.
      if (shell.sockets.size === 0 && shells.get(key) === shell) shells.delete(key);
    };
    shell.process.stdout.on("data", show);
    // What the sandbox itself has to say (it could not start, say) belongs on screen too.
    shell.process.stderr.on("data", show);
    shell.process.stdin.on("error", () => undefined);
    shell.process.on("error", (error) => {
      show(Buffer.from(`\r\n${error.message}\r\n`));
      ended(1);
    });
    shell.process.on("exit", (code) => ended(code ?? 1));
    shells.set(key, shell);
    return shell;
  }

  /** Room for one more: the shell left alone longest goes, if every place is taken. */
  function makeRoom(): boolean {
    const live = running();
    if (live.length < maxShells) return true;
    const unwatched = live
      .filter(([, shell]) => shell.unwatchedSince !== null)
      .sort(([, a], [, b]) => (a.unwatchedSince ?? 0) - (b.unwatchedSince ?? 0))[0];
    if (!unwatched) return false;
    end(unwatched[1]);
    shells.delete(unwatched[0]);
    return true;
  }

  const sweep = setInterval(() => {
    for (const [key, shell] of shells) {
      if (shell.unwatchedSince === null || now() - shell.unwatchedSince < UNWATCHED_MS) continue;
      end(shell);
      shells.delete(key);
    }
  }, 60_000);
  sweep.unref();

  function attach(socket: WebSocket, request: TerminalRequest): void {
    const key = `${request.agentSlug}\n${request.user}`;
    let shell = shells.get(key);
    let fresh = false;
    if (!shell || shell.exit !== undefined) {
      shells.delete(key);
      if (!makeRoom()) {
        tell(socket, { type: "error", error: "Too many terminals are open. Close one and try again." });
        socket.close();
        return;
      }
      try {
        shell = begin(key, request);
      } catch (error) {
        tell(socket, { type: "error", error: error instanceof Error ? error.message : String(error) });
        socket.close();
        return;
      }
      fresh = true;
    }
    const mine = shell;
    mine.sockets.add(socket);
    mine.unwatchedSince = null;
    tell(socket, { type: "ready", fresh });
    if (!fresh) {
      if (mine.scrollbackBytes > 0) socket.send(Buffer.concat(mine.scrollback), { binary: true });
      if (now() - mine.startedAt > SETTLED_MS) {
        // A full-screen program draws again when the size changes, and a new
        // window has none of what it drew before: change it, then set it right.
        resize(mine, request.cols, Math.max(2, request.rows - 1));
      }
      // Not for a shell that is still starting: told of a new size before
      // its first prompt, bash draws that prompt twice.
      resize(mine, request.cols, request.rows);
    }

    socket.on("message", (data: RawData, isBinary: boolean) => {
      if (mine.exit !== undefined) return;
      if (isBinary) {
        mine.process.stdin.write(frame(0, toBuffer(data)));
        return;
      }
      let message: { type?: unknown; cols?: unknown; rows?: unknown } | null;
      try {
        message = JSON.parse(toBuffer(data).toString("utf8")) as { type?: unknown; cols?: unknown; rows?: unknown } | null;
      } catch {
        return;
      }
      if (message?.type === "resize") {
        resize(mine, terminalSize(message.cols, mine.cols), terminalSize(message.rows, mine.rows));
      } else if (message?.type === "end") {
        end(mine);
      }
    });
    const gone = () => {
      mine.sockets.delete(socket);
      if (mine.sockets.size > 0) return;
      mine.unwatchedSince = now();
      if (mine.exit !== undefined && shells.get(key) === mine) shells.delete(key);
    };
    socket.on("close", gone);
    socket.on("error", gone);
  }

  return {
    attach,
    count: () => running().length,
    endAll: () => {
      clearInterval(sweep);
      for (const [, shell] of shells) end(shell);
      shells.clear();
    },
  };
}
