import assert from "node:assert/strict";
import { test } from "node:test";
import { jsx } from "react/jsx-runtime";
import { renderToStaticMarkup } from "react-dom/server";
import { LocaleProvider } from "@/lib/i18n";
import { groupAgentThreads } from "./agent-thread-counts";
import { AgentThreadIndicators } from "./agent-thread-indicators";

type Thread = Parameters<typeof groupAgentThreads>[2][number];
const cody = "claude-code";
const ada = "codex";
const streaming: Thread["messages"] = [{ id: "reply", role: "agent", author: "", time: "", body: "", status: "streaming" }];

test("counts distinct threads per agent across the server snapshot, stream registry and messages", () => {
  const threads: Thread[] = [
    { id: "both", runtimeAgentSlug: cody, messages: streaming },
    { id: "local", threadAgentSlug: ada, messages: [] },
    { id: "bubble", threadAgentSlug: ada, messages: streaming },
    { id: "stale", threadAgentSlug: cody, messages: [], serverRunStatus: "running" },
  ];
  const activity = groupAgentThreads(
    { both: cody, offPage: cody, other: ada }, { both: cody, older: ada },
    threads, new Set(["both", "local"]), { [cody]: ["both", "both", "unread"] },
  );
  assert.deepEqual(activity.get(cody)?.background, new Set(["both", "offPage"]));
  assert.deepEqual(activity.get(ada)?.background, new Set(["other"]));
  assert.deepEqual(activity.get(cody)?.unread, new Set(["both", "unread"]));
  assert.deepEqual(activity.get(cody)?.active, new Set(["both"]));
  assert.deepEqual(activity.get(ada)?.active, new Set(["older", "bubble", "local"]));
});

test("a placeholder, a restricted thread or a channel cannot supply local activity", () => {
  const base = { threadAgentSlug: cody, messages: streaming };
  const threads = [
    { ...base, id: "cv_agent_claude-code" }, { ...base, id: "hidden", accessDenied: true },
    { ...base, id: "history", historyReader: true }, { ...base, id: "link", fromDeepLink: true },
    { ...base, id: "channel", channelPlatform: "slack" },
  ];
  const counters = groupAgentThreads({}, {}, threads, new Set(threads.map(t => t.id)), {});
  assert.equal(counters.size, 0);
});

test("an older response uses known queued/running rows; selection and approval alone never count", () => {
  const thread = { threadAgentSlug: ada, messages: [] };
  const rows: Thread[] = [
    { ...thread, id: "opened" }, { ...thread, id: "approval", serverRunStatus: "waiting_approval" },
    { ...thread, id: "one", serverRunStatus: "queued" }, { ...thread, id: "two", serverRunStatus: "running" },
  ];
  assert.equal(groupAgentThreads({}, undefined, rows, new Set(), {}).get(ada)?.active.size, 2);
  assert.equal(groupAgentThreads({}, {}, rows, new Set(), {}).size, 0);
});

test("only nonzero groups expose independent localized buttons with exact totals", () => {
  const groups = { background: new Set(["a", "b"]), active: new Set(["a"]), unread: new Set(Array.from({ length: 103 }, (_, i) => String(i))) };
  const render = () => renderToStaticMarkup(jsx(LocaleProvider, { initialLocale: "ja", children:
    jsx(AgentThreadIndicators, { groups, agentSlug: cody, agentName: "Cody", desktop: true, onSelect() {} }) }));
  const ja = render();
  assert.equal(ja.match(/<button /g)?.length, 3);
  for (const label of ["バックグラウンド作業中のチャット2件", "進行中のチャット1件", "未読のチャット103件"]) {
    assert.ok(ja.includes(`aria-label="${label}"`));
  }
  assert.ok(ja.includes("99+"));
  groups.unread.clear();
  assert.equal(render().match(/<button /g)?.length, 2);
});
