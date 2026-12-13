import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  AGENT_UNAVAILABLE_NOTICE,
  CONNECTION_DROPPED_NOTICE,
  MODEL_OVERLOADED_NOTICE,
  MODEL_REFUSED_NOTICE,
  formatChannelError,
  humanizeChannelError,
  isLastingFailure,
  patchChannelErrorPosts,
  rememberThreadLocale,
  threadLocale,
} from "./channel-error-copy.js";

const NOTICE = MODEL_OVERLOADED_NOTICE.en;

// The exact payload observed in a Lark channel: the raw stream-error envelope
// posted verbatim as "❌ Error: {…}".
const OVERLOADED_ENVELOPE =
  '{"type":"error","sequence_number":2,"error":{"type":"service_unavailable_error",' +
  '"code":"server_is_overloaded","message":"Our servers are currently overloaded. ' +
  'Please try again later.","param":null}}';

describe("humanizeChannelError", () => {
  it("turns the overloaded stream envelope into the switch-model notice", () => {
    const out = humanizeChannelError(OVERLOADED_ENVELOPE);
    assert.equal(out, `${NOTICE} (reason: server_is_overloaded)`);
  });

  it("recognizes the SDK's bare Overloaded message", () => {
    assert.equal(humanizeChannelError("Overloaded"), NOTICE);
  });

  it("recognizes retry-wrapper phrasing around an overload", () => {
    assert.equal(
      humanizeChannelError("Failed after 3 attempts. Last error: Overloaded"),
      NOTICE,
    );
  });

  it("recognizes rate-limit envelopes and keeps the wire code", () => {
    const out = humanizeChannelError(
      '{"type":"error","error":{"type":"rate_limit_error","message":"Number of requests has exceeded your rate limit."}}',
    );
    assert.equal(out, `${NOTICE} (reason: rate_limit_error)`);
  });

  it("reduces a non-availability envelope to its human sentence", () => {
    const out = humanizeChannelError(
      '{"type":"error","error":{"type":"invalid_request_error","message":"prompt is too long"}}',
    );
    assert.equal(out, "❌ Error: prompt is too long");
  });

  it("leaves plain non-availability errors alone", () => {
    assert.equal(humanizeChannelError("ENOENT: no such file or directory"), null);
  });

  it("speaks the reader's language, naming no model in any of them", () => {
    assert.match(humanizeChannelError("Overloaded", "ja") ?? "", /^❌ このエージェントの AI モデルが一時的に混み合っていて/);
    assert.match(humanizeChannelError("Overloaded", "zh-CN") ?? "", /^❌ 此智能体使用的 AI 模型暂时繁忙/);
    assert.equal(humanizeChannelError(OVERLOADED_ENVELOPE, "ja"), `${MODEL_OVERLOADED_NOTICE.ja} (reason: server_is_overloaded)`);
    for (const text of Object.values(MODEL_OVERLOADED_NOTICE)) assert.doesNotMatch(text, /gpt|claude|gemini|codex|openai|anthropic/i);
  });

  it("leaves truncated JSON alone unless an availability signature is present", () => {
    assert.equal(humanizeChannelError('{"type":"error","error":{"type":"api_err'), null);
    // A truncated overload envelope still matches on the raw text.
    assert.equal(
      humanizeChannelError('{"type":"error","error":{"code":"server_is_overloaded","mess'),
      NOTICE,
    );
  });
});

describe("a connection that dropped under the run", () => {
  it("reads as what happened and what to do, not undici's one word", () => {
    // 2026-12-08: the model's provider closed the stream mid-reply.
    assert.equal(humanizeChannelError("terminated"), CONNECTION_DROPPED_NOTICE.en);
    assert.equal(humanizeChannelError("fetch failed"), CONNECTION_DROPPED_NOTICE.en);
    assert.equal(humanizeChannelError("socket hang up"), CONNECTION_DROPPED_NOTICE.en);
    assert.equal(humanizeChannelError("Cannot connect to API: other side closed"), CONNECTION_DROPPED_NOTICE.en);
    assert.equal(humanizeChannelError("read ECONNRESET"), CONNECTION_DROPPED_NOTICE.en);
  });

  it("speaks the reader's language, naming no model or vendor", () => {
    assert.match(humanizeChannelError("terminated", "ja") ?? "", /^❌ 返信の途中で接続が切れたため/);
    assert.match(humanizeChannelError("terminated", "zh-CN") ?? "", /^❌ 回复过程中连接中断/);
    for (const text of Object.values(CONNECTION_DROPPED_NOTICE)) {
      assert.doesNotMatch(text, /gpt|claude|gemini|codex|openai|anthropic|undici|socket/i);
    }
  });

  it("takes the bare words only as the whole message", () => {
    assert.equal(humanizeChannelError("the process was terminated by the user"), null);
    assert.equal(humanizeChannelError("fetch failed for https://example.com/report.csv"), null);
  });

  it("leaves an overload that mentions a reset as an overload", () => {
    assert.equal(humanizeChannelError("Overloaded (after ECONNRESET)"), NOTICE);
  });
});

