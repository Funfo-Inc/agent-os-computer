"use client";

import * as React from "react";
import { useLocale, useT } from "@/lib/i18n";
import { googleMapsPlaceUrl, safeHttpsUrl, type ChannelPlaces, type GoogleMapsConfig } from "@/lib/maps/channel-places";
import { fetchPlaceDetails, GOOGLE_MAPS_AUTH_ERROR, loadGoogleMaps, resolvePlaceLocation } from "@/lib/maps/google-maps-client";

type MapState = "loading" | "ready" | "error";
const actionClass = "min-h-11 rounded-md px-3 py-2 text-sm underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-ring";

export default function GooglePlacesPanel({ manifest, config, visible }: {
  manifest: ChannelPlaces; config: GoogleMapsConfig | null; visible: boolean;
}) {
  const { locale } = useLocale();
  const t = useT();
  const language = manifest.language ?? locale;
  const canvas = React.useRef<HTMLDivElement>(null);
  const map = React.useRef<google.maps.Map | null>(null);
  const markers = React.useRef<google.maps.marker.AdvancedMarkerElement[]>([]);
  const positions = React.useRef<(google.maps.LatLngLiteral | null)[]>([]);
  const fitAll = React.useRef<() => void>(() => {});
  const [state, setState] = React.useState<MapState>(config ? "loading" : "error");
  const [missing, setMissing] = React.useState(false);
  const [selected, setSelected] = React.useState<number | null>(null);
  const cards = React.useRef<(HTMLLIElement | null)[]>([]);

  React.useEffect(() => {
    if (!config || !canvas.current) return;
    setState("loading");
    setMissing(false);
    let cancelled = false;
    let failed = false;
    const listeners: (() => void)[] = [];
    const fail = () => { failed = true; if (!cancelled) setState("error"); };
    window.addEventListener(GOOGLE_MAPS_AUTH_ERROR, fail);
    const timeout = window.setTimeout(fail, 20_000);
    const host = canvas.current;
    void (async () => {
      const sdk = await loadGoogleMaps(config, language);
      if (cancelled || failed) return;
      const instance = new sdk.Map(host, {
        mapId: config.mapId, center: { lat: 0, lng: 0 }, zoom: 2,
        colorScheme: sdk.ColorScheme.FOLLOW_SYSTEM,
        mapTypeControl: false, streetViewControl: false, fullscreenControl: true,
        clickableIcons: false, gestureHandling: "cooperative",
      });
      map.current = instance;
      const points: (google.maps.LatLngLiteral | null)[] = Array(manifest.places.length).fill(null);
      // At most four lookups in flight, twenty total. Coordinates need no lookup.
      for (let offset = 0; offset < manifest.places.length; offset += 4) {
        if (cancelled || failed) return;
        const batch = await Promise.allSettled(manifest.places.slice(offset, offset + 4)
          .map(place => resolvePlaceLocation(place, language)));
        if (cancelled || failed) return;
        batch.forEach((result, index) => {
          if (result.status === "fulfilled") points[offset + index] = result.value;
        });
      }
      positions.current = points;
      const bounds = new sdk.LatLngBounds();
      const available = points.filter((point): point is google.maps.LatLngLiteral => point !== null);
      setMissing(available.length !== points.length);
      if (!available.length) { fail(); return; }
      points.forEach((position, index) => {
        if (!position) return;
        bounds.extend(position);
        const pin = new sdk.PinElement({ glyphText: String(index + 1), background: "#97543d", borderColor: "#683725", glyphColor: "#fff" });
        const marker = new sdk.AdvancedMarkerElement({
          map: instance, position, title: `${index + 1}. ${manifest.places[index].name}`, gmpClickable: true,
        });
        marker.append(pin);
        const selectMarker = () => {
          setSelected(index);
          cards.current[index]?.scrollIntoView({ behavior: "auto", block: "nearest" });
        };
        marker.addEventListener("gmp-click", selectMarker);
        listeners.push(() => marker.removeEventListener("gmp-click", selectMarker));
        markers.current.push(marker);
      });
      fitAll.current = () => {
        if (available.length === 1) { instance.setCenter(available[0]); instance.setZoom(16); }
        else instance.fitBounds(bounds, 48);
      };
      fitAll.current();
      clearTimeout(timeout);
      setState("ready");
    })().catch(fail);
    return () => {
      cancelled = true;
      clearTimeout(timeout);
      window.removeEventListener(GOOGLE_MAPS_AUTH_ERROR, fail);
      listeners.forEach(remove => remove());
      markers.current.forEach(marker => { marker.map = null; });
      markers.current = [];
      map.current = null;
      fitAll.current = () => {};
      host.replaceChildren();
    };
  }, [config, language, manifest]);

  React.useEffect(() => { if (visible && state === "ready") fitAll.current(); }, [visible, state]);
  function select(index: number) {
    setSelected(index);
    const position = positions.current[index];
    if (position && state === "ready") { map.current?.panTo(position); map.current?.setZoom(16); }
    markers.current.forEach(marker => { marker.zIndex = marker.title?.startsWith(`${index + 1}.`) ? 100 : 0; });
  }

  return <div>
    <div className="relative h-[320px] min-w-0 border-b sm:h-[360px]">
      <div ref={canvas} className="h-full w-full" aria-label={t("Interactive map: {title}", { title: manifest.title })} />
      {state !== "ready" ? <div role="status" className="absolute inset-0 flex items-center justify-center bg-muted p-6 text-center text-sm">
        {state === "loading" ? t("Loading map…") : t("The map is unavailable. You can still open each place in Google Maps.")}
      </div> : null}
    </div>
    <div className="flex items-center justify-between gap-2 border-b px-4 py-2">
      <span className="text-sm">{t("{count} places", { count: manifest.places.length })}</span>
      <button className={actionClass} type="button" disabled={state !== "ready"}
        onClick={() => { setSelected(null); fitAll.current(); }}>{t("Show all places")}</button>
    </div>
    {missing ? <p role="status" className="px-4 pt-3 text-sm text-muted-foreground">{t("Some places could not be located. Their links are still available.")}</p> : null}
    <ol className="divide-y px-4">
      {manifest.places.map((place, index) => <li key={index} ref={element => { cards.current[index] = element; }} className="py-4">
        <button type="button" aria-pressed={selected === index} onClick={() => select(index)}
          className={`flex min-h-11 w-full items-center gap-3 rounded-lg p-2 text-left focus-visible:outline-2 focus-visible:outline-ring ${selected === index ? "bg-muted" : "hover:bg-muted/50"}`}>
          <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-full bg-[#97543d] text-sm text-white">{index + 1}</span>
          <span className="min-w-0 break-words font-medium">{place.name}</span>
        </button>
        {place.description ? <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed">{place.description}</p> : null}
        {place.address ? <p className="mt-2 break-words text-sm text-muted-foreground">{place.address}</p> : null}
        <div className="mt-2 flex flex-wrap gap-1">
          <a className={actionClass} href={googleMapsPlaceUrl(place)} target="_blank" rel="noopener noreferrer">{t("Open in Google Maps")}</a>
          {place.sourceUrl ? <a className={actionClass} href={place.sourceUrl} target="_blank" rel="noopener noreferrer">{t("View source")}</a> : null}
        </div>
        {place.placeId && state === "ready" ? <PlaceDetails key={`${place.placeId}:${language}`} placeId={place.placeId} language={language} /> : null}
      </li>)}
    </ol>
  </div>;
}

function PlaceDetails({ placeId, language }: { placeId: string; language: string }) {
  const t = useT();
  const [state, setState] = React.useState<"idle" | "loading" | "ready" | "error">("idle");
  const [details, setDetails] = React.useState<google.maps.places.Place | null>(null);
  const started = React.useRef(false);
  const mounted = React.useRef(true);
  React.useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function load() {
    if (started.current) return;
    started.current = true;
    setState("loading");
    try {
      const result = await fetchPlaceDetails(placeId, language);
      if (mounted.current) { setDetails(result); setState("ready"); }
    } catch { if (mounted.current) setState("error"); }
  }
  if (state === "idle") return <button type="button" className={actionClass} onClick={() => void load()}>{t("Load current place details")}</button>;
  if (state === "loading") return <p role="status" className="py-3 text-sm">{t("Loading place details…")}</p>;
  if (state === "error" || !details) return <p role="status" className="py-3 text-sm">{t("Place details are unavailable. Open Google Maps to check.")}</p>;
  return <section className="mt-3 rounded-lg border p-3 text-sm" aria-label={t("Current information from Google Maps")}>
    <a className="font-medium" href={safeHttpsUrl(details.googleMapsURI) ?? "https://maps.google.com"} target="_blank" rel="noopener noreferrer">Google Maps</a>
    {details.displayName ? <p className="mt-2 font-medium">{details.displayName}</p> : null}
    {details.formattedAddress ? <p className="mt-1">{details.formattedAddress}</p> : null}
    {details.rating != null ? <p className="mt-2">{t("Rating: {rating} / 5", { rating: details.rating })}{details.userRatingCount != null ? ` · ${t("{count} reviews", { count: details.userRatingCount })}` : ""}</p> : null}
    {details.regularOpeningHours?.weekdayDescriptions?.length ? <div className="mt-3">
      <p className="font-medium">{t("Regular opening hours")}</p>
      <ul className="mt-1 space-y-1">{details.regularOpeningHours.weekdayDescriptions.map((line, index) => <li key={index}>{line}</li>)}</ul>
    </div> : null}
    <p className="mt-3 text-xs text-muted-foreground">{t("Hours may change. Check before visiting.")}</p>
    {details.attributions?.map((attribution, index) => <p key={index} className="mt-2 text-xs">
      {safeHttpsUrl(attribution.providerURI) ? <a href={safeHttpsUrl(attribution.providerURI)!} target="_blank" rel="noopener noreferrer">{attribution.provider}</a> : attribution.provider}
    </p>)}
  </section>;
}
