import "server-only";
import type { GoogleMapsConfig } from "./channel-places";

/** A browser key, intentionally visible to the reader; never a server key.
 * Restrict it to our website origins and Maps JavaScript + Places API (New).
 * Read at request time so deployments need no NEXT_PUBLIC build-time secret.
 */
export function googleMapsConfig(): GoogleMapsConfig | null {
  const apiKey = process.env.GOOGLE_MAPS_BROWSER_API_KEY?.trim();
  const mapId = process.env.GOOGLE_MAPS_MAP_ID?.trim()
    || (process.env.NODE_ENV === "development" ? "DEMO_MAP_ID" : "");
  return apiKey && mapId ? { apiKey, mapId } : null;
}
