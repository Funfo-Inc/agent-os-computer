import assert from "node:assert/strict";
import { rememberThreadLocale } from "./channel-error-copy.js";
import { afterEach, describe, it } from "node:test";

import { createLarkAdapter } from "@larksuite/vercel-chat-adapter";
import type { MastraCompositeStore } from "@mastra/core/storage";

import { threadLocale } from "./channel-error-copy.js";
import {
  agentosHandlers,
  cardToLarkMarkdown,
  disconnectChannelAdapters,
  slackTypingStatus,
  formatTeamsToolCall,
  getLarkConnectError,
  guardLarkConnect,
  isLarkConnectRetrying,
  patchLarkCardMarkdown,
  patchLarkOutboundFiles,
  patchLarkPlainFontTags,
  hasExternalChannel,
  reconnectLarkChannel,
  resolveChannelsForAgent,
  teamsSecretKeys,
} from "./channels.js";
import { larkCardMessage } from "./lark-card.js";

// Shapes mirror @mastra/core's channel formatting helpers (formatToolRunning /
// formatToolResult / formatToolApproval), which post BARE chat-SDK card
// elements — the exact messages that used to reach Lark as empty bubbles.
const runningCard = {
  type: "card",
  children: [{ type: "text", content: "*freee_api_get* `hr` ⋯" }],
};
const approvalCard = {
  type: "card",
  children: [
    { type: "text", content: "*freee_api_post* `hr`" },
    { type: "text", content: "Requires approval to run." },
    {
      type: "actions",
      children: [
        { type: "button", id: "tool_approve:x", label: "Approve", style: "primary" },
        { type: "button", id: "tool_deny:x", label: "Deny", style: "danger" },
      ],
    },
  ],
};

describe("agentosHandlers", () => {
  it("stamps the run with the turn's context and its reader's language", async () => {
    const delivery = {
      turn: { id: "turn-1", locale: "ja" },
      requestContext: { tenant_id: "t1", user_id: "u1" },
      instructions: "Reply in the group.",
    };
    const context = new Map<string, unknown>();
    const requestContext = { set: (key: string, value: unknown) => context.set(key, value) };
    let handled = false;
    const handle = agentosHandlers().onMention as unknown as (
      thread: unknown,
      message: unknown,
      defaultHandler: () => Promise<void>,
      ctx: unknown,
    ) => Promise<void>;
    await handle({ id: "agentos:group:g1" }, { id: "m1", raw: { delivery, binding: { turnId: "turn-1" } } }, async () => {
      handled = true;
    }, { requestContext });
    assert.equal(handled, true);
    assert.equal(context.get("tenant_id"), "t1");
    assert.equal(context.get("locale"), "ja");
    assert.equal(threadLocale("agentos", "agentos:group:g1"), "ja", "an error post to this thread reads in Japanese too");
  });
});

describe("cardToLarkMarkdown", () => {
  it("renders tool-progress card text", () => {
    assert.equal(cardToLarkMarkdown(runningCard), "*freee_api_get* `hr` ⋯");
  });

  it("renders approval cards as inert text without buttons", () => {
    assert.equal(
      cardToLarkMarkdown(approvalCard),
      "*freee_api_post* `hr`\nRequires approval to run.",
    );
  });

  it("renders title, bold text, links, fields and sections", () => {
    const md = cardToLarkMarkdown({
      type: "card",
      title: "Report",
      subtitle: "Daily",
      children: [
        { type: "text", content: "failed", style: "bold" },
        { type: "link", label: "Open", url: "https://example.com" },
        {
          type: "section",
          children: [{ type: "field", label: "Status", value: "ok" }],
        },
      ],
    });
    assert.equal(md, "**Report**\nDaily\n**failed**\n[Open](https://example.com)\nStatus: ok");
  });
});

// The REAL adapter, so its own post/edit routing is what runs; only the
// connected channel is faked (set directly — initialize() would dial Lark).
const makeAdapter = () => {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  const record =
    (method: string) =>
    async (...args: unknown[]) => {
      calls.push({ method, args });
      return { messageId: "om_new" };
    };
  const adapter = createLarkAdapter({ appId: "cli_test", appSecret: "secret", domain: "feishu" });
  (adapter as unknown as { channel: unknown }).channel = {
    send: record("send"),
    editMessage: record("editMessage"),
    updateCard: record("updateCard"),
  };
  return { adapter, calls };
};
const threadId = "lark:oc_chat:om_root";

