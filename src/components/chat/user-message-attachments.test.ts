import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequire } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { UserMessage } from "@ag-ui/core";
import { processFollowUpPrompt } from "@/lib/chat/process-follow-up-prompt";
import { LocaleProvider } from "@/lib/i18n/context";

// CopilotKit imports its stylesheet at the entry point. Node's markup test
// needs the real components, but has no CSS loader (Next handles it in-app).
const { AgentOsCopilotUserMessage, InlineFileReferenceProvider } = (() => {
  const require = createRequire(import.meta.url);
  const previous = require.extensions[".css"];
  require.extensions[".css"] = () => {};
  try {
    return require("./agent-os-copilot-user-message") as typeof import("./agent-os-copilot-user-message");
  } finally {
    if (previous) require.extensions[".css"] = previous;
    else delete require.extensions[".css"];
  }
})();

const filename = "請求書_2026年08月_株式会社ジェイエムインテグラル.pdf";
const document = {
  type: "document" as const,
  source: { type: "url" as const, value: "https://example.com/invoice.pdf", mimeType: "application/pdf" },
  metadata: { filename, driveObjectId: "invoice" },
};
function render(content: UserMessage["content"], extra: { createdAt?: string } = {}) {
  const message = { id: "message", role: "user" as const, content, ...extra };
  const fileProps = {
    attachments: [], onPreview: () => {},
    children: createElement(AgentOsCopilotUserMessage, { message }),
  };
  const localeProps = {
    initialLocale: "en",
    children: createElement(InlineFileReferenceProvider, fileProps),
  };
  return renderToStaticMarkup(createElement(LocaleProvider, localeProps));
}

