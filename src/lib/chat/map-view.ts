import type { GeoJSONSourceSpecification, RequestParameters } from "maplibre-gl";
import type { MapVisual } from "./visual-artifact";

export const MAP_ROUTE_ID = "agent-os-itinerary";

export function mapStyleUrl(dark: boolean): string {
  return `https://tiles.openfreemap.org/styles/${dark ? "dark" : "positron"}`;
}

/** Only the app-selected provider can supply basemap resources. */
export function mapResourceRequest(url: string): RequestParameters {
  const parsed = new URL(url);
  if (parsed.origin !== "https://tiles.openfreemap.org" || parsed.username || parsed.password) {
    throw new Error("Unsupported map resource.");
  }
  return { url, credentials: "same-origin", referrerPolicy: "strict-origin-when-cross-origin" };
}

/** MapLibre uses longitude first; unwrap itineraries crossing the date line. */
export function mapCoordinates(places: MapVisual["places"]): [number, number][] {
  let previous = places[0]?.longitude ?? 0;
  return places.map((place) => {
    let longitude = place.longitude;
    while (longitude - previous > 180) longitude -= 360;
    while (longitude - previous < -180) longitude += 360;
    previous = longitude;
    return [longitude, place.latitude];
  });
}

export function mapBounds(coordinates: [number, number][]): [[number, number], [number, number]] {
  return [
    [Math.min(...coordinates.map(([lng]) => lng)), Math.min(...coordinates.map(([, lat]) => lat))],
    [Math.max(...coordinates.map(([lng]) => lng)), Math.max(...coordinates.map(([, lat]) => lat))],
  ];
}

export function mapRouteData(coordinates: [number, number][], revealed: number): Exclude<GeoJSONSourceSpecification["data"], string> {
  const stops = coordinates.slice(0, revealed);
  return {
    type: "FeatureCollection",
    features: stops.length < 2 ? [] : [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: stops } }],
  };
}