describe("patchLarkCardMarkdown", () => {
  it("posts an approval card as inert text, where the unpatched adapter sends buttons", async () => {
    const unpatched = makeAdapter();
    await unpatched.adapter.postMessage(threadId, approvalCard as never);
    const sentCard = unpatched.calls[0]?.args[1] as { card?: unknown };
    assert.ok(sentCard.card, "0.3.0 renders an interactive card on its own — the reason for the patch");

    const { adapter, calls } = makeAdapter();
    patchLarkCardMarkdown(adapter);
    await adapter.postMessage(threadId, approvalCard as never);
    assert.deepEqual(calls, [
      {
        method: "send",
        args: ["oc_chat", { markdown: "*freee_api_post* `hr`\nRequires approval to run." }, { replyTo: "om_root" }],
      },
    ]);
  });

  it("edits a card as text instead of updating it as a card", async () => {
    const { adapter, calls } = makeAdapter();
    patchLarkCardMarkdown(adapter);
    await adapter.editMessage(threadId, "om_msg", runningCard as never);
    assert.deepEqual(calls, [{ method: "editMessage", args: ["om_msg", "*freee_api_get* `hr` ⋯"] }]);
  });

  it("keeps a wrapper's explicit fallbackText and renders one that has none", async () => {
    const { adapter, calls } = makeAdapter();
    patchLarkCardMarkdown(adapter);
    await adapter.postMessage(threadId, { card: runningCard, fallbackText: "custom" } as never);
    await adapter.postMessage(threadId, { card: runningCard } as never);
    assert.deepEqual(
      calls.map((c) => c.args[1]),
      [{ markdown: "custom" }, { markdown: "*freee_api_get* `hr` ⋯" }],
    );
  });

  it("leaves strings and markdown messages untouched", async () => {
    const { adapter, calls } = makeAdapter();
    patchLarkCardMarkdown(adapter);
    await adapter.postMessage(threadId, "hello");
    await adapter.postMessage(threadId, { markdown: "**hi**" });
    assert.deepEqual(
      calls.map((c) => c.args[1]),
      [{ markdown: "hello" }, { markdown: "**hi**" }],
    );
  });
});

/**
 * Agents color words on Lark because the reply is a card. A reply that goes
 * out as a plain post instead (too big for a card, `LARK_LIVE_CARD=off`, a
 * scheduled run) would show `<font color='red'>` as text.
 */
describe("patchLarkPlainFontTags", () => {
  it("drops color tags from plain posts and edits, keeping the words", async () => {
    const { adapter, calls } = makeAdapter();
    patchLarkPlainFontTags(patchLarkCardMarkdown(adapter));
    await adapter.postMessage(threadId, { markdown: "Sales **<font color='red'>-12%</font>**" });
    await adapter.postMessage(threadId, "<font color='green'>OK</font>");
    await adapter.editMessage(threadId, "om_msg", { markdown: "<font color='red'>late</font>" });
    assert.deepEqual(
      calls.map((c) => c.args[1]),
      [{ markdown: "Sales **-12%**" }, { markdown: "OK" }, "late"],
    );
  });

  it("leaves a native card's color alone", async () => {
    const { adapter, calls } = makeAdapter();
    patchLarkPlainFontTags(patchLarkCardMarkdown(adapter));
    const larkCard = { schema: "2.0", body: { elements: [{ tag: "markdown", content: "<font color='red'>-12%</font>" }] } };
    await adapter.postMessage(threadId, larkCardMessage(larkCard, "-12%") as never);
    assert.deepEqual(calls[0]?.args[1], { card: larkCard });
  });
});

