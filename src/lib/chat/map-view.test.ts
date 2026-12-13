import assert from "node:assert/strict";
import { test } from "node:test";
import { mapBounds, mapCoordinates, mapResourceRequest, mapRouteData, mapStyleUrl } from "./map-view";

test("map coordinates use longitude first and keep date-line stops together", () => {
  assert.deepEqual(mapCoordinates([{ name: "Kyoto", latitude: 35, longitude: 135 }]), [[135, 35]]);
  const coordinates = mapCoordinates([{ name: "West", latitude: -17, longitude: 179 }, { name: "East", latitude: -15, longitude: -179 }]);
  assert.deepEqual(coordinates, [[179, -17], [181, -15]]);
  assert.deepEqual(mapBounds(coordinates), [[179, -17], [181, -15]]);
});

test("tour playback never creates an invalid one-point line", () => {
  const coordinates: [number, number][] = [[135, 35], [136, 36], [137, 37]];
  assert.deepEqual(mapRouteData(coordinates, 1), { type: "FeatureCollection", features: [] });
  assert.deepEqual(mapRouteData(coordinates, 2), { type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coordinates.slice(0, 2) } }] });
});

test("both styles and their resources stay on the selected provider", () => {
  for (const dark of [false, true]) assert.equal(mapResourceRequest(mapStyleUrl(dark)).credentials, "same-origin");
  for (const url of ["https://example.com/tiles", "http://tiles.openfreemap.org/planet", "https://tiles.openfreemap.org.evil.example/style", "https://user:pass@tiles.openfreemap.org/planet", "data:application/json,{}", "/api/workspace/file"]) {
    assert.throws(() => mapResourceRequest(url));
  }
});
