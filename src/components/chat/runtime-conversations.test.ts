import assert from "node:assert/strict";
import { test } from "node:test";

import type { ChatConversation, RuntimeAgentRow } from "@/components/shell/types";
import { mergeRuntimeConversations } from "./runtime-conversations";

function agent(slug: string, extra: Partial<RuntimeAgentRow> = {}): RuntimeAgentRow {
  return { id: slug, slug, name: "小樱 · 日本代购", description: "", instructions: "", ...extra } as RuntimeAgentRow;
}

test("an archived agent gets no sidebar row; its successor with the same name does", () => {
  const rows = mergeRuntimeConversations([], [
    agent("shopping-sakura", { editor_status: "published" }),
    agent("shopping-yui", { editor_status: "archived" }),
  ]);
  assert.deepEqual(rows.map((row) => row.id), ["cv_agent_shopping-sakura"]);
});

test("a row from before the agent was archived is dropped, real threads are kept", () => {
  const prev = mergeRuntimeConversations([], [agent("shopping-yui")]);
  const thread = { ...prev[0], id: "session-1", persisted: true } as ChatConversation;
  const rows = mergeRuntimeConversations([...prev, thread], [
    agent("shopping-yui", { editor_status: "archived" }),
  ]);
  assert.deepEqual(rows.map((row) => row.id), ["session-1"]);
});

test("an agent without a status (older rows) still gets its row", () => {
  const rows = mergeRuntimeConversations([], [agent("shopping-sakura")]);
  assert.deepEqual(rows.map((row) => row.id), ["cv_agent_shopping-sakura"]);
});
