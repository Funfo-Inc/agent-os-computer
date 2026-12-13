import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { CHANNEL_PLACES_MAX_BYTES, googleMapsPlaceUrl, parseChannelPlaces, safeHttpsUrl } from "./channel-places";

const place = { name: "喫茶店", location: { lat: 35.01, lng: 135.77 }, sourceUrl: "https://example.com/shop" };
const parse = (value: unknown) => parseChannelPlaces(JSON.stringify(value));
const manifest = { version: 1, title: "京都", language: "ja", places: [place] };

test("maps accept independently sourced coordinates and verified opaque Google IDs", () => {
  assert.deepEqual(parse(manifest), manifest);
  assert.ok(parse({ ...manifest, places: [{ name: "Place", placeId: "verified_opaque-id" }] }));
  assert.ok(parse({ ...manifest, places: Array(20).fill(place) }));
});

test("invalid and unbounded data never becomes a map request", () => {
  for (const value of [null, [], { ...manifest, version: 2 }, { ...manifest, places: [] },
    { ...manifest, places: Array(21).fill(place) }, { ...manifest, language: "ja&key=override" },
    { ...manifest, apiKey: "document-key" }, { ...manifest, places: [{ name: "No location" }] },
    { ...manifest, places: [{ ...place, location: { lat: 91, lng: 135 } }] },
    { ...manifest, places: [{ ...place, location: { lat: 35, lng: -181 } }] },
    { ...manifest, places: [{ ...place, location: { lat: "35", lng: 135 } }] },
    { ...manifest, places: [{ ...place, placeId: "https://evil.test/lookup" }] },
    { ...manifest, places: [{ ...place, fetch: "https://evil.test" }] },
    { ...manifest, places: [{ ...place, sourceUrl: "javascript:alert(1)" }] },
    { ...manifest, places: [{ ...place, sourceUrl: "https://user:password@example.com" }] },
  ]) assert.equal(parse(value), null, JSON.stringify(value));
  assert.equal(parseChannelPlaces("not JSON"), null);
  assert.equal(parseChannelPlaces(" ".repeat(CHANNEL_PLACES_MAX_BYTES) + JSON.stringify(manifest)), null);
  assert.equal(parse({ ...manifest, places: Array(20).fill({ ...place, description: "茶".repeat(1000) }) }), null, "byte cap counts UTF-8, not JS characters");
});

test("external links have fixed Google destinations and encode place input", () => {
  const url = new URL(googleMapsPlaceUrl({ name: "A & B / 京都", placeId: "known_id" }));
  assert.equal(url.origin, "https://www.google.com");
  assert.equal(url.searchParams.get("query"), "A & B / 京都");
  assert.equal(url.searchParams.get("query_place_id"), "known_id");
  const coordinates = new URL(googleMapsPlaceUrl(place));
  assert.equal(coordinates.searchParams.get("query"), "35.01,135.77");
  for (const url of ["javascript:alert(1)", "data:text/html,test", "//evil.test", "http://example.com", "https://a:b@example.com"])
    assert.equal(safeHttpsUrl(url), null);
});

test("the skill's ready-to-adapt Japanese example supplies a valid map manifest", () => {
  const html = readFileSync("apps/mastra-runtime/default-skills/html-design/assets/editorial-places.html", "utf8");
  const match = html.match(/<script type="application\/vnd\.agent-os\.places\+json">([\s\S]*?)<\/script>/);
  assert.ok(match);
  const parsed = parseChannelPlaces(match[1]);
  assert.ok(parsed);
  assert.equal(parsed.language, "ja");
  assert.equal(parsed.places.length, 3);
  assert.ok(parsed.places.every(p => p.sourceUrl));
});
