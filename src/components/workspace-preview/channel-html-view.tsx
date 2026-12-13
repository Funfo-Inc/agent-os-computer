"use client";

import * as React from "react";
import { MapPin, X } from "lucide-react";
import { useT } from "@/lib/i18n";
import { CHANNEL_HTML_MAX_BYTES, readChannelPlaces, type ChannelPlaces, type GoogleMapsConfig } from "@/lib/maps/channel-places";

const GooglePlacesPanel = React.lazy(() => import("./google-places-panel"));

/** The article stays in the existing opaque-origin frame. Only its bounded
 * data block crosses into the trusted host; we never run its JS here, give it
 * the Maps key, or accept postMessages/API requests from it.
 */
export function ChannelHtmlView({ url, size, config, children }: {
  url: string; size: number; config: GoogleMapsConfig | null; children: React.ReactNode;
}) {
  const t = useT();
  const [manifest, setManifest] = React.useState<{ url: string; data: ChannelPlaces } | null>(null);
  const [opened, setOpened] = React.useState(false);
  const [visible, setVisible] = React.useState(false);
  const panelId = React.useId();
  React.useEffect(() => {
    if (size > CHANNEL_HTML_MAX_BYTES) return;
    const controller = new AbortController();
    void fetch(url, { cache: "no-store", signal: controller.signal }).then(async response => {
      if (!response.ok) return;
      const data = readChannelPlaces(await response.text());
      if (data && !controller.signal.aborted) setManifest({ url, data });
    }).catch(() => { /* The original viewer still handles unavailable files. */ });
    return () => controller.abort();
  }, [url, size]);
  const places = manifest?.url === url ? manifest.data : null;
  return (
    <div className="flex h-full min-h-0 flex-col">
      {places ? <div className="flex shrink-0 items-center justify-between gap-3 border-b px-4 py-2">
        <span className="truncate text-sm">{places.title}</span>
        <button type="button" aria-expanded={visible} aria-controls={panelId}
          className="flex min-h-11 shrink-0 items-center gap-2 rounded-lg border px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring"
          onClick={() => { setOpened(true); setVisible(value => !value); }}>
          {visible ? <X className="size-4" aria-hidden /> : <MapPin className="size-4" aria-hidden />}
          {visible ? t("Back to page") : t("Explore places")}
        </button>
      </div> : null}
      <div className="flex min-h-0 flex-1">
        <div className={`min-w-0 flex-1 ${visible && places ? "hidden lg:block" : ""}`}>{children}</div>
        {places && opened ? <aside id={panelId} aria-label={places.title}
          className={`${visible ? "block" : "hidden"} h-full w-full shrink-0 overflow-auto border-l bg-background lg:w-[420px] xl:w-[460px]`}>
          <React.Suspense fallback={<p role="status" className="p-6 text-sm">{t("Loading map…")}</p>}>
            <GooglePlacesPanel manifest={places} config={config} visible={visible} />
          </React.Suspense>
        </aside> : null}
      </div>
    </div>
  );
}