test("sent documents render once inside the bubble even before thread hydration", () => {
  const html = render([document, { type: "text", text: `確認してください 📎 ${filename.normalize("NFD")} 続き` }]);
  assert.equal((html.match(/data-agent-os-inline-file-ref="true"/g) ?? []).length, 1);
  assert.doesNotMatch(html, /agent-os-file-card|agent-os-document-chip|disabled=""/);
  assert.match(html, /agent-os-user-bubble-content/);
  assert.match(html, /agent-os-inline-file-ref__extension">.pdf/);
  assert.match(html, /続き/);
  assert.ok(html.includes(`title="${filename}"`));
});

test("legacy and file-only messages keep their document in the message bubble", () => {
  for (const content of [[document], [document, { type: "text" as const, text: "添付をご確認ください" }]]) {
    const html = render(content);
    assert.equal((html.match(/data-agent-os-inline-file-ref="true"/g) ?? []).length, 1);
    assert.doesNotMatch(html, /agent-os-file-card/);
    assert.ok(html.indexOf("agent-os-user-bubble-content") < html.indexOf("data-agent-os-inline-file-ref"));
  }
});

test("image-only messages keep the media preview without an empty text bubble", () => {
  const html = render([{
    type: "image", source: { type: "url", value: "https://example.com/photo.png", mimeType: "image/png" },
    metadata: { filename: "photo.png", driveObjectId: "photo" },
  }]);
  assert.match(html, /<img[^>]+src="https:\/\/example.com\/photo.png"/);
  assert.doesNotMatch(html, /agent-os-user-bubble-content|data-agent-os-inline-file-ref/);
});

test("attached recordings play from audio cards, not the browser's own player", () => {
  const recording = (name: string) => ({
    type: "audio" as const,
    source: { type: "url" as const, value: `https://example.com/${name}`, mimeType: "audio/mp4" },
    metadata: { filename: name, driveObjectId: name },
  });
  const html = render([
    recording("meeting-20261202-1804-you.m4a"),
    recording("meeting-20261202-1804-meeting.m4a"),
    { type: "text", text: "Please write the minutes." },
  ]);
  assert.equal((html.match(/agent-os-audio-card"/g) ?? []).length, 2);
  assert.doesNotMatch(html, /<audio[^>]*controls/);
  assert.match(html, /aria-label="Play: meeting-20261202-1804-you.m4a"/);
  assert.match(html, /<audio[^>]+src="https:\/\/example.com\/meeting-20261202-1804-meeting.m4a"[^>]*preload="metadata"/);
  assert.match(html, /<a[^>]+href="https:\/\/example.com\/meeting-20261202-1804-you.m4a"[^>]+download="meeting-20261202-1804-you.m4a"/);
});

test("a background completion is an expandable event outside user bubbles and the prompt navigator", () => {
  const prompt = processFollowUpPrompt({
    locale: "en", note: "review the results", process: {
      pid: "123", command: "pnpm test", exitCode: 1, startedAt: "2026-12-01T00:00:00Z",
      endedAt: "2026-12-01T00:00:18Z", stdoutTail: "Suite finished", stderrTail: "1 test failed", truncated: false,
    },
  });
  for (const content of [prompt, [{ type: "text" as const, text: prompt }]]) {
    const html = render(content);
    assert.match(html, /<details[^>]+data-message-id="message"/);
    assert.match(html, /<summary[^>]*>.*Background run failed.*18s.*Details.*<\/summary>/);
    assert.match(html, /pnpm test/);
    assert.match(html, /1 test failed/);
    assert.doesNotMatch(html, /copilot-user-message|agent-os-user-bubble|review the results|Reply in English/);
  }
  for (const mixed of [prompt + " some text", [document, { type: "text" as const, text: prompt }]]) {
    assert.match(render(mixed), /data-testid="copilot-user-message"/);
  }
});

test("a picture's pill is kept out of the bubble's prose rules, so it is as tall as a PDF's", () => {
  const picture = {
    driveObjectId: "photo",
    filename: "img_v3_0216n.png",
    mimeType: "image/png",
    downloadUrl: "http://127.0.0.1:55331/storage/v1/s3/b/photo",
    previewUrl: "/api/chat/attachments/photo/preview",
  };
  const html = renderToStaticMarkup(createElement(LocaleProvider, {
    initialLocale: "en",
    children: createElement(InlineFileReferenceProvider, {
      attachments: [picture], onPreview: () => {},
      children: createElement(AgentOsCopilotUserMessage, {
        message: { id: "message", role: "user", content: "📎 img_v3_0216n.png i have this since may 22 2026" },
      }),
    }),
  }));
  assert.match(html, /class="agent-os-inline-file-ref not-prose"[^>]*data-agent-os-inline-file-ref="true"/);
  assert.match(html, /agent-os-inline-file-ref__thumb/);
});

test("what a person wrote renders as Markdown, keeping every new line they typed", () => {
  const html = render("**Check** these:\n- one\n- `two`\n\nfirst line\nsecond line");
  assert.match(html, /class="agent-os-user-markdown not-prose"/);
  assert.match(html, /<strong>Check<\/strong>/);
  assert.match(html, /<ul[^>]*>\s*<li[^>]*>one<\/li>\s*<li[^>]*><code[^>]*>two<\/code><\/li>\s*<\/ul>/);
  assert.match(html, /first line<br\/>\s*second line/);
});

test("a file chip keeps its place inside the Markdown", () => {
  const html = render([document, { type: "text", text: `- 確認してください 📎 ${filename}\n- 続き` }]);
  assert.equal((html.match(/data-agent-os-inline-file-ref="true"/g) ?? []).length, 1);
  assert.match(html, /<li[^>]*>確認してください <button[^>]*data-agent-os-inline-file-ref="true"/);
  assert.match(html, /<li[^>]*>続き<\/li>/);
  assert.doesNotMatch(html, /data-agent-os-chip-slot|\uE000|\uE001/);
});

test("an unreferenced document after a list gets its own paragraph, not the list's last item", () => {
  const html = render([document, { type: "text", text: "- one\n- two" }]);
  assert.match(html, /<\/ul>\s*<p[^>]*><button[^>]*data-agent-os-inline-file-ref="true"/);
});

test("raw HTML shows as text and a picture's Markdown is only a link", () => {
  const html = render("<b>bold?</b> ![logo](https://example.com/logo.png)");
  assert.doesNotMatch(html, /<b>|<img/);
  assert.match(html, /&lt;b&gt;bold\?&lt;\/b&gt;/);
  assert.match(html, /<a href="https:\/\/example.com\/logo.png" target="_blank" rel="noopener noreferrer"[^>]*>logo<\/a>/);
});

test("a command's chip stays its own block between Markdown runs", () => {
  const html = render("before\n\n<use-skill>Use the deploy skill.</use-skill>\n\n**after**");
  const chip = html.indexOf("aria-expanded");
  assert.ok(chip > html.indexOf(">before<"));
  assert.ok(chip < html.indexOf("<strong>after</strong>"));
  assert.equal((html.match(/class="agent-os-user-markdown/g) ?? []).length, 2);
});

test("the hover row shows when the message was sent, with the full date as its tooltip", () => {
  const html = render("hello", { createdAt: "2026-02-03T04:05:00Z" });
  assert.match(html, /<time dateTime="2026-02-03T04:05:00.000Z" title="[^"]+" class="agent-os-user-message-actions__time">/);
  assert.doesNotMatch(render("hello"), /<time/);
});
