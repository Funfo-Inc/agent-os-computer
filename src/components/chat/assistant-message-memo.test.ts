import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import type { Message } from "@copilotkit/react-core/v2";

import { assistantMessageShowsWorkingCursor } from "./message-transforms";

type RowProps = { message: Message; messages: Message[]; isRunning: boolean };
type Compare = (previous: RowProps, next: RowProps) => boolean;
const require = createRequire(import.meta.url);
const dist = dirname(dirname(require.resolve("@copilotkit/react-core/v2")));
const bundles = [
  ...readdirSync(dist).filter((name) => /^copilotkit-.*\.(mjs|cjs)$/.test(name)),
  "v2/index.umd.js",
];

// Exercise the installed package's actual memo boundary, not a copy of the
// comparator. The predicate alone was already correct; React never reached it
// again after a prose row stopped being the tail. Check every patched bundle.
function loadCompare(bundle: string): Compare {
  const source = readFileSync(join(dist, bundle), "utf8");
  const wrapper = source.match(/^([ \t]*)const MemoizedAssistantMessage = [\s\S]*?\n\1\}\);/m);
  assert.ok(wrapper, `Assistant memo wrapper missing from ${bundle}`);
  const react = { memo: (_component: unknown, compare: Compare) => compare };
  return runInNewContext(`${wrapper[0]}\nMemoizedAssistantMessage;`, {
    React: react,
    react: { default: react },
  }) as Compare;
}

const prose = (id: string): Extract<Message, { role: "assistant" }> => ({ id, role: "assistant", content: `Progress ${id}` });
const tool = (id: string): Message => ({
  id, role: "assistant", toolCalls: [
    { id, type: "function", function: { name: "web_search", arguments: "{}" } },
  ],
});
const result = (id: string): Message => ({ id: `${id}:result`, role: "tool", toolCallId: id, content: "8 results" });

for (const bundle of bundles) {
  const compare = loadCompare(bundle);

  test(`${bundle}: working indicators do not accumulate across streaming steps`, () => {
    const rows = new Map<string, { props: RowProps; working: boolean }>();
    const messages: Message[] = [{ id: "user", role: "user", content: "Compare map platforms." }];
    const render = (isRunning: boolean) => {
      for (const message of messages) {
        if (message.role !== "assistant") continue;
        const props = { message, messages: [...messages], isRunning };
        const previous = rows.get(message.id);
        if (!previous || !compare(previous.props, props)) {
          rows.set(message.id, {
            props,
            working: assistantMessageShowsWorkingCursor(message, props.messages, isRunning),
          });
        }
      }
      return [...rows].filter(([, row]) => row.working).map(([id]) => id);
    };

    for (const id of ["first", "second", "third"]) {
      messages.push(prose(id));
      assert.deepEqual(render(true), [id], "only the current prose tail owns a cursor");
      messages.push(tool(`${id}-search`));
      assert.deepEqual(render(true), [], "starting a tool removes the preceding prose cursor");
      messages.push(result(`${id}-search`));
      assert.deepEqual(render(true), [], "tool completion leaves no old prose cursor");
    }
    messages.push(prose("answer"));
    assert.deepEqual(render(true), ["answer"]);
    assert.deepEqual(render(false), [], "finishing removes the final cursor too");
    messages.push({ id: "followup", role: "user", content: "Tell me more." });
    assert.deepEqual(render(true), [], "a new turn does not revive old indicators");
  });

  test(`${bundle}: a row becoming the tail updates without repainting unrelated history`, () => {
    const first = prose("first");
    const last = prose("last");
    const previous = { message: first, messages: [first, last], isRunning: true };
    assert.equal(compare(previous, { ...previous, messages: [first] }), false);
    assert.equal(compare(previous, {
      ...previous, messages: [first, { ...last, content: "More streamed text" }],
    }), true, "older rows remain memoized while the latest answer gains tokens");
  });
}
