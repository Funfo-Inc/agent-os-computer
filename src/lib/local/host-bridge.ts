import "server-only";

import { request } from "node:http";

/**
 * The machine outside the VM, when the web app runs inside one.
 *
 * `local/up.sh` runs the web app on the Mac itself, where it can ask Docker
 * for the agent computer's shell and start the Codex and Claude Code tools
 * directly. The Mac app runs the web app inside its VM instead, and those
 * things stay outside: the process that runs the VM offers them over a small
 * private service (`local/mac/vm/Sources/agentos-vm/Bridge.swift`).
 *
 * The service is a socket file that the VM shares into this container and no
 * other, so the agent computer cannot reach it, plus a secret made at start.
 *
 * Null when the web app runs on the Mac itself.
 */
export function hostBridge(): { socket: string; secret: string } | null {
  const socket = process.env.LOCAL_HOST_BRIDGE_SOCKET?.trim();
  const secret = process.env.LOCAL_HOST_BRIDGE_SECRET?.trim();
  return socket && secret ? { socket, secret } : null;
}

/** Ask the bridge. `body` makes it a POST. Throws when it does not answer with 200. */
export function bridgeRequest<T>(path: string, body?: unknown, timeoutMs = 20_000): Promise<T> {
  const bridge = hostBridge();
  if (!bridge) return Promise.reject(new Error("This edition has no host bridge."));
  const payload = body === undefined ? null : Buffer.from(JSON.stringify(body));
  return new Promise<T>((resolve, reject) => {
    const req = request(
      {
        socketPath: bridge.socket,
        path,
        method: payload ? "POST" : "GET",
        headers: {
          Authorization: `Bearer ${bridge.secret}`,
          ...(payload ? { "Content-Type": "application/json", "Content-Length": payload.length } : {}),
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          let answer: (T & { error?: string }) | null = null;
          try {
            answer = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          } catch {
            // handled below
          }
          if (res.statusCode !== 200 || !answer) {
            reject(new Error(answer?.error ?? `The host bridge answered ${res.statusCode}`));
          } else {
            resolve(answer);
          }
        });
        res.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error("The host bridge did not answer in time")));
    req.on("error", reject);
    req.end(payload ?? undefined);
  });
}
