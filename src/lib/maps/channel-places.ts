import { z } from "zod";

/** A data block, never executable code or a request supplied by the document. */
export const CHANNEL_PLACES_TYPE = "application/vnd.agent-os.places+json";
export const CHANNEL_PLACES_MAX_BYTES = 32 * 1024;
export const CHANNEL_HTML_MAX_BYTES = 10 * 1024 * 1024;

const text = (max: number) => z.string().trim().min(1).max(max);
const httpsUrl = text(2048).refine(value => safeHttpsUrl(value) !== null);

const placeSchema = z.object({
  name: text(120),
  description: text(1000).optional(),
  address: text(300).optional(),
  sourceUrl: httpsUrl.optional(),
  // Google IDs are opaque; don't assume they all start with "ChIJ".
  placeId: text(512).regex(/^[A-Za-z0-9_-]+$/).optional(),
  location: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }).strict().optional(),
}).strict().refine(place => Boolean(place.placeId || place.location), {
  message: "A place needs a verified Google place ID or coordinates.",
});

const manifestSchema = z.object({
  version: z.literal(1),
  title: text(160),
  language: z.enum(["en", "ja", "zh-CN"]).optional(),
  places: z.array(placeSchema).min(1).max(20),
}).strict();

export type ChannelPlaces = z.infer<typeof manifestSchema>;
export type ChannelPlace = ChannelPlaces["places"][number];
export type GoogleMapsConfig = { apiKey: string; mapId: string };

export function parseChannelPlaces(json: string): ChannelPlaces | null {
  if (new TextEncoder().encode(json).length > CHANNEL_PLACES_MAX_BYTES) return null;
  try {
    const result = manifestSchema.safeParse(JSON.parse(json));
    return result.success ? result.data : null;
  } catch { return null; }
}

/** Both agent data and external provider attribution links pass this boundary. */
export function safeHttpsUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

/** Works without a key, including downloaded documents and failed map loads. */
export function googleMapsPlaceUrl(place: ChannelPlace): string {
  const url = new URL("https://www.google.com/maps/search/");
  url.searchParams.set("api", "1");
  url.searchParams.set("query", place.address ? `${place.name} ${place.address}` : place.name);
  if (place.placeId) url.searchParams.set("query_place_id", place.placeId);
  else if (place.location) url.searchParams.set("query", `${place.location.lat},${place.location.lng}`);
  return url.href;
}

/** Only call in the trusted viewer. Template contents stay inert and detached:
 * no scripts, images, frames or styles from the document are ever attached.
 * Do not replace this with DOMParser (which can fetch images in inert HTML).
 */
export function readChannelPlaces(html: string): ChannelPlaces | null {
  if (new TextEncoder().encode(html).length > CHANNEL_HTML_MAX_BYTES) return null;
  const template = document.createElement("template");
  template.innerHTML = html;
  const blocks = template.content.querySelectorAll(`script[type="${CHANNEL_PLACES_TYPE}"]`);
  if (blocks.length !== 1) return null;
  return parseChannelPlaces(blocks[0].textContent ?? "");
}
