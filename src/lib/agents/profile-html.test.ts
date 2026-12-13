import assert from "node:assert/strict";
import { test } from "node:test";

import { SPECIALIST_HUE, blobMark, markAccent } from "@/components/agent-art/blob";

import {
  AGENT_PROFILE_HTML_MAX_BYTES,
  PROFILE_ACCENT_VARS,
  PROFILE_DOC_CSP,
  composeProfileDoc,
  profileAccentCss,
  profileHtmlByteLength,
  validateProfileHtml,
} from "./profile-html";

// --- composeProfileDoc ------------------------------------------------------

test("composeProfileDoc prepends the no-network CSP meta", () => {
  const doc = composeProfileDoc("<h1>Hi</h1>");
  assert.ok(
    doc.includes(
      `<meta http-equiv="Content-Security-Policy" content="${PROFILE_DOC_CSP}">`,
    ),
    "composed document must carry the CSP meta",
  );
  // The CSP itself must stay no-network: nothing loads except inline
  // styles/scripts and data: images.
  assert.ok(PROFILE_DOC_CSP.includes("default-src 'none'"));
  assert.ok(PROFILE_DOC_CSP.includes("style-src 'unsafe-inline'"));
  assert.ok(PROFILE_DOC_CSP.includes("script-src 'unsafe-inline'"));
  assert.ok(PROFILE_DOC_CSP.includes("img-src data:"));
  // The CSP meta must come BEFORE the profile content so it applies to it.
  assert.ok(
    doc.indexOf("Content-Security-Policy") < doc.indexOf("<h1>Hi</h1>"),
    "CSP meta must precede the profile content",
  );
});

test("composeProfileDoc embeds the profile content in the body", () => {
  const doc = composeProfileDoc("<p>profile body</p>");
  assert.ok(doc.includes("<p>profile body</p>"));
  assert.match(doc, /^<!doctype html>/);
});

test("composeProfileDoc stamps the dark class only when the theme is dark", () => {
  assert.ok(composeProfileDoc("<p>x</p>", { dark: true }).includes('<html class="dark">'));
  assert.ok(composeProfileDoc("<p>x</p>", { dark: false }).includes("<html>"));
  assert.ok(!composeProfileDoc("<p>x</p>", { dark: false }).includes('class="dark"'));
  assert.ok(!composeProfileDoc("<p>x</p>").includes('class="dark"'));
});

// --- 64 KB cap ---------------------------------------------------------------

test("profileHtmlByteLength counts UTF-8 bytes, not characters", () => {
  assert.equal(profileHtmlByteLength("abc"), 3);
  // Multibyte: あ is 3 bytes in UTF-8.
  assert.equal(profileHtmlByteLength("あ"), 3);
});

test("validateProfileHtml accepts documents up to the cap", () => {
  const atCap = "x".repeat(AGENT_PROFILE_HTML_MAX_BYTES);
  const result = validateProfileHtml(atCap);
  assert.ok(result.ok, "a document exactly at the cap is accepted");
  if (result.ok) assert.equal(result.profileHtml, atCap);
});

test("validateProfileHtml rejects documents over the cap with a clear error", () => {
  const oversize = "x".repeat(AGENT_PROFILE_HTML_MAX_BYTES + 1);
  const result = validateProfileHtml(oversize);
  assert.ok(!result.ok, "an oversized document is rejected");
  if (!result.ok) {
    assert.match(result.error, /too large/);
    assert.match(result.error, /64 KB/);
  }
});

test("validateProfileHtml rejects multibyte documents whose BYTE size exceeds the cap", () => {
  // Character count is well under the cap, but UTF-8 byte size is over it.
  const multibyte = "あ".repeat(Math.ceil(AGENT_PROFILE_HTML_MAX_BYTES / 3) + 1);
  const result = validateProfileHtml(multibyte);
  assert.ok(!result.ok, "byte size (not character count) drives the cap");
});

