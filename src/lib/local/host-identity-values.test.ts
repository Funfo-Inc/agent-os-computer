import assert from "node:assert/strict";
import test from "node:test";

import {
  cleanComputerName,
  cleanPersonName,
  firstAppleLanguage,
  localeFromHostLanguage,
  resolveHostIdentity,
  slugFromComputerName,
} from "./host-identity-values";

test("what macOS gives is passed on, tidied", () => {
  assert.deepEqual(
    resolveHostIdentity({
      computerName: "Hana’s  MacBook Pro\n",
      fullName: " Hana Sato ",
      shortName: "hana",
      language: "ja-JP",
    }),
    { computerName: "Hana’s MacBook Pro", personName: "Hana Sato", shortName: "hana", locale: "ja" },
  );
});

test("a Mac with no name is \"My Mac\"", () => {
  assert.equal(resolveHostIdentity({ computerName: "", fullName: "Hana" }).computerName, "My Mac");
  assert.equal(resolveHostIdentity({ computerName: "   " }).computerName, "My Mac");
});

test("with no full name the short name fills the box, and with neither it is empty", () => {
  assert.equal(resolveHostIdentity({ fullName: "", shortName: "hana" }).personName, "hana");
  assert.equal(resolveHostIdentity({ fullName: "", shortName: "" }).personName, "");
});

test("nothing at all still gives a usable answer", () => {
  const expected = { computerName: "My Mac", personName: "", shortName: "", locale: "en" };
  assert.deepEqual(resolveHostIdentity(null), expected);
  assert.deepEqual(resolveHostIdentity({}), expected);
  assert.deepEqual(resolveHostIdentity({ computerName: 7, fullName: null, shortName: undefined, language: {} }), expected);
});

test("names are cut to the lengths the forms allow", () => {
  const identity = resolveHostIdentity({ computerName: "m".repeat(80), fullName: "n".repeat(80) });
  assert.equal(identity.computerName.length, 64);
  assert.equal(identity.personName.length, 48);
});

test("the macOS language maps to en, ja or zh-CN, else en", () => {
  assert.equal(localeFromHostLanguage("en-JP"), "en");
  assert.equal(localeFromHostLanguage("ja"), "ja");
  assert.equal(localeFromHostLanguage("ja-JP"), "ja");
  assert.equal(localeFromHostLanguage("zh-Hans-CN"), "zh-CN");
  assert.equal(localeFromHostLanguage("zh_CN"), "zh-CN");
  assert.equal(localeFromHostLanguage("zh-Hant-TW"), "zh-CN");
  assert.equal(localeFromHostLanguage("fr-FR"), "en");
  assert.equal(localeFromHostLanguage("jam"), "en");
  assert.equal(localeFromHostLanguage(""), "en");
  assert.equal(localeFromHostLanguage(undefined), "en");
});

test("the first language is read out of what `defaults` prints", () => {
  assert.equal(firstAppleLanguage('(\n    "ja-JP",\n    "en-JP"\n)'), "ja-JP");
  assert.equal(firstAppleLanguage("(\n    en\n)"), "en");
  assert.equal(firstAppleLanguage('(\n    "zh-Hans-CN"\n)'), "zh-Hans-CN");
  assert.equal(firstAppleLanguage("(\n)"), "");
  assert.equal(firstAppleLanguage(""), "");
});

test("typed names are tidied, with the fallback only for the Mac", () => {
  assert.equal(cleanPersonName("  Hana   Sato "), "Hana Sato");
  assert.equal(cleanPersonName("   "), "");
  assert.equal(cleanPersonName(12), "");
  assert.equal(cleanComputerName("  Studio  Mac "), "Studio Mac");
  assert.equal(cleanComputerName(""), "My Mac");
});

test("the address is made from the Mac's name", () => {
  assert.equal(slugFromComputerName("Hana’s MacBook Pro"), "hanas-macbook-pro");
  assert.equal(slugFromComputerName("Hana's MacBook Pro"), "hanas-macbook-pro");
  assert.equal(slugFromComputerName("My Mac"), "my-mac");
  assert.equal(slugFromComputerName("Café Mac mini (2)"), "cafe-mac-mini-2");
  assert.equal(slugFromComputerName("書斎のMac"), "mac");
});

test("the address is at most 24 characters with no dash at either end", () => {
  const slug = slugFromComputerName("The Very Long Name Of A MacBook Pro");
  assert.equal(slug, "the-very-long-name-of-a");
  assert.match(slug, /^[a-z0-9](?:[a-z0-9-]{0,22}[a-z0-9])?$/);
});

test("a name with nothing usable, or another page's address, gives `mac`", () => {
  assert.equal(slugFromComputerName("書斎"), "mac");
  assert.equal(slugFromComputerName(""), "mac");
  assert.equal(slugFromComputerName("X"), "mac");
  assert.equal(slugFromComputerName("Settings", (slug) => slug === "settings"), "mac");
  assert.equal(slugFromComputerName("App", (slug) => slug === "app"), "mac");
});