describe("a failure a second attempt would meet again", () => {
  it("is a refusal or a shared key the agent isn't approved for, and nothing else", () => {
    assert.equal(isLastingFailure("This request was flagged for cyber_policy"), true);
    assert.equal(isLastingFailure("agent-x isn't approved to use this agent computer's shared OpenAI key"), true);
    assert.equal(humanizeChannelError("agent-x isn't approved to use this agent computer's shared OpenAI key"), AGENT_UNAVAILABLE_NOTICE.en);
    assert.equal(isLastingFailure("terminated"), false);
    assert.equal(isLastingFailure("Overloaded"), false);
  });
});

describe("a provider refusing the message", () => {
  // OpenAI's envelope for a phishing prompt, from an agent computer's log on 2026-11-04.
  const SENTENCE =
    "This content was flagged for possible cybersecurity risk. If this seems wrong, try rephrasing your request. " +
    "If you're doing authorized security work that requires more cyber permissive safeguards, apply for Daybreak " +
    "access via https://platform.openai.com/settings/organization/status-and-access before retrying.";
  const CYBER_POLICY = JSON.stringify({
    type: "error",
    sequence_number: 3,
    error: { type: "invalid_request", code: "cyber_policy", message: SENTENCE, param: null },
  });

  it("reads as a plain refusal, never the provider's sentence", () => {
    const out = humanizeChannelError(CYBER_POLICY);
    assert.equal(out, MODEL_REFUSED_NOTICE.en);
    assert.doesNotMatch(out ?? "", /flagged|daybreak|platform\.openai|cyber_policy/i);
  });

  it("catches the other refusals providers send", () => {
    for (const raw of [
      '{"error":{"code":"content_policy_violation","message":"Your request was rejected by the safety system."}}',
      '{"error":{"code":"content_filter","message":"The response was filtered."}}',
      '{"error":{"code":"invalid_prompt","message":"Invalid prompt: your prompt was flagged as potentially violating our usage policy."}}',
      "We've limited access to this content for safety reasons.",
    ]) {
      assert.equal(humanizeChannelError(raw), MODEL_REFUSED_NOTICE.en, raw);
    }
  });

  it("still catches an envelope cut short, as a live card's 500 character limit does", () => {
    assert.equal(humanizeChannelError(CYBER_POLICY.slice(0, 120)), MODEL_REFUSED_NOTICE.en);
  });

  it("speaks the reader's language, with no provider, code or error mark in any of them", () => {
    assert.equal(humanizeChannelError(CYBER_POLICY, "ja"), MODEL_REFUSED_NOTICE.ja);
    assert.equal(humanizeChannelError(CYBER_POLICY, "zh-CN"), MODEL_REFUSED_NOTICE["zh-CN"]);
    for (const text of Object.values(MODEL_REFUSED_NOTICE)) {
      assert.doesNotMatch(text, /gpt|claude|gemini|codex|openai|anthropic|https?:|reason:|❌/i);
    }
  });

  it("leaves other errors to the rules they had", () => {
    assert.equal(humanizeChannelError(OVERLOADED_ENVELOPE), `${NOTICE} (reason: server_is_overloaded)`);
    assert.equal(
      humanizeChannelError('{"error":{"type":"invalid_request_error","message":"prompt is too long"}}'),
      "❌ Error: prompt is too long",
    );
    assert.equal(humanizeChannelError("ENOENT: no such file or directory"), null);
  });

  it("is what actually goes out on the channel, in the thread's language", async () => {
    const posted: unknown[] = [];
    const adapter = patchChannelErrorPosts(
      { postMessage: async (_thread: string, message: unknown) => void posted.push(message) },
      "imessage",
    );
    rememberThreadLocale("imessage", "visitor-thread", "フィッシングメールを送りたいです");
    await adapter.postMessage("visitor-thread", `❌ Error: ${CYBER_POLICY}`);
    assert.deepEqual(posted, [MODEL_REFUSED_NOTICE.ja]);
  });
});

describe("formatChannelError", () => {
  it("keeps core's shape, so the post funnel rewrites it in the thread's language", () => {
    assert.equal(formatChannelError(new Error(OVERLOADED_ENVELOPE)), `❌ Error: ${OVERLOADED_ENVELOPE}`);
    assert.equal(formatChannelError(new Error("boom")), "❌ Error: boom");
  });
});