describe("patchLarkOutboundFiles", () => {
  // Mimics the real adapter: `channel` is the SDK handle (null until connect),
  // `postMessage` is markdown-only and ignores `files` — the gap being patched.
  const makeAdapter = () => {
    const sent: Array<{ to: string; input: unknown; opts: unknown }> = [];
    const posted: unknown[] = [];
    return {
      sent,
      posted,
      channel: {
        send: async (to: string, input: unknown, opts: unknown) => {
          sent.push({ to, input, opts });
          return { messageId: `om_${sent.length}` };
        },
      } as unknown,
      messageToMarkdown(message: unknown): string {
        if (typeof message === "string") return message;
        const m = message as Record<string, unknown>;
        return typeof m.markdown === "string" ? m.markdown : "";
      },
      async postMessage(threadId: string, message: unknown) {
        posted.push(message);
        return { id: "om_text", threadId, raw: {} };
      },
    };
  };

  const patch = (adapter: ReturnType<typeof makeAdapter>) =>
    patchLarkOutboundFiles(
      adapter as unknown as Parameters<typeof patchLarkOutboundFiles>[0],
    ) as unknown as ReturnType<typeof makeAdapter>;

  const threadId = "lark:oc_chat:om_root";
  // The exact shape Mastra's channel pipeline posts for a `file` stream chunk.
  const filePost = (file: Record<string, unknown>) => ({ markdown: " ", files: [file] });
  const png = { data: Buffer.from("png-bytes"), filename: "generated.png", mimeType: "image/png" };

  it("sends images through the SDK image lane instead of an empty bubble", async () => {
    const adapter = patch(makeAdapter());
    const result = await adapter.postMessage(threadId, filePost(png));

    assert.deepEqual(adapter.sent, [
      {
        to: "oc_chat",
        input: { image: { source: png.data } },
        opts: { replyTo: "om_root" },
      },
    ]);
    assert.deepEqual(adapter.posted, []);
    assert.equal(result.id, "om_1");
  });

  it("sends non-image files through the file lane, keeping the filename", async () => {
    const adapter = patch(makeAdapter());
    const data = Buffer.from("%PDF-");
    await adapter.postMessage(
      threadId,
      filePost({ data, filename: "報告書.pdf", mimeType: "application/pdf" }),
    );

    assert.deepEqual(adapter.sent[0]?.input, {
      file: { source: data, fileName: "報告書.pdf" },
    });
  });

  it("routes image types Lark rejects as messages (svg) to the file lane", async () => {
    const adapter = patch(makeAdapter());
    await adapter.postMessage(
      threadId,
      filePost({ data: Buffer.from("<svg/>"), filename: "generated.svg", mimeType: "image/svg+xml" }),
    );

    assert.ok(adapter.sent[0]?.input && "file" in (adapter.sent[0].input as object));
  });

  it("posts the text too when a message carries both", async () => {
    const adapter = patch(makeAdapter());
    const message = { markdown: "Here is the chart", files: [png] };
    await adapter.postMessage(threadId, message);

    assert.equal(adapter.sent.length, 1);
    assert.deepEqual(adapter.posted, [message]);
  });

  it("leaves file-less messages to the original postMessage", async () => {
    const adapter = patch(makeAdapter());
    await adapter.postMessage(threadId, { markdown: "hello" });

    assert.deepEqual(adapter.sent, []);
    assert.deepEqual(adapter.posted, [{ markdown: "hello" }]);
  });

  it("delegates when the adapter has not connected yet", async () => {
    const adapter = makeAdapter();
    adapter.channel = null;
    const patched = patch(adapter);
    await patched.postMessage(threadId, filePost(png));

    assert.deepEqual(adapter.sent, []);
    assert.equal(adapter.posted.length, 1);
  });

  it("never hands a string payload to the SDK, whose media source reads local paths", async () => {
    const adapter = patch(makeAdapter());
    await assert.rejects(
      adapter.postMessage(threadId, filePost({ data: "/etc/passwd", filename: "x.png" })),
      /none could be sent/,
    );
    assert.deepEqual(adapter.sent, []);
  });

  it("delivers the files it can when one fails", async () => {
    const adapter = makeAdapter();
    let calls = 0;
    adapter.channel = {
      send: async (to: string, input: unknown, opts: unknown) => {
        calls += 1;
        if (calls === 1) throw new Error("upload rejected");
        adapter.sent.push({ to, input, opts });
        return { messageId: "om_2" };
      },
    };
    const patched = patch(adapter);
    const result = await patched.postMessage(threadId, {
      markdown: " ",
      files: [png, { ...png, filename: "second.png" }],
    });

    assert.equal(adapter.sent.length, 1);
    assert.equal(result.id, "om_2");
  });
});

