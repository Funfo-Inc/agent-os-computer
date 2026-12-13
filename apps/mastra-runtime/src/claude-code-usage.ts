import { execFile } from "node:child_process";

import { CLAUDE_CODE_LIST_ARGS } from "./claude-code-commands.js";
import { cliToolCommand } from "./cli-signin.js";
import type { RuntimeEnv } from "./config.js";

const requestId = "agent-os-plan-usage";

type Usage = {
  windows: { minutes: number; percent: number; resetsAt: number | null }[];
  recentRequests: { day: number; week: number } | null;
};

/**
 * The environment the usage check runs Claude Code with. The sign-in driver
 * turns off all of Claude Code's background traffic, and under that switch
 * Claude Code 2.1.336 does not fetch plan usage: it answers with
 * `rate_limits: null`, or with a figure an earlier fetch saved, never a new
 * one. This check exists to fetch it, so it keeps only the narrower switches
 * that still keep telemetry, error reports, the bug command and updates off.
 */
export function usageCheckEnv(base: Record<string, string>): Record<string, string> {
  const { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: _broad, ...rest } = base;
  return { ...rest, DISABLE_TELEMETRY: "1", DISABLE_ERROR_REPORTING: "1", DISABLE_BUG_COMMAND: "1", DISABLE_AUTOUPDATER: "1" };
}

/** Return only overall quota windows and request counts. /usage also contains private session details. */
export function readUsageAnswer(stdout: string): Usage {
  for (const line of stdout.split("\n")) {
    if (!line.includes(requestId)) continue;
    let message;
    try { message = JSON.parse(line); } catch { continue; }
    const reply = message?.response;
    if (message?.type !== "control_response" || reply?.request_id !== requestId || reply.subtype !== "success") continue;
    const limits = reply.response?.rate_limits;
    const windows = (["five_hour", "seven_day"] as const).flatMap((key) => {
      const window = limits?.[key];
      const percent = window?.utilization;
      if (typeof percent !== "number" || !Number.isFinite(percent) || percent < 0 || percent > 100) return [];
      const reset = typeof window.resets_at === "string" ? Date.parse(window.resets_at) : NaN;
      return [{ minutes: key === "five_hour" ? 300 : 10080, percent, resetsAt: Number.isFinite(reset) ? reset : null }];
    });
    const day = reply.response?.behaviors?.day?.request_count;
    const week = reply.response?.behaviors?.week?.request_count;
    const recentRequests = Number.isSafeInteger(day) && day >= 0 && Number.isSafeInteger(week) && week >= day
      ? { day, week } : null;
    return { windows, recentRequests };
  }
  return { windows: [], recentRequests: null };
}

export async function readClaudePlanUsage(env: RuntimeEnv, agentSlug: string, token: string | null) {
  const run = cliToolCommand(env, "claude-code", agentSlug, [
    ...CLAUDE_CODE_LIST_ARGS, "--setting-sources", "", "--no-session-persistence", "--disable-slash-commands",
  ]);
  if (!run) return { windows: [], recentRequests: null };
  const childEnv = usageCheckEnv(run.env);
  // The cloud uses the current per-agent connection. On the Mac the genuine CLI reads its own sign-in.
  if (token) childEnv.CLAUDE_CODE_OAUTH_TOKEN = token;
  return new Promise<Usage>((resolve) => {
    const child = execFile(run.command, run.args, {
      cwd: run.cwd, env: childEnv, timeout: 12_000, killSignal: "SIGKILL", maxBuffer: 512 * 1024,
    }, (error, stdout) => resolve(readUsageAnswer(error ? "" : stdout)));
    child.stdin?.on("error", () => {});
    child.stdin?.end(JSON.stringify({
      type: "control_request", request_id: requestId, request: { subtype: "get_usage", skip_behaviors: !token },
    }) + "\n");
  });
}