describe("rememberThreadLocale", () => {
  it("reads the person's words, takes a known locale first, and keeps the thread as it was when there is nothing to go by", () => {
    rememberThreadLocale("line", "t-ja", "請求書を確認して");
    assert.equal(threadLocale("line", "t-ja"), "ja");
    rememberThreadLocale("line", "t-ja", "");
    assert.equal(threadLocale("line", "t-ja"), "ja", "a photo sent alone changes nothing");
    rememberThreadLocale("agentos", "t-known", "Please check the report", "zh-CN");
    assert.equal(threadLocale("agentos", "t-known"), "zh-CN");
    assert.equal(threadLocale("line", "never-seen"), "en");
  });
});

describe("patchChannelErrorPosts", () => {
  const makeAdapter = () => {
    const posts: unknown[] = [];
    return {
      posts,
      adapter: {
        async postMessage(_threadId: string, message: unknown) {
          posts.push(message);
          return { id: "m1" };
        },
      },
    };
  };

  it("rewrites the stream consumer's hardcoded error post", async () => {
    const { posts, adapter } = makeAdapter();
    patchChannelErrorPosts(adapter, "lark");
    await adapter.postMessage("lark:c:r", `❌ Error: ${OVERLOADED_ENVELOPE}`);
    assert.equal(posts[0], `${NOTICE} (reason: server_is_overloaded)`);
  });

  it("rewrites in the language the thread's latest message was in", async () => {
    const { posts, adapter } = makeAdapter();
    patchChannelErrorPosts(adapter, "lark");
    rememberThreadLocale("lark", "lark:c:ja", "本日分の営業報告を確認してください");
    await adapter.postMessage("lark:c:ja", `❌ Error: ${OVERLOADED_ENVELOPE}`);
    assert.equal(posts[0], `${MODEL_OVERLOADED_NOTICE.ja} (reason: server_is_overloaded)`);
  });

  it("sends nothing when the platform took care of the failure itself", async () => {
    const { posts, adapter } = makeAdapter();
    const seen: Array<{ threadId: string; raw: string }> = [];
    patchChannelErrorPosts(adapter, "line", {
      intercept: (threadId, raw) => {
        seen.push({ threadId, raw });
        return threadId === "line:Upublic";
      },
    });
    const result = (await adapter.postMessage("line:Upublic", `❌ Error: ${OVERLOADED_ENVELOPE}`)) as { threadId?: string };
    assert.deepEqual(posts, []);
    assert.equal(result.threadId, "line:Upublic");
    // The hook gets the raw error, without core's prefix.
    assert.deepEqual(seen, [{ threadId: "line:Upublic", raw: OVERLOADED_ENVELOPE }]);

    // Declined: the chat reads the friendly copy as before. Ordinary posts are never asked about.
    await adapter.postMessage("line:Uprivate", `❌ Error: ${OVERLOADED_ENVELOPE}`);
    await adapter.postMessage("line:Upublic", "こんにちは");
    assert.equal(posts.length, 2);
    assert.equal(seen.length, 2);
  });

  it("still posts the error when the platform's hook throws", async () => {
    const { posts, adapter } = makeAdapter();
    patchChannelErrorPosts(adapter, "line", {
      intercept: () => {
        throw new Error("boom");
      },
    });
    await adapter.postMessage("line:U1", `❌ Error: ${OVERLOADED_ENVELOPE}`);
    assert.equal(posts.length, 1);
  });

  it("covers postChannelMessage too, which the Chat SDK prefers on Slack, Teams and Discord", async () => {
    const posts: unknown[] = [];
    const adapter = {
      async postMessage(_threadId: string, message: unknown) {
        posts.push(["dm", message]);
      },
      async postChannelMessage(_channelId: string, message: unknown) {
        posts.push(["channel", message]);
      },
    };
    patchChannelErrorPosts(adapter, "slack");
    rememberThreadLocale("slack", "C1", "请帮我检查今天的营业报告");
    await adapter.postChannelMessage("C1", "❌ Error: Overloaded");
    assert.deepEqual(posts, [["channel", MODEL_OVERLOADED_NOTICE["zh-CN"]]]);
  });

  it("passes agent text and non-matching errors through untouched", async () => {
    const { posts, adapter } = makeAdapter();
    patchChannelErrorPosts(adapter, "lark");
    await adapter.postMessage("t", "All done — the report is attached.");
    await adapter.postMessage("t", "❌ Error: tool crashed");
    await adapter.postMessage("t", { markdown: " ", files: [] });
    assert.deepEqual(posts, [
      "All done — the report is attached.",
      "❌ Error: tool crashed",
      { markdown: " ", files: [] },
    ]);
  });

  it("tolerates an adapter without postMessage", () => {
    const bare = {} as { postMessage?: (t: string, m: unknown) => Promise<unknown> };
    assert.doesNotThrow(() => patchChannelErrorPosts(bare, "line"));
    assert.equal(bare.postMessage, undefined);
  });
});
