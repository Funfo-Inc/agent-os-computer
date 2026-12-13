import assert from "node:assert/strict";
import { HOSTING_NAMES } from "../../lib/naming/hosting-names";
import { test } from "node:test";

import type { Locale } from "@/lib/i18n/locales";

import { GOOGLE_LIMITED_USE_EN, LEGAL_CHROME, type LegalDocument, type LegalDocumentKind } from "./legal-copy";
import { LEGAL_DOCUMENTS, legalSlots } from "./legal-documents";
import { tokenizeLegalInline } from "./legal-inline";

// The legal pages' guard: three hand-written variants per document must stay
// one document. Reviewers (Google's OAuth verification, YouTube API audits,
// Meta's data-deletion URL) check specific anchors, links and sentences, so
// losing one in a single locale is a failed review, not a typo.

const LOCALES: Locale[] = ["en", "ja", "zh-CN"];
const KINDS = Object.keys(LEGAL_DOCUMENTS) as LegalDocumentKind[];

function texts(doc: LegalDocument): string[] {
  return doc.sections.flatMap((section) => [
    section.heading,
    ...section.blocks.flatMap((block) => (block.kind === "ul" ? block.items : [block.text])),
  ]);
}

function sectionTexts(doc: LegalDocument, id: string): string[] {
  const section = doc.sections.find((s) => s.id === id);
  assert.ok(section, `missing section #${id}`);
  return section.blocks.flatMap((block) => (block.kind === "ul" ? block.items : [block.text]));
}

function links(text: string): string[] {
  return tokenizeLegalInline(text).flatMap((token) => (token.kind === "link" ? [token.href] : []));
}

function slots(text: string): string[] {
  return tokenizeLegalInline(text).flatMap((token) => (token.kind === "slot" ? [token.name] : []));
}