describe("disconnectChannelAdapters", () => {
  const asChannels = (value: unknown) =>
    value as Parameters<typeof disconnectChannelAdapters>[0];
  const flush = () => new Promise((resolve) => setImmediate(resolve));

  it("disconnects every adapter that supports it, skips the rest", async () => {
    const disconnected: string[] = [];
    const channels = asChannels({
      adapters: {
        lark: { disconnect: async () => void disconnected.push("lark") },
        line: {}, // webhook adapter without a transport to close
      },
    });
    disconnectChannelAdapters(channels, "leader");
    await flush();
    assert.deepEqual(disconnected, ["lark"]);
  });

  it("swallows rejected and throwing disconnects without failing the reload", async () => {
    const warnings: string[] = [];
    const warn = console.warn;
    console.warn = (message: string) => void warnings.push(message);
    try {
      const channels = asChannels({
        adapters: {
          lark: { disconnect: async () => Promise.reject(new Error("ws already closed")) },
          teams: {
            disconnect: () => {
              throw new Error("sync boom");
            },
          },
        },
      });
      disconnectChannelAdapters(channels, "leader");
      await flush();
    } finally {
      console.warn = warn;
    }
    // Rejection timing differs between a sync throw and an async rejection, so
    // the two warnings can land in either order.
    warnings.sort();
    assert.equal(warnings.length, 2);
    assert.match(warnings[0]!, /adapter_disconnect_failed slug=leader platform=lark .*ws already closed/);
    assert.match(warnings[1]!, /adapter_disconnect_failed slug=leader platform=teams .*sync boom/);
  });

  it("degrades to a no-op when core hides the adapters property", () => {
    disconnectChannelAdapters(asChannels({}), "leader");
    disconnectChannelAdapters(asChannels({ adapters: null }), "leader");
  });
});

