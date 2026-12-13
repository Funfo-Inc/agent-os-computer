import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { LocaleProvider } from "@/lib/i18n/context";
import { MessageBody } from "./message";

type Message = Parameters<typeof MessageBody>[0]["message"];

function render(body: string, agentId: string | null): string {
  const message = {
    id: "m1",
    body,
    agent_id: agentId,
    author_user_id: agentId ? null : "u1",
    created_at: "2026-10-18T00:00:00Z",
  } as unknown as Message;
  return renderToStaticMarkup(
    createElement(
      LocaleProvider,
      null,
      createElement(MessageBody, {
        message,
        directory: {} as Parameters<typeof MessageBody>[0]["directory"],
        callerUserId: "u1",
        markdown: true,
      }),
    ),
  );
}

const TYPED = "Hi Wei-san!\nHere is my update.\n\nThanks!";

test("a person's single newline renders as a line break in the Markdown feed", () => {
  const html = render(TYPED, null);
  assert.match(html, /Hi Wei-san!<br\/>\s*Here is my update\./);
  assert.equal((html.match(/<p /g) ?? []).length, 2, "blank line still splits paragraphs");
});

test("an agent's single newline stays a CommonMark soft break", () => {
  const html = render(TYPED, "agent-1");
  assert.doesNotMatch(html, /<br\/>/);
  assert.match(html, /Hi Wei-san!\nHere is my update\./);
});

test("line breaks don't leak into a person's fenced code", () => {
  const html = render("```\nconst a = 1;\nconst b = 2;\n```", null);
  assert.doesNotMatch(html, /<br\/>/);
  assert.match(html, /const a = 1;\nconst b = 2;/);
});