/** Bracketed placeholders like [BACKUP PERIOD]: a fact nobody has filled in yet. */
function placeholders(text: string): string[] {
  return [...text.matchAll(/\[([A-Z][A-Z ]+)\](?!\()/g)].map((match) => match[1]);
}

const uniqueSorted = (values: string[]) => [...new Set(values)].sort();

test("every locale has the same sections, in the same order", () => {
  for (const kind of KINDS) {
    const ids = (locale: Locale) => LEGAL_DOCUMENTS[kind][locale].sections.map((section) => section.id);
    for (const locale of LOCALES) {
      assert.deepEqual(ids(locale), ids("en"), `${kind} ${locale}`);
      assert.equal(new Set(ids(locale)).size, ids(locale).length, `${kind} ${locale}: duplicate section id`);
    }
  }
});

test("the anchors reviewers link to exist", () => {
  const privacy = LEGAL_DOCUMENTS.privacy.en.sections.map((section) => section.id);
  for (const id of ["data-deletion", "google-user-data", "youtube", "tiktok", "how-we-use", "sharing", "outside-japan", "security", "your-requests", "cookies", "contact"]) {
    assert.ok(privacy.includes(id), `privacy is missing #${id}`);
  }
  const terms = LEGAL_DOCUMENTS.terms.en.sections.map((section) => section.id);
  for (const id of ["third-party-services", "acceptable-use", "your-agents", "governing-law", "contact"]) {
    assert.ok(terms.includes(id), `terms is missing #${id}`);
  }
});

test("each section links the same places, uses the same facts and placeholders in every locale", () => {
  for (const kind of KINDS) {
    for (const section of LEGAL_DOCUMENTS[kind].en.sections) {
      const per = (locale: Locale, pick: (text: string) => string[]) =>
        uniqueSorted(sectionTexts(LEGAL_DOCUMENTS[kind][locale], section.id).flatMap(pick));
      for (const locale of LOCALES) {
        const where = `${kind} #${section.id} ${locale}`;
        assert.deepEqual(per(locale, links), per("en", links), `${where}: links`);
        assert.deepEqual(per(locale, slots), per("en", slots), `${where}: slots`);
        assert.deepEqual(per(locale, placeholders), per("en", placeholders), `${where}: placeholders`);
      }
    }
  }
});

test("nothing the pages print is still an unfilled placeholder", () => {
  for (const kind of KINDS) {
    for (const locale of LOCALES) {
      const filled = Object.values(legalSlots(locale));
      for (const text of [...texts(LEGAL_DOCUMENTS[kind][locale]), ...filled]) {
        assert.deepEqual(placeholders(text), [], `${kind} ${locale}: ${text.slice(0, 60)}`);
      }
    }
  }
});

test("links go to a real page, section or https URL, and slots are known facts", () => {
  const known = new Set(Object.keys(legalSlots("en")));
  for (const kind of KINDS) {
    for (const locale of LOCALES) {
      const doc = LEGAL_DOCUMENTS[kind][locale];
      const ids = new Set(doc.sections.map((section) => section.id));
      for (const text of [...texts(doc), LEGAL_CHROME[locale].effective]) {
        for (const href of links(text)) {
          const ok = href.startsWith("https://") || href === "/privacy" || href === "/terms" || (href.startsWith("#") && ids.has(href.slice(1)));
          assert.ok(ok, `${kind} ${locale}: bad link ${href}`);
        }
        for (const name of slots(text)) assert.ok(known.has(name), `${kind} ${locale}: unknown slot {${name}}`);
      }
    }
  }
});

test("the privacy policy carries the Google Limited Use sentence verbatim, with the English original in every locale", () => {
  assert.match(GOOGLE_LIMITED_USE_EN, /^Agent OS's use and transfer to any other app of information received from Google APIs will adhere to the \[Google API Services User Data Policy\]\(https:\/\/developers\.google\.com\/terms\/api-services-user-data-policy\), including the Limited Use requirements\.$/);
  for (const locale of LOCALES) {
    const section = LEGAL_DOCUMENTS.privacy[locale].sections.find((s) => s.id === "google-user-data")!;
    const quotes = section.blocks.filter((block) => block.kind === "quote");
    const original = quotes.find((block) => block.text === GOOGLE_LIMITED_USE_EN);
    assert.ok(original, `${locale}: the English Limited Use sentence is missing`);
    if (locale !== "en") {
      assert.equal(original.lang, "en", `${locale}: mark the quoted original as English`);
      assert.ok(quotes.length >= 2, `${locale}: translate the Limited Use sentence before quoting the original`);
    }
  }
});

test("the TikTok disclosures are in every locale", () => {
  // TikTok's app review reads this section: its Terms and Privacy Policy, and
  // how to end the connection and have the data deleted.
  for (const locale of LOCALES) {
    const tiktok = sectionTexts(LEGAL_DOCUMENTS.privacy[locale], "tiktok");
    const hrefs = tiktok.flatMap(links);
    for (const url of ["https://www.tiktok.com/legal/terms-of-service", "https://www.tiktok.com/legal/privacy-policy", "#data-deletion"]) {
      assert.ok(hrefs.includes(url), `privacy ${locale} #tiktok: missing ${url}`);
    }
    assert.ok(tiktok.join("\n").includes("{email}"), `privacy ${locale} #tiktok: say where to send a deletion request`);
  }
});

test("the YouTube disclosures are in every locale", () => {
  for (const locale of LOCALES) {
    const youtube = sectionTexts(LEGAL_DOCUMENTS.privacy[locale], "youtube").flatMap(links);
    for (const url of ["https://www.youtube.com/t/terms", "https://policies.google.com/privacy", "https://security.google.com/settings/security/permissions"]) {
      assert.ok(youtube.includes(url), `privacy ${locale} #youtube: missing ${url}`);
    }
    const deletion = sectionTexts(LEGAL_DOCUMENTS.privacy[locale], "data-deletion").join("\n");
    assert.ok(deletion.includes("{email}"), `privacy ${locale} #data-deletion: say where to send a deletion request`);
    const thirdParty = sectionTexts(LEGAL_DOCUMENTS.terms[locale], "third-party-services").flatMap(links);
    assert.ok(thirdParty.includes("https://www.youtube.com/t/terms"), `terms ${locale}: link the YouTube Terms of Service`);
  }
  assert.ok(
    sectionTexts(LEGAL_DOCUMENTS.terms.en, "third-party-services").some((text) =>
      text.startsWith("By using the YouTube features of Agent OS, you agree to be bound by the [YouTube Terms of Service](https://www.youtube.com/t/terms)."),
    ),
  );
});

test("translations are written out, not copied from the English", () => {
  for (const kind of KINDS) {
    for (const locale of ["ja", "zh-CN"] as const) {
      const doc = LEGAL_DOCUMENTS[kind][locale];
      const en = LEGAL_DOCUMENTS[kind].en;
      assert.notEqual(doc.title, en.title);
      assert.notEqual(doc.description, en.description);
      doc.sections.forEach((section, index) => {
        assert.notEqual(section.heading.trim(), "", `${kind} ${locale}: empty heading`);
        // Headings that are a name stay the same in every language.
        if (!["Cookie", "TikTok"].includes(section.heading)) assert.notEqual(section.heading, en.sections[index].heading, `${kind} ${locale} #${section.id}`);
      });
      for (const text of texts(doc)) assert.notEqual(text.trim(), "", `${kind} ${locale}: empty text`);
    }
  }
});

test("surfaced naming rules hold (AGENTS.md): the product, the agent computer, no vendors behind it", () => {
  const forbidden = [
    /Funfo Agent OS/i, /\bMastra\b/i, ...HOSTING_NAMES.map((name) => new RegExp(`\\b${name}\\b`, "i")), /\bruntime\b/i,
    // Service providers are named by category, not by vendor (an open question for the owner).
    /OpenAI/i, /Anthropic/i, /Supabase/i, /Cloudflare/i, /Vercel/i, /Sentry/i, /AgentMail/i, /Twilio/i, /OpenRouter/i,
  ];
  for (const kind of KINDS) {
    for (const locale of LOCALES) {
      for (const text of texts(LEGAL_DOCUMENTS[kind][locale])) {
        for (const pattern of forbidden) assert.doesNotMatch(text, pattern, `${kind} ${locale}`);
        // "workspace" survives only as the vendor's product name.
        assert.doesNotMatch(text.replaceAll("Google Workspace", ""), /workspace|ワークスペース|工作区/i, `${kind} ${locale}`);
      }
    }
  }
});