describe("guardLarkConnect", () => {
  // Mirrors the SDK channel: `connected` flips only after the handshake, and
  // disconnect() before that is a silent no-op — the shape behind the leak.
  const fakeAdapter = (opts: { connectMs: number; fail?: boolean }) => {
    const events: string[] = [];
    let connected = false;
    const adapter = {
      initialize: async () => {
        events.push("connect:start");
        await new Promise((r) => setTimeout(r, opts.connectMs));
        if (opts.fail) throw new Error("Incorrect domain name");
        connected = true;
        events.push("connect:done");
      },
      disconnect: async () => {
        events.push(connected ? "disconnect:closed" : "disconnect:noop");
        connected = false;
      },
    };
    return { adapter: adapter as unknown as Parameters<typeof guardLarkConnect>[0], events };
  };

  it("makes a disconnect that lands mid-handshake wait, so the socket is actually closed", async () => {
    const { adapter, events } = fakeAdapter({ connectMs: 30 });
    guardLarkConnect(adapter, "collector");
    void adapter.initialize({} as never);
    await adapter.disconnect();
    assert.deepEqual(events, ["connect:start", "connect:done", "disconnect:closed"]);
  });

  it("still disconnects after a connect that failed, and records the failure", async () => {
    const { adapter, events } = fakeAdapter({ connectMs: 5, fail: true });
    guardLarkConnect(adapter, "collector-bad");
    await adapter.initialize({} as never);
    await adapter.disconnect();
    assert.deepEqual(events, ["connect:start", "disconnect:noop"]);
    assert.match(getLarkConnectError("collector-bad") ?? "", /Incorrect domain name/);
  });

  it("disconnects immediately when nothing is in flight", async () => {
    const { adapter, events } = fakeAdapter({ connectMs: 5 });
    guardLarkConnect(adapter, "collector-idle");
    await adapter.initialize({} as never);
    await adapter.disconnect();
    assert.deepEqual(events, ["connect:start", "connect:done", "disconnect:closed"]);
  });

  describe("after a failed connect", () => {
    const SECRET = "the-app-secret-value";
    // The shape that wrote a bot's secret to the logs on 2026-11-03.
    const edge503 = () =>
      Object.assign(new Error("could not resolve bot identity"), {
        name: "LarkChannelError",
        code: "not_connected",
        cause: Object.assign(new Error("Request failed with status code 503"), {
          isAxiosError: true,
          config: { method: "post", url: "https://open.larksuite.com/auth", data: `{"app_secret":"${SECRET}"}` },
          response: { status: 503, data: "<HTML>Service Unavailable</HTML>" },
        }),
      });

    // Fails with each queued error in turn, then connects.
    const scriptedAdapter = (failures: Error[]) => {
      const queue = [...failures];
      const seen = { attempts: 0, disconnects: 0 };
      const adapter = {
        initialize: async () => {
          seen.attempts += 1;
          const failure = queue.shift();
          if (failure) throw failure;
        },
        disconnect: async () => {
          seen.disconnects += 1;
        },
      };
      return { adapter: adapter as unknown as Parameters<typeof guardLarkConnect>[0], seen };
    };

    const waitFor = async (condition: () => boolean) => {
      const deadline = Date.now() + 2_000;
      while (!condition()) {
        if (Date.now() > deadline) throw new Error("condition not met in time");
        await new Promise((resolve) => setTimeout(resolve, 2));
      }
    };

    it("retries a temporary failure by itself until it connects, then clears the error", async () => {
      const { adapter, seen } = scriptedAdapter([edge503(), edge503()]);
      guardLarkConnect(adapter, "retry-heals", [1]);
      await adapter.initialize({} as never);
      assert.match(getLarkConnectError("retry-heals") ?? "", /HTTP 503/);
      assert.equal(isLarkConnectRetrying("retry-heals"), true);

      await waitFor(() => getLarkConnectError("retry-heals") === null);
      assert.equal(seen.attempts, 3);
      assert.equal(isLarkConnectRetrying("retry-heals"), false);
      await adapter.disconnect();
    });

    it("doesn't hold up channel startup while it retries", async () => {
      const { adapter, seen } = scriptedAdapter([edge503()]);
      guardLarkConnect(adapter, "retry-background", [60_000]);
      await adapter.initialize({} as never);
      assert.equal(seen.attempts, 1);
      await adapter.disconnect();
    });

    it("doesn't retry a failure only a person can fix", async () => {
      const { adapter, seen } = scriptedAdapter([new Error("Incorrect domain name")]);
      guardLarkConnect(adapter, "retry-permanent", [1]);
      await adapter.initialize({} as never);
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(seen.attempts, 1);
      assert.equal(isLarkConnectRetrying("retry-permanent"), false);
      assert.match(getLarkConnectError("retry-permanent") ?? "", /Incorrect domain name/);
      await adapter.disconnect();
    });

    it("stops retrying once a reload disconnects it", async () => {
      const { adapter, seen } = scriptedAdapter([edge503(), edge503()]);
      guardLarkConnect(adapter, "retry-closed", [5]);
      await adapter.initialize({} as never);
      await adapter.disconnect();
      await new Promise((resolve) => setTimeout(resolve, 30));
      assert.equal(seen.attempts, 1);
      assert.equal(seen.disconnects, 1);
    });

    it("leaves the replacement adapter's status alone when an ousted attempt fails", async () => {
      let rejectAttempt: (err: Error) => void = () => {};
      const adapter = {
        initialize: () => new Promise<void>((_, reject) => { rejectAttempt = reject; }),
        disconnect: async () => {},
      } as unknown as Parameters<typeof guardLarkConnect>[0];
      guardLarkConnect(adapter, "retry-ousted", [1]);
      void adapter.initialize({} as never);
      const closing = adapter.disconnect();
      rejectAttempt(edge503());
      await closing;
      assert.equal(getLarkConnectError("retry-ousted"), null);
    });

    it("logs the status and never the secret, on every attempt", async (t) => {
      const lines: string[] = [];
      t.mock.method(console, "error", (...args: unknown[]) => {
        lines.push(args.map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg))).join(" "));
      });
      const { adapter } = scriptedAdapter([edge503()]);
      guardLarkConnect(adapter, "retry-log", [1]);
      await adapter.initialize({} as never);
      await waitFor(() => getLarkConnectError("retry-log") === null);
      await adapter.disconnect();
      assert.equal(lines.length, 1);
      assert.match(lines[0]!, /retrying in \d+s/);
      assert.match(lines[0]!, /HTTP 503/);
      assert.ok(!lines[0]!.includes(SECRET));
    });

    describe("reconnectLarkChannel", () => {
      it("is null when no Lark adapter is running for the agent", async () => {
        assert.equal(await reconnectLarkChannel("reconnect-nobody"), null);
      });

      it("connects now instead of waiting out the retry delay", async () => {
        const { adapter, seen } = scriptedAdapter([edge503()]);
        guardLarkConnect(adapter, "reconnect-now", [60_000]);
        await adapter.initialize({} as never);
        assert.deepEqual(await reconnectLarkChannel("reconnect-now"), {
          connected: true,
          error: null,
          retrying: false,
        });
        assert.equal(seen.attempts, 2);
        await adapter.disconnect();
      });

      it("retries a permanent failure when a person asks, and reports a repeat", async () => {
        const { adapter, seen } = scriptedAdapter([
          new Error("Incorrect domain name"),
          new Error("Incorrect domain name"),
        ]);
        guardLarkConnect(adapter, "reconnect-permanent", [1]);
        await adapter.initialize({} as never);
        const result = await reconnectLarkChannel("reconnect-permanent");
        assert.equal(result?.connected, false);
        assert.match(result?.error ?? "", /Incorrect domain name/);
        assert.equal(result?.retrying, false);
        assert.equal(seen.attempts, 2);
        await adapter.disconnect();
      });

      it("doesn't dial again when the bot is already connected", async () => {
        const { adapter, seen } = scriptedAdapter([]);
        guardLarkConnect(adapter, "reconnect-connected", [1]);
        await adapter.initialize({} as never);
        assert.equal((await reconnectLarkChannel("reconnect-connected"))?.connected, true);
        assert.equal(seen.attempts, 1);
        await adapter.disconnect();
      });

      it("forgets a disconnected adapter", async () => {
        const { adapter } = scriptedAdapter([]);
        guardLarkConnect(adapter, "reconnect-gone", [1]);
        await adapter.initialize({} as never);
        await adapter.disconnect();
        assert.equal(await reconnectLarkChannel("reconnect-gone"), null);
      });

      it("keeps the replacement when the old adapter disconnects after it started", async () => {
        const previous = scriptedAdapter([]);
        const replacement = scriptedAdapter([]);
        guardLarkConnect(previous.adapter, "reconnect-swap", [1]);
        guardLarkConnect(replacement.adapter, "reconnect-swap", [1]);
        await previous.adapter.initialize({} as never);
        await replacement.adapter.initialize({} as never);
        await previous.adapter.disconnect();
        assert.equal((await reconnectLarkChannel("reconnect-swap"))?.connected, true);
        await replacement.adapter.disconnect();
      });
    });
  });
});

