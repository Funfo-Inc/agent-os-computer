import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchPlaceDetails, loadGoogleMaps, mapRequestDeadline, resolvePlaceLocation } from "./google-maps-client";

test("a stalled provider request has a bounded wait and late results cannot replace the fallback", async () => {
  let finish: (value: number) => void = () => {};
  const never = new Promise<number>(resolve => { finish = resolve; });
  await assert.rejects(mapRequestDeadline(never, 5), /timed out/);
  finish(123);
  assert.equal(await mapRequestDeadline(Promise.resolve(456)), 456);
});

test("coordinates cost no Places calls; IDs resolve live and business fields are opt-in", async () => {
  const calls: { id: string; language: string; fields: string[] }[] = [];
  class Place {
    location = { toJSON: () => ({ lat: 35, lng: 135 }) };
    constructor(private options: { id: string; requestedLanguage: string }) {}
    async fetchFields({ fields }: { fields: string[] }) {
      calls.push({ id: this.options.id, language: this.options.requestedLanguage, fields });
      if (this.options.id === "unavailable") throw new Error("unavailable");
    }
  }
  const fakeGoogle = { maps: { importLibrary: async (name: string) => name === "places" ? { Place } : {} } };
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const originalGoogle = Object.getOwnPropertyDescriptor(globalThis, "google");
  Object.defineProperty(globalThis, "window", { configurable: true, value: { google: fakeGoogle } });
  Object.defineProperty(globalThis, "google", { configurable: true, value: fakeGoogle });
  try {
    await loadGoogleMaps({ apiKey: "test-key", mapId: "test-map" }, "ja");
    assert.deepEqual(await resolvePlaceLocation({ name: "Own data", location: { lat: 1, lng: 2 } }, "ja"), { lat: 1, lng: 2 });
    assert.equal(calls.length, 0);
    assert.deepEqual(await resolvePlaceLocation({ name: "Live", placeId: "known", location: { lat: 0, lng: 0 } }, "ja"), { lat: 35, lng: 135 });
    assert.deepEqual(calls, [{ id: "known", language: "ja", fields: ["location"] }]);
    await fetchPlaceDetails("known", "ja");
    assert.ok(calls[1].fields.includes("regularOpeningHours"));
    assert.ok(calls[1].fields.includes("attributions"));
    assert.ok(!calls[1].fields.includes("*"));
    await assert.rejects(resolvePlaceLocation({ name: "Missing", placeId: "unavailable" }, "ja"));
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow); else Reflect.deleteProperty(globalThis, "window");
    if (originalGoogle) Object.defineProperty(globalThis, "google", originalGoogle); else Reflect.deleteProperty(globalThis, "google");
  }
});
