import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import type { Metadata } from "next";
import { resolveSitemap } from "next/dist/build/webpack/loaders/metadata/resolve-route-data";
import ts from "typescript";

import { LEGAL_PATHS, type LegalDocumentKind } from "@/components/legal/legal-copy";
import { legalMetadata } from "@/components/legal/legal-documents";
import { SITE_URL } from "@/lib/branding";
import { SUPPORTED_LOCALES, type Locale } from "@/lib/i18n/locales";

import sitemap from "./sitemap";

type Entry = { loc: string; languages: Record<string, string> };

/** The sitemap.xml the app serves, rendered by Next's own renderer, read back. */
function servedEntries(): Entry[] {
  const xml = resolveSitemap(sitemap());
  return [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map(([, body]) => ({
    loc: /<loc>([^<]*)<\/loc>/.exec(body)![1],
    languages: Object.fromEntries(
      [...body.matchAll(/hreflang="([^"]+)" href="([^"]+)"/g)].map(([, lang, href]) => [lang, href]),
    ),
  }));
}

const PATHS = ["/", ...(Object.keys(LEGAL_PATHS) as LegalDocumentKind[]).map((kind) => LEGAL_PATHS[kind])];

function entryFor(path: string, locale: Locale): Entry {
  const entry = servedEntries().find((e) => e.loc === `${SITE_URL}${path}?lang=${locale}`);
  assert.ok(entry, `sitemap lists ${path}?lang=${locale}`);
  return entry;
}

/** Page metadata's relative links, resolved the way Next resolves them. */
function absolute(metadata: Metadata) {
  const base = new URL(SITE_URL);
  const href = (value: unknown) => new URL(String(value), base).href;
  const languages = metadata.alternates?.languages as Record<string, string>;
  return {
    canonical: href(metadata.alternates?.canonical),
    languages: Object.fromEntries(Object.entries(languages).map(([lang, value]) => [lang, href(value)])),
  };
}

test("the sitemap lists every language of every public page, and never a bare URL", () => {
  const entries = servedEntries();
  assert.equal(entries.length, PATHS.length * SUPPORTED_LOCALES.length);
  for (const { loc } of entries) assert.match(loc, /\?lang=(en|ja|zh-CN)$/, loc);
});

test("each sitemap entry names itself and points x-default at a language URL", () => {
  for (const path of PATHS) {
    for (const locale of SUPPORTED_LOCALES) {
      const { loc, languages } = entryFor(path, locale);
      assert.equal(languages[locale], loc);
      assert.equal(languages["x-default"], `${SITE_URL}${path}?lang=en`);
      assert.deepEqual(Object.keys(languages).sort(), ["en", "ja", "x-default", "zh-CN"]);
    }
  }
});

test("a legal page's canonical and language links match its sitemap entry", () => {
  for (const kind of Object.keys(LEGAL_PATHS) as LegalDocumentKind[]) {
    for (const locale of SUPPORTED_LOCALES) {
      const entry = entryFor(LEGAL_PATHS[kind], locale);
      const page = absolute(legalMetadata(kind, locale));
      assert.equal(page.canonical, entry.loc);
      assert.deepEqual(page.languages, entry.languages);
    }
  }
});

// The landing page, transpiled on its own with sign-in, fonts and the page body stubbed.
function loadLandingPage(requestHeaders: Record<string, string>) {
  const filename = resolve(__dirname, "page.tsx");
  const { outputText } = ts.transpileModule(readFileSync(filename, "utf8"), {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  });
  const pageModule = { exports: {} as Record<string, unknown> };
  const require = createRequire(filename);
  const font = () => ({ variable: "font" });
  const mocks: Record<string, unknown> = {
    "next/font/google": { Comic_Neue: font, Noto_Sans_JP: font, Noto_Sans_SC: font },
    "next/headers": {
      headers: async () => new Headers(requestHeaders),
      cookies: async () => ({ get: () => undefined }),
    },
    "@/lib/supabase/server": {
      supabaseServer: async () => ({ auth: { getUser: async () => ({ data: { user: null } }) } }),
    },
    "@/components/landing/landing-page": { LandingPage: () => null },
    "@/components/landing/talent-catalog": { LANDING_SPECIALISTS: [] },
    "@/lib/landing/contact-channels": { landingContactChannels: () => [] },
  };
  runInNewContext(outputText, {
    module: pageModule,
    exports: pageModule.exports,
    require: (id: string) => (Object.hasOwn(mocks, id) ? mocks[id] : require(id)),
    URL,
  }, { filename });
  return pageModule.exports as {
    generateMetadata: (props: { searchParams: Promise<{ lang?: string }> }) => Promise<Metadata>;
  };
}

test("the landing page's canonical and language links match its sitemap entry", async () => {
  for (const locale of SUPPORTED_LOCALES) {
    const page = loadLandingPage({});
    const metadata = absolute(await page.generateMetadata({ searchParams: Promise.resolve({ lang: locale }) }));
    const entry = entryFor("/", locale);
    assert.equal(metadata.canonical, entry.loc);
    assert.deepEqual(metadata.languages, entry.languages);
  }
});

test("the bare landing URL, as Google crawls it, names the English URL canonical", async () => {
  // Google crawls from the US and sends no language.
  const page = loadLandingPage({ "x-vercel-ip-country": "US" });
  const metadata = absolute(await page.generateMetadata({ searchParams: Promise.resolve({}) }));
  assert.equal(metadata.canonical, `${SITE_URL}/?lang=en`);
  assert.equal(metadata.languages["x-default"], metadata.canonical);
});