describe("slackTypingStatus", () => {
  const ctx = (currentStatus?: string) => ({ threadId: "slack:C1:1.0", currentStatus });

  it("says the agent is working, and never which tool it calls", () => {
    assert.equal(slackTypingStatus({ type: "start" }, ctx()), "is working…");
    const duringTool = slackTypingStatus({ type: "tool-call", payload: { toolName: "gws_pull_token" } } as never, ctx("is working…"));
    assert.equal(duringTool, "is still working…");
    assert.doesNotMatch(String(duringTool), /gws_pull_token/);
  });

  it("alternates at each step so a long turn keeps its status", () => {
    assert.equal(slackTypingStatus({ type: "tool-call" }, ctx("is still working…")), "is working…");
    assert.equal(slackTypingStatus({ type: "tool-call-approval" }, ctx("is working…")), "is still working…");
  });

  it("leaves the status alone while the reply is written", () => {
    assert.equal(slackTypingStatus({ type: "text-delta" }, ctx("is working…")), undefined);
    assert.equal(slackTypingStatus({ type: "reasoning-delta" }, ctx()), "is working…");
    assert.equal(slackTypingStatus({ type: "tool-result" }, ctx("is working…")), undefined);
  });

  it("speaks the thread's language", () => {
    rememberThreadLocale("slack", "slack:C9:1.0", "領収書を登録してください");
    assert.equal(slackTypingStatus({ type: "start" }, { threadId: "slack:C9:1.0" }), "が作業中です…");
  });
});

