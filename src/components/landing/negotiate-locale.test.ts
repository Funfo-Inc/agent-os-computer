import assert from "node:assert/strict";
import { test } from "node:test";

import {
  localeForLanguageTag,
  localeFromAcceptLanguage,
  localeFromQuery,
  localeFromCountry,
  negotiateLandingLocale,
} from "./negotiate-locale";

test("a language tag maps on its primary subtag only", () => {
  assert.equal(localeForLanguageTag("ja"), "ja");
  assert.equal(localeForLanguageTag("ja-JP"), "ja");
  assert.equal(localeForLanguageTag("en-GB"), "en");
  assert.equal(localeForLanguageTag("zh-CN"), "zh-CN");
  assert.equal(localeForLanguageTag("zh-Hant-TW"), "zh-CN");
  assert.equal(localeForLanguageTag("ZH"), "zh-CN");
  assert.equal(localeForLanguageTag("fr"), null);
  assert.equal(localeForLanguageTag(""), null);
});

test("the query wins, and an unknown value is ignored rather than defaulted", () => {
  assert.equal(localeFromQuery("en"), "en");
  assert.equal(localeFromQuery(["zh-CN", "en"]), "zh-CN");
  assert.equal(localeFromQuery("fr"), null);
  assert.equal(localeFromQuery(undefined), null);
});

test("Accept-Language is read by quality, then by order", () => {
  assert.equal(localeFromAcceptLanguage("en-US,en;q=0.9,ja;q=0.8"), "en");
  assert.equal(localeFromAcceptLanguage("fr;q=0.9, ja;q=0.8, en;q=0.7"), "ja");
  assert.equal(localeFromAcceptLanguage("fr-CH, de;q=0.9, zh-TW;q=0.8"), "zh-CN");
  assert.equal(localeFromAcceptLanguage("en;q=0.5, ja"), "ja");
  assert.equal(localeFromAcceptLanguage("*"), null);
  assert.equal(localeFromAcceptLanguage("fr, de"), null);
  assert.equal(localeFromAcceptLanguage(""), null);
  assert.equal(localeFromAcceptLanguage(null), null);
});

test("negotiation falls through query → header → the product default", () => {
  assert.equal(negotiateLandingLocale("en", "ja"), "en");
  assert.equal(negotiateLandingLocale("fr", "zh-CN,en;q=0.8"), "zh-CN");
  assert.equal(negotiateLandingLocale(undefined, "fr"), "ja");
  assert.equal(negotiateLandingLocale(undefined, null), "ja");
});


test("explicit choices and account language outrank browser and location", () => {
  const preferences = { savedLocale: "zh-CN", accountLocale: "en", country: "JP" };
  assert.equal(negotiateLandingLocale("ja", "en", preferences), "ja");
  assert.equal(negotiateLandingLocale(undefined, "ja", preferences), "zh-CN");
  assert.equal(negotiateLandingLocale(undefined, "ja", { accountLocale: "en", country: "JP" }), "en");
  assert.equal(negotiateLandingLocale("invalid", "zh", { savedLocale: "invalid", accountLocale: 1 }), "zh-CN");
});

test("location is only used when no supported language preference exists", () => {
  assert.equal(negotiateLandingLocale(undefined, "en-US", { country: "JP" }), "en");
  assert.equal(negotiateLandingLocale(undefined, "ja", { country: "US" }), "ja");
  assert.equal(negotiateLandingLocale(undefined, null, { country: "JP" }), "ja");
  assert.equal(negotiateLandingLocale(undefined, "fr", { country: "CN" }), "zh-CN");
  assert.equal(negotiateLandingLocale(undefined, "fr", { country: "FR" }), "en");
  assert.equal(localeFromCountry(" jp "), "ja");
  assert.equal(localeFromCountry(null), null);
  assert.equal(localeFromCountry("invalid"), null);
  assert.equal(localeFromAcceptLanguage("en;q=0,ja;q=0.5"), "ja");
  assert.equal(localeFromAcceptLanguage("en;q=2,ja;q=0.5"), "ja");
});