test("validateProfileHtml treats null/undefined/blank as clearing the profile", () => {
  for (const value of [null, undefined, "", "   \n"]) {
    const result = validateProfileHtml(value);
    assert.ok(result.ok);
    if (result.ok) assert.equal(result.profileHtml, null);
  }
});

test("validateProfileHtml rejects non-string values", () => {
  for (const value of [42, true, {}, []]) {
    const result = validateProfileHtml(value);
    assert.ok(!result.ok, `${JSON.stringify(value)} must be rejected`);
  }
});

// --- accent tokens ----------------------------------------------------------

test("profileAccentCss hands the document every accent var, in both themes", () => {
  const css = profileAccentCss({ slug: "amina", name: "Amina" })!;
  for (const name of PROFILE_ACCENT_VARS) {
    assert.ok(css.includes(`${name}:`), `${name} missing from the token block`);
  }
  // Light on :root, dark under html.dark — the same convention the composed
  // document stamps for the theme, and what the skill documents.
  assert.ok(css.startsWith(":root{"), "light theme must be the base");
  assert.ok(css.includes("}html.dark{"), "dark theme must override under html.dark");
  // The hue is a bare number so a card can build its own colours from it.
  assert.match(css, /--agent-hue:\d+;/);
});

test("a profile's accent is the hue of the avatar it renders under", () => {
  const accent = markAccent(blobMark("amina"));
  const css = profileAccentCss({ slug: "@amina", name: "Amina" })!;
  assert.ok(css.includes(`--agent-hue:${accent.hue};`), "the card and the mark disagree on hue");
  assert.ok(css.includes(`--agent-accent:${accent.accent};`));
});

test("an installed specialist's card takes the template's pinned colour", () => {
  // The case this was built for: the hub card is gold, so the agent's avatar is
  // gold, so its profile card has to be gold too.
  const css = profileAccentCss({ slug: "screenshot-librarian-c639fcc9" })!;
  assert.ok(css.includes(`--agent-hue:${SPECIALIST_HUE["screenshot-librarian"]};`));
  // And a stamped provenance still wins over the slug.
  const converted = profileAccentCss({ slug: "screenshot-librarian-c639fcc9", templateId: "github" })!;
  assert.ok(converted.includes(`--agent-hue:${SPECIALIST_HUE.github};`));
});

test("the admin's card gets the brand mark's accent", () => {
  const admin = profileAccentCss({ slug: "administrator", name: "管理者" })!;
  const forced = profileAccentCss({ slug: "amina", isLeader: true })!;
  assert.equal(admin, forced, "isLeader must render the same brand accent as the admin slug");
  assert.notEqual(admin, profileAccentCss({ slug: "amina" }), "the admin must not hash like an agent");
});

test("an agent with nothing to identify it gets no accent rather than a wrong one", () => {
  assert.equal(profileAccentCss({}), null);
  assert.equal(profileAccentCss({ slug: "  ", name: "" }), null);
});

test("composeProfileDoc puts host CSS in the head, so the card can still override", () => {
  const doc = composeProfileDoc("<h1>Hi</h1>", { headCss: ":root{--agent-accent:hsl(62 62% 32%)}" });
  assert.ok(doc.includes("<style>:root{--agent-accent:hsl(62 62% 32%)}</style>"));
  assert.ok(doc.indexOf("--agent-accent") < doc.indexOf("</head>"), "tokens must land in the head");
  assert.ok(doc.indexOf("--agent-accent") < doc.indexOf("<h1>Hi</h1>"), "tokens must precede the card");
  // Nothing injected when there is nothing to inject.
  assert.ok(!composeProfileDoc("<h1>Hi</h1>").includes("<style>:root"));
});

test("host CSS can never close its own style element", () => {
  const doc = composeProfileDoc("<h1>Hi</h1>", { headCss: "</style><script>alert(1)</script>" });
  assert.ok(!doc.includes("<script>alert(1)</script>"), "markup escaped the style element");
});
