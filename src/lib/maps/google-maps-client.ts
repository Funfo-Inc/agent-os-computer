import { importLibrary, setOptions } from "@googlemaps/js-api-loader";
import type { ChannelPlace, GoogleMapsConfig } from "./channel-places";

let configured = false;
export const GOOGLE_MAPS_AUTH_ERROR = "agent-os:google-maps-auth-error";

/** The SDK's network promises cannot be aborted. Bound our wait so the reader
 * gets fallback links instead of an endless spinner, and ignore late results.
 */
export async function mapRequestDeadline<T>(request: Promise<T>, milliseconds = 15_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([request, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Map request timed out")), milliseconds);
    })]);
  } finally { clearTimeout(timer); }
}

/** Google loads once per document. Place Details can request another language;
 * map-control labels follow the first map opened, until the next navigation.
 */
export async function loadGoogleMaps(config: GoogleMapsConfig, language: string) {
  if (!configured) {
    const globals = window as Window & { gm_authFailure?: () => void };
    const previous = globals.gm_authFailure;
    globals.gm_authFailure = () => {
      window.dispatchEvent(new Event(GOOGLE_MAPS_AUTH_ERROR));
      previous?.();
    };
    setOptions({ key: config.apiKey, v: "quarterly", language, authReferrerPolicy: "origin" });
    configured = true;
  }
  const [maps, markers, core] = await Promise.all([
    importLibrary("maps"), importLibrary("marker"), importLibrary("core"),
  ]);
  return { ...maps, ...markers, LatLngBounds: core.LatLngBounds, ColorScheme: core.ColorScheme };
}

/** Coordinates provided with a Google place ID are deliberately ignored: the
 * saved file keeps the stable ID, and Google's location is resolved live.
 */
export async function resolvePlaceLocation(place: ChannelPlace, language: string): Promise<google.maps.LatLngLiteral | null> {
  if (!place.placeId) return place.location ?? null;
  const { Place } = await importLibrary("places");
  const live = new Place({ id: place.placeId, requestedLanguage: language });
  await mapRequestDeadline(live.fetchFields({ fields: ["location"] }));
  return live.location?.toJSON() ?? null;
}

/** Request the more expensive business fields only when the reader asks.
 * The returned object lives in this viewer's memory, never a file or database.
 */
export async function fetchPlaceDetails(placeId: string, language: string) {
  const { Place } = await importLibrary("places");
  const place = new Place({ id: placeId, requestedLanguage: language });
  await mapRequestDeadline(place.fetchFields({ fields: [
    "displayName", "formattedAddress", "rating", "userRatingCount",
    "regularOpeningHours", "googleMapsURI", "attributions",
  ] }));
  return place;
}
