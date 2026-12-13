"use client";

import * as React from "react";
import type * as MapLibre from "maplibre-gl";
import { ExternalLink, LocateFixed, MapPin, Minus, Pause, Play, Plus, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useIsDarkTheme } from "@/hooks/use-dark-theme";
import { useInView } from "@/hooks/use-in-view";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { parseMapVisual, type MapVisual } from "@/lib/chat/visual-artifact";
import { MAP_ROUTE_ID, mapBounds, mapCoordinates, mapResourceRequest, mapRouteData, mapStyleUrl } from "@/lib/chat/map-view";
import "maplibre-gl/dist/maplibre-gl.css";
import "./visual-map.css";

export function VisualMap({ visual }: { visual: MapVisual }) {
  const t = useT();
  const dark = useIsDarkTheme();
  const appearance = React.useRef(dark);
  const container = React.useRef<HTMLDivElement>(null);
  const placeStrip = React.useRef<HTMLDivElement>(null);
  const mapRef = React.useRef<MapLibre.Map | null>(null);
  const markers = React.useRef<MapLibre.Marker[]>([]);
  const camera = React.useRef<MapLibre.CameraOptions | null>(null);
  const inView = useInView(container, { margin: "200px" });
  const [selected, setSelected] = React.useState(0);
  const [playing, setPlaying] = React.useState(false);
  const [revealed, setRevealed] = React.useState(visual.places.length);
  const revealedRef = React.useRef(revealed);
  const [ready, setReady] = React.useState(false);
  const [mapError, setMapError] = React.useState(false);
  const [tilesMissing, setTilesMissing] = React.useState(false);
  const coordinates = React.useMemo(() => mapCoordinates(visual.places), [visual.places]);
  const fit = React.useCallback(() => {
    if (coordinates.length === 1) mapRef.current?.jumpTo({ center: coordinates[0], zoom: 13 });
    else mapRef.current?.fitBounds(mapBounds(coordinates), { padding: 54, maxZoom: 14, duration: 0 });
  }, [coordinates]);
  const selectPlace = React.useCallback((index: number) => {
    setPlaying(false);
    setRevealed(visual.places.length);
    setSelected(index);
    // Selection is explicit; playback never moves the camera or scrolls chat.
    mapRef.current?.jumpTo({ center: coordinates[index] });
  }, [coordinates, visual.places.length]);

  React.useEffect(() => {
    appearance.current = dark;
    setTilesMissing(false);
    // A style swap preserves the camera, markers, selection and tour position.
    mapRef.current?.setStyle(mapStyleUrl(dark), { diff: false });
  }, [dark]);

  React.useEffect(() => {
    camera.current = null;
    setSelected(0);
    setPlaying(false);
    setRevealed(visual.places.length);
  }, [visual]);

  React.useEffect(() => {
    setReady(false);
    if (!inView) { setPlaying(false); return; }
    let disposed = false;
    let map: MapLibre.Map | undefined;
    let resize: ResizeObserver | undefined;
    setMapError(false);
    setTilesMissing(false);
    void import("maplibre-gl").then((M) => {
      if (disposed || !container.current) return;
      M.setWorkerUrl(new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).toString());
      map = new M.Map({
        container: container.current,
        style: mapStyleUrl(appearance.current),
        center: coordinates[0], zoom: 13,
        attributionControl: false, scrollZoom: false, dragRotate: false, touchPitch: false,
        transformRequest: mapResourceRequest,
      });
      map.touchZoomRotate.disableRotation();
      map.getCanvas().setAttribute("aria-label", visual.title);
      mapRef.current = map;
      map.on("error", () => { if (!disposed) setTilesMissing(true); });
      map.on("webglcontextlost", () => { if (!disposed) { setMapError(true); setReady(false); } });
      map.on("webglcontextrestored", () => { if (!disposed) { setMapError(false); setReady(true); } });
      map.on("style.load", () => {
        if (disposed || !map) return;
        // Road-number shields compete with the numbered places in a small
        // answer card. Keep street/place labels and the rest of the basemap.
        for (const layer of map.getStyle().layers) {
          if (layer.id.includes("shield")) map.setLayoutProperty(layer.id, "visibility", "none");
        }
        if (!visual.connectPlaces || coordinates.length < 2) return;
        map.addSource(MAP_ROUTE_ID, { type: "geojson", data: mapRouteData(coordinates, revealedRef.current) });
        map.addLayer({
          id: MAP_ROUTE_ID, type: "line", source: MAP_ROUTE_ID,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": getComputedStyle(container.current!).getPropertyValue("--button-primary-end").trim(), "line-width": 2.5, "line-opacity": 0.8, "line-dasharray": [2, 3] },
        });
      });
      markers.current = visual.places.map((place, index) => {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "agent-os-map-marker";
        button.title = `${index + 1}. ${place.name}`;
        button.setAttribute("aria-label", button.title);
        const pin = document.createElement("span");
        pin.className = "agent-os-map-pin";
        pin.textContent = String(index + 1);
        button.appendChild(pin);
        button.addEventListener("click", (event) => { event.stopPropagation(); selectPlace(index); });
        return new M.Marker({ element: button, anchor: "bottom" }).setLngLat(coordinates[index]).addTo(map!);
      });
      if (camera.current) map.jumpTo(camera.current);
      else fit();
      resize = new ResizeObserver(() => map?.resize());
      resize.observe(container.current);
      setReady(true);
    }).catch(() => { if (!disposed) setMapError(true); });
    return () => {
      disposed = true;
      resize?.disconnect();
      if (map) camera.current = { center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing(), pitch: map.getPitch() };
      markers.current.forEach((marker) => marker.remove());
      map?.remove();
      mapRef.current = null;
      markers.current = [];
    };
  }, [coordinates, fit, inView, selectPlace, visual]);

  React.useEffect(() => {
    revealedRef.current = revealed;
    markers.current.forEach((marker, index) => {
      const element = marker.getElement();
      element.style.setProperty("--marker-opacity", index < revealed ? "1" : "0.25");
      element.style.zIndex = index === selected ? "2" : "1";
      element.classList.toggle("is-selected", index === selected);
      element.setAttribute("aria-pressed", String(index === selected));
    });
    const source = mapRef.current?.getSource<MapLibre.GeoJSONSource>(MAP_ROUTE_ID);
    // Style changes/unmounts may cancel an in-flight worker update.
    if (source) void source.setData(mapRouteData(coordinates, revealed)).catch(() => {});
  }, [selected, revealed, coordinates, ready]);

  React.useEffect(() => {
    const strip = placeStrip.current;
    const button = strip?.children[selected] as HTMLElement | undefined;
    if (!strip || !button) return;
    // Keep the current stop visible without scrollIntoView moving the chat.
    const bounds = strip.getBoundingClientRect();
    const target = button.getBoundingClientRect();
    if (target.left < bounds.left) strip.scrollLeft -= bounds.left - target.left + 12;
    else if (target.right > bounds.right) strip.scrollLeft += target.right - bounds.right + 12;
  }, [selected]);

  React.useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => {
      if (revealed >= visual.places.length) { setPlaying(false); return; }
      setSelected(revealed);
      setRevealed(revealed + 1);
    }, 1700);
    return () => clearTimeout(timer);
  }, [playing, revealed, visual.places.length]);

  const active = visual.places[selected] ?? visual.places[0];
  const playback = () => {
    if (playing) { setPlaying(false); return; }
    if (revealed >= visual.places.length) { setSelected(0); setRevealed(1); }
    setPlaying(true);
  };
  return (
    <div className="agent-os-visual-map @container/map overflow-hidden bg-card text-card-foreground">
      <div className="relative isolate">
        <div ref={container} role="region" aria-label={t("Interactive map: {title}", { title: visual.title })} className="h-[300px] w-full bg-muted @md/map:h-[360px]" />
        {(!ready || mapError) && <div className="pointer-events-none absolute inset-0 z-[1000] flex items-center justify-center bg-muted/85 p-6 text-center text-xs text-muted-foreground">{t(mapError ? "The map could not load. Place details are still available below." : "Loading map…")}</div>}
        <div className="absolute right-3 top-3 z-[1000] flex flex-col gap-1 rounded-lg border bg-card p-1 shadow-sm">
          <MapControl title={t("Zoom in")} disabled={!ready} onClick={() => mapRef.current?.zoomIn({ duration: 0 })}><Plus /></MapControl>
          <MapControl title={t("Zoom out")} disabled={!ready} onClick={() => mapRef.current?.zoomOut({ duration: 0 })}><Minus /></MapControl>
          <div className="mx-1 h-px bg-border" />
          <MapControl title={t("Show all places")} disabled={!ready} onClick={fit}><LocateFixed /></MapControl>
        </div>
        <div className="pointer-events-none absolute left-3 top-3 z-[1000] flex items-center gap-1.5 rounded-md border bg-card/95 px-2 py-1.5 text-[11px] font-medium shadow-sm"><MapPin className="size-3" />{t("{count} places", { count: visual.places.length })}</div>
        <div className="absolute bottom-0 right-0 z-10 bg-card/95 px-1.5 py-0.5 text-[10px] leading-relaxed text-muted-foreground">
          <a href="https://openfreemap.org/" target="_blank" rel="noopener noreferrer">OpenFreeMap</a>{" · "}
          <a href="https://openmaptiles.org/" target="_blank" rel="noopener noreferrer">© OpenMapTiles</a>{" · "}
          <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap</a>
        </div>
      </div>
      {tilesMissing && <p role="status" className="border-t px-3 py-2 text-xs text-muted-foreground">{t("Some map tiles are unavailable. Pins and place details are still available.")}</p>}
      <div className="flex items-center justify-between gap-2 border-t px-3 py-2">
        <span className="text-[11px] text-muted-foreground">{t(visual.connectPlaces ? "Lines show stop order, not travel directions." : "Select a pin to explore a place.")}</span>
        {visual.connectPlaces && visual.places.length > 1 && <div className="flex shrink-0 items-center gap-1">
          <Button size="sm" className="max-md:h-10" onClick={playback} aria-pressed={playing}>{playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}{t(playing ? "Pause" : revealed < visual.places.length ? "Continue tour" : "Play tour")}</Button>
          <MapControl title={t("Reset tour")} onClick={() => { setPlaying(false); setSelected(0); setRevealed(visual.places.length); fit(); }}><RotateCcw /></MapControl>
        </div>}
      </div>
      <div ref={placeStrip} className="flex gap-1.5 overflow-x-auto border-t bg-muted/25 px-3 py-2" role="group" aria-label={t("Places")}>
        {visual.places.map((place, index) => <button key={index} type="button" aria-pressed={selected === index} onClick={() => selectPlace(index)} className={cn("agent-os-map-stop flex min-h-9 shrink-0 items-center gap-2 rounded-md border px-2.5 py-1.5 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-10", selected === index ? "font-medium text-foreground shadow-sm" : "border-transparent text-muted-foreground hover:bg-muted hover:text-foreground")}><span className={cn("flex size-5 items-center justify-center rounded-full text-[10px] tabular-nums", selected === index ? "" : "bg-muted text-muted-foreground")}>{index + 1}</span>{place.name}</button>)}
      </div>
      <div className="min-h-24 border-t px-4 py-3" aria-live={playing ? "off" : "polite"}>
        <div className="flex items-start justify-between gap-3"><h4 className="min-w-0 break-words text-sm font-medium tracking-tight">{active.name}</h4><span className="shrink-0 pt-0.5 text-[10px] tabular-nums text-muted-foreground">{selected + 1} / {visual.places.length}</span></div>
        {active.description && <p className="mt-1 break-words text-xs leading-relaxed text-muted-foreground">{active.description}</p>}
        {active.sourceUrl && <a href={active.sourceUrl} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex min-h-6 items-center gap-1 text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline max-md:min-h-10">{t("View source")}<ExternalLink className="size-3" /></a>}
      </div>
    </div>
  );
}

function MapControl({ title, children, ...props }: React.ComponentProps<typeof Button>) {
  return <Button variant="ghost" size="icon-sm" className="max-md:size-10" title={title} aria-label={title} {...props}>{children}</Button>;
}

export function VisualMapFile({ content }: { content: string }) {
  const t = useT();
  const visual = React.useMemo(() => {
    try { return parseMapVisual(JSON.parse(content)); } catch { return null; }
  }, [content]);
  return visual ? <div><div className="border-b px-4 py-3"><h3 className="text-sm font-medium">{visual.title}</h3>{visual.description && <p className="mt-1 text-xs text-muted-foreground">{visual.description}</p>}</div><VisualMap key={content} visual={visual} /></div> : <p className="p-4 text-xs text-muted-foreground">{t("This map file is invalid.")}</p>;
}
