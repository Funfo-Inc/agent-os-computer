import assert from "node:assert/strict";
import { test } from "node:test";

import { SANDBOXED_HTML_NAV_TARGET_MAX } from "@/lib/html-sandbox";
import { SUPPORTED_LOCALES, type Locale } from "@/lib/i18n/locales";

import { LINE_PROFILE_HTML } from "./line-profile";

const LOCALES = SUPPORTED_LOCALES as readonly Locale[];

// The setup step and the example marker are assembled from per-locale strings,
// so a translation edit can drop either one in a single language without any
// other test noticing.

test("every locale's card offers the Channels control", () => {
  // The one interactive step on the card: connecting the channel is what makes
  // the agent work at all, and the card is where a new operator starts.
  for (const locale of LOCALES) {
    assert.match(
      LINE_PROFILE_HTML[locale],
      /data-nav="channels"/,
      `${locale}: the Channels-tab control is missing`,
    );
  }
});

test("the nav target fits what the host frame will accept", () => {
  // SandboxedHtmlFrame drops a longer target without comment, which would look
  // like a dead button rather than a rejected message.
  assert.ok("channels".length <= SANDBOXED_HTML_NAV_TARGET_MAX);
});

test("every locale marks the sample roster as an example", () => {
  // Without the marker the rows read as the agent's live audience — and the
  // card renders BEFORE a channel is connected, when the real roster is empty.
  for (const locale of LOCALES) {
    assert.match(
      LINE_PROFILE_HTML[locale],
      /class="sample"/,
      `${locale}: the roster panel is not marked as an example`,
    );
  }
});

test("the sample roster describes people, not one customer's business", () => {
  // The specialist manages an Official Account in general. Naming the rows
  // after shops narrowed it to retail — and made the panel read as live data.
  for (const locale of LOCALES) {
    assert.doesNotMatch(
      LINE_PROFILE_HTML[locale],
      /支店|分店|branch|Store|店舗/,
      `${locale}: the sample roster reads as a specific business, not an audience`,
    );
  }
});
