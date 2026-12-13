import assert from "node:assert/strict";
import { test } from "node:test";

import { workspaceInvitationEmail } from "./invitation-email";
import {
  EMAIL_PHONE_STYLE,
  EMAIL_WRAP,
  emailBrandMarkUrl,
  emailButton,
  emailCode,
  emailContext,
  emailLayout,
  emailNote,
  emailPanel,
  emailQuote,
} from "./layout";

test("the header shows the hosted brand mark when the app origin is known", () => {
  const html = emailLayout({ lang: "en", title: "Hi", appUrl: "https://app.example.com/some/path" });
  assert.ok(html.includes('src="https://app.example.com/images/agent-os-mark-transparent.png"'));
  assert.ok(html.includes(">Agent OS</td>"), "the wordmark sits beside the mark");
});

test("without an app origin the header is the wordmark alone", () => {
  for (const appUrl of [null, undefined, "", "not a url"]) {
    const html = emailLayout({ lang: "ja", title: "Hi", appUrl });
    assert.ok(!html.includes("<img"), `no image for ${JSON.stringify(appUrl)}`);
    assert.ok(html.includes(">Agent OS</td>"));
  }
  assert.equal(emailBrandMarkUrl("not a url"), null);
});

test("every caller-supplied string is escaped", () => {
  const evil = `<script>alert("x")</script>&'`;
  const html =
    emailLayout({ lang: "en", title: evil, intro: evil, preheader: evil, footer: evil }) +
    emailPanel({ label: evil, value: evil, note: evil }) +
    emailQuote(evil) +
    emailContext({ label: evil, text: evil }) +
    emailButton({ label: evil, href: `https://x.test/?q="><script>` });
  assert.ok(!html.includes("<script>"));
  assert.ok(html.includes("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;&amp;&#39;"));
});

test("the button is the only place the link appears in the HTML", () => {
  const href = "https://project.supabase.co/auth/v1/verify?token=abc&type=invite";
  const html = emailButton({ label: "Accept invitation", href });
  assert.equal(html.split("https://project.supabase.co").length - 1, 1, "href only, never printed as text");
});

test("optional sections stay out when they have nothing to say", () => {
  const html = emailLayout({ lang: "en", title: "Only a title" });
  assert.ok(!html.includes("border-top:1px solid"), "no footer band");
  assert.ok(!html.includes("display:none"), "no preheader");
});

test("inside the card a message, a quote and a labelled value are plain text, not boxes", () => {
  const blocks = [
    emailQuote("A message"),
    emailContext({ label: "You wrote:", text: "A question" }),
    emailPanel({ label: "Agent computer", value: "acme-hq", note: "You were invited as member." }),
  ];
  for (const block of blocks) {
    assert.ok(!/background-color|border-radius|border:/.test(block), block);
  }
  // The card itself is the only frame the layout draws.
  const html = emailLayout({ lang: "en", title: "Hi", body: blocks.join("") });
  assert.equal(html.split("border-radius:16px").length - 1, 1);
});

test("a line break is a <br />, so a mail app that rewrites whitespace cannot move it", () => {
  const quote = emailQuote("First\n\n• one\n• two");
  assert.ok(quote.includes(">First<br />\n<br />\n• one<br />\n• two</div>"));
  const context = emailContext({ label: "You wrote:", text: "Line one\nLine two" });
  assert.ok(context.includes("Line one<br />\nLine two</div>"));
  // Nothing is pre-wrap: there, a line break an app puts between two tags
  // shows as a blank line, and the breaks it flattens inside the text are lost.
  const html = emailLayout({
    lang: "en",
    title: "Hi",
    intro: "Intro",
    body:
      quote +
      context +
      emailPanel({ label: "Label", value: "Value", note: "Note" }) +
      emailCode("482913") +
      emailNote("Expires soon.") +
      emailButton({ label: "Open", href: "https://app.example.com" }),
    footer: "Footer",
  });
  assert.ok(!html.includes("white-space"));
});

test("nothing can make the mail wider than a phone's screen", () => {
  const html = emailLayout({ lang: "en", title: "Hi", intro: "Intro", body: emailQuote("A message"), footer: "Footer" });
  // Content cannot widen a fixed table, so the card stays the width it is given.
  assert.equal(html.split("table-layout:fixed").length - 1, 2, "the page and the card");
  assert.ok(html.includes('width="520" style="width:100%; max-width:520px; table-layout:fixed;'));
  // A long path or URL wraps in every cell that holds caller text.
  assert.equal(html.split(EMAIL_WRAP).length - 1, 3, "the title, body and footer cells");
  // `anywhere` follows its older alias so it wins where a client knows both.
  assert.ok(EMAIL_WRAP.indexOf("word-wrap:break-word") < EMAIL_WRAP.indexOf("overflow-wrap:anywhere"));
  assert.ok(EMAIL_WRAP.includes("word-break:break-word"), "the one Gmail keeps");
});

test("a phone gets narrower margins where the client keeps the <style>", () => {
  const html = emailLayout({ lang: "en", title: "Hi", body: emailQuote("A message"), footer: "Footer" });
  assert.ok(html.includes(`<style>${EMAIL_PHONE_STYLE}</style>`));
  assert.ok(EMAIL_PHONE_STYLE.startsWith("@media (max-width:480px)"));
  // The rules name these classes; the inline padding stands where they are dropped.
  assert.ok(html.includes('class="email-page" style="padding:32px 16px;"'));
  assert.equal(html.split('class="email-pad"').length - 1, 4, "the header, title, body and footer cells");
  assert.ok(EMAIL_PHONE_STYLE.includes(".email-page {") && EMAIL_PHONE_STYLE.includes(".email-pad {"));
});

test("nothing in a mail opens in place", () => {
  // A long message once folded under "Show more" (a <details>). Opening it
  // broke the mail's scrolling in a phone's mail app, so a mail shows all it has.
  const long = Array.from({ length: 40 }, (_, i) => `Line ${i + 1}`).join("\n");
  const html = emailLayout({ lang: "en", title: "Hi", body: emailQuote(long), footer: "Footer" });
  assert.ok(html.includes("Line 1<br />") && html.includes("Line 40</div>"));
  assert.ok(!/<details|<summary/.test(html));
  assert.equal(html.split("<style>").length - 1, 1, "only the phone margins");
});

test("the existing-account invitation renders in the shared layout", () => {
  const email = workspaceInvitationEmail({
    workspaceName: "acme-hq",
    role: "member",
    notificationsUrl: "https://app.example.com/inbox/notifications",
    appUrl: "https://app.example.com",
  });
  assert.equal(email.subject, "You're invited to acme-hq");
  assert.ok(email.html.includes("agent-os-mark-transparent.png"));
  assert.ok(email.html.includes("Accept invitation"));
  assert.ok(email.html.includes("You were invited as member."));
  assert.ok(email.text.includes("https://app.example.com/inbox/notifications"));
});