describe("teamsSecretKeys", () => {
  it("uses the shared per-agent suffix grammar", () => {
    const keys = teamsSecretKeys("research-sidekick");
    assert.equal(keys.appId, "TEAMS_APP_ID__RESEARCH_SIDEKICK");
    assert.equal(keys.appPassword, "TEAMS_APP_PASSWORD__RESEARCH_SIDEKICK");
    assert.equal(keys.tenantId, "TEAMS_APP_TENANT_ID__RESEARCH_SIDEKICK");
    assert.equal(keys.appType, "TEAMS_APP_TYPE__RESEARCH_SIDEKICK");
  });

  it("collapses non-alphanumeric runs the way the other platforms do", () => {
    assert.equal(teamsSecretKeys("ops.officer-2").appId, "TEAMS_APP_ID__OPS_OFFICER_2");
  });
});

describe("formatTeamsToolCall", () => {
  it("renders name and status in standard markdown — no args, no result body", () => {
    const message = formatTeamsToolCall({
      toolName: "list_files",
      args: { path: "users/wei/workspace" },
      result: ".\nskills\nusers\n\n2 directories, 0 files",
    });
    assert.equal(message, "**list_files** · ✓");
  });

  it("marks failed calls with ✗ and still omits the error body", () => {
    const message = formatTeamsToolCall({
      toolName: "freee_api_get",
      args: { path: "hr" },
      result: "Error: 401 unauthorized (token expired)",
      isError: true,
    });
    assert.equal(message, "**freee_api_get** · ✗");
  });

  it("hides working-memory writes entirely", () => {
    const message = formatTeamsToolCall({
      toolName: "updateWorkingMemory",
      args: { memory: "# Memory\n- User: Hana Sato" },
      result: { success: true },
    });
    assert.equal(message, null);
  });
});

describe("resolveChannelsForAgent (teams)", () => {
  const storage = {} as unknown as MastraCompositeStore;
  const slug = "teams-resolver-test";
  const keys = teamsSecretKeys(slug);
  const setCreds = () => {
    process.env[keys.appId] = "00000000-0000-0000-0000-000000000001";
    process.env[keys.appPassword] = "client-secret";
    process.env[keys.tenantId] = "00000000-0000-0000-0000-0000000000aa";
    process.env[keys.appType] = "SingleTenant";
  };
  afterEach(() => {
    for (const key of Object.values(keys)) delete process.env[key];
  });

  it("builds the adapter when the flag is on and creds are present", () => {
    setCreds();
    const config = resolveChannelsForAgent({ teams: { enabled: true } }, "Test Agent", slug, storage);
    assert.ok(config);
    const entry = (config.adapters as unknown as Record<string, Record<string, unknown>>).teams;
    assert.ok(entry);
    assert.equal((entry.adapter as { name?: string }).name, "teams");
    // Webhook transport — never a gateway listener.
    assert.equal(entry.gateway, false);
    // The auto-approve invariant: `cards` must not appear at all (cards:false
    // makes core auto-approve suspended tools).
    assert.ok(!("cards" in entry));
    assert.equal(typeof entry.formatToolCall, "function");
  });

  it("skips the platform when the flag is on but a credential is missing", () => {
    setCreds();
    delete process.env[keys.appPassword];
    const config = resolveChannelsForAgent({ teams: { enabled: true } }, "Test Agent", slug, storage);
    assert.equal(config?.adapters.teams, undefined);
    assert.equal(hasExternalChannel(config), false, "only Agent OS conversations remain");
  });

  it("skips the platform when creds exist but the flag is off", () => {
    setCreds();
    const config = resolveChannelsForAgent({ teams: { enabled: false } }, "Test Agent", slug, storage);
    assert.equal(config?.adapters.teams, undefined);
    assert.equal(hasExternalChannel(config), false, "only Agent OS conversations remain");
  });

  it("scrubs the auth-bypass env var before building the adapter", () => {
    setCreds();
    process.env.DANGEROUSLY_ALLOW_UNAUTHENTICATED_REQUESTS = "true";
    try {
      resolveChannelsForAgent({ teams: { enabled: true } }, "Test Agent", slug, storage);
      assert.equal(process.env.DANGEROUSLY_ALLOW_UNAUTHENTICATED_REQUESTS, undefined);
    } finally {
      delete process.env.DANGEROUSLY_ALLOW_UNAUTHENTICATED_REQUESTS;
    }
  });
});
