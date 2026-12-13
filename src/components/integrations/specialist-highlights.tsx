import { useEffect, useEffectEvent, useRef, useState, type CSSProperties } from "react";
import { ArrowRight, ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";

import { SpecialistAvatar } from "@/components/agent-art/agent-avatar";
import { SPECIALIST_HUE } from "@/components/agent-art/blob";
import { ServiceLogoBadge } from "@/components/integrations/specialist-updates-list";
import { Button } from "@/components/ui/button";
import { useT, type Locale } from "@/lib/i18n";
import type { SpecialistTemplate } from "@/lib/specialists/types";

const FEATURED_AGENT_SLUGS = ["meeting-minutes", "freee", "browser"];
const FEATURED_INTERVAL_MS = 6_000;

type HighlightsProps = {
  templates: readonly SpecialistTemplate[];
  locale: Locale;
  onOpen: (slug: string) => void;
  profileOpen: boolean;
};

function FeaturedAgents({ templates, locale, onOpen, profileOpen }: HighlightsProps) {
  const t = useT();
  const viewport = useRef<HTMLDivElement>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [pointerInside, setPointerInside] = useState(false);
  const [keyboardFocus, setKeyboardFocus] = useState(false);
  const count = templates.length;
  const current = Math.min(activeIndex, count - 1);
  const autoAdvance = count > 1 && !paused && !pointerInside && !keyboardFocus && !profileOpen;

  function showSlide(index: number, focus = false) {
    const next = (index + count) % count;
    const card = viewport.current?.children[next] as HTMLButtonElement | undefined;
    if (!card) return;
    if (focus) card.focus({ preventScroll: true });
    viewport.current?.scrollTo({ left: card.offsetLeft });
  }

  const advance = useEffectEvent(() => {
    if (!document.hidden && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      showSlide(current + 1);
    }
  });

  useEffect(() => {
    if (!autoAdvance) return;
    const timer = window.setInterval(advance, FEATURED_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [autoAdvance]);

  return (
    <section
      aria-labelledby="talent-featured-agent"
      className="flex min-w-0 flex-col gap-3"
      onPointerEnter={() => setPointerInside(true)}
      onPointerLeave={() => setPointerInside(false)}
      onPointerDownCapture={() => setKeyboardFocus(false)}
      onKeyDownCapture={() => setKeyboardFocus(true)}
      onFocusCapture={(event) => setKeyboardFocus(event.target.matches(":focus-visible"))}
      onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setKeyboardFocus(false);
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <h2 id="talent-featured-agent" className="text-base font-semibold tracking-tight">{t("Featured agents")}</h2>
        {count > 1 && (
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon-xs"
              className="motion-reduce:hidden"
              aria-label={t(paused ? "Resume slideshow" : "Pause slideshow")}
              onClick={() => setPaused(!paused)}
            >
              {paused ? <Play /> : <Pause />}
            </Button>
            <Button variant="ghost" size="icon-xs" aria-label={t("Previous featured agent")} onClick={() => showSlide(current - 1)}>
              <ChevronLeft />
            </Button>
            <span role="status" aria-live={autoAdvance ? "off" : "polite"} aria-atomic="true" className="text-xs tabular-nums text-muted-foreground">
              <span className="sr-only">{templates[current].copy[locale].name} </span>
              {current + 1} / {count}
            </span>
            <Button variant="ghost" size="icon-xs" aria-label={t("Next featured agent")} onClick={() => showSlide(current + 1)}>
              <ChevronRight />
            </Button>
          </div>
        )}
      </div>
      <div
        ref={viewport}
        className="relative flex flex-1 snap-x snap-mandatory overflow-x-auto overscroll-x-contain rounded-2xl motion-safe:scroll-smooth [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        onScroll={(event) => {
          const { scrollLeft, clientWidth } = event.currentTarget;
          if (clientWidth) setActiveIndex(Math.max(0, Math.min(count - 1, Math.round(scrollLeft / clientWidth))));
        }}
      >
        {templates.map((featured, index) => (
          <button
            key={featured.slug}
            type="button"
            tabIndex={index === current ? 0 : -1}
            onClick={() => onOpen(featured.slug)}
            onKeyDown={(event) => {
              if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
              event.preventDefault();
              showSlide(index + (event.key === "ArrowLeft" ? -1 : 1), true);
            }}
            style={{ "--talent-accent": `hsl(${SPECIALIST_HUE[featured.slug]} 75% 58%)` } as CSSProperties}
            className="relative isolate flex w-full flex-none snap-start items-center gap-4 overflow-hidden rounded-2xl border bg-card bg-[radial-gradient(ellipse_at_right,color-mix(in_srgb,var(--talent-accent)_18%,transparent),transparent_75%)] p-5 text-left transition-colors hover:border-foreground/25 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring @lg/agent:p-6"
          >
            <span className="flex min-w-0 flex-1 flex-col items-start">
              <span className="text-xl leading-tight font-semibold tracking-tight @lg/agent:text-2xl">{featured.copy[locale].name}</span>
              <span className="mt-2 text-[13px] leading-relaxed text-foreground/75">{featured.copy[locale].description}</span>
              <span className="mt-4 inline-flex items-center gap-2 text-xs font-semibold">
                {t("View profile")} <ArrowRight aria-hidden="true" className="size-3.5" />
              </span>
            </span>
            <span aria-hidden="true" className="relative grid size-16 shrink-0 place-items-center @md/agent:size-24">
              <span className="absolute -z-10 size-[145%] rounded-full border border-[color-mix(in_srgb,var(--talent-accent)_18%,transparent)]" />
              <span className="absolute -z-10 size-[205%] rounded-full border border-[color-mix(in_srgb,var(--talent-accent)_10%,transparent)]" />
              <SpecialistAvatar slug={featured.slug} px={96} tight />
              {featured.logo && <ServiceLogoBadge src={featured.logo} className="size-6" />}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

export function SpecialistHighlights({ templates, locale, onOpen, profileOpen }: HighlightsProps) {
  const t = useT();
  const available = templates.filter((template) => !template.comingSoon);
  if (available.length === 0) return null;

  const featured = FEATURED_AGENT_SLUGS.map((slug) => available.find((template) => template.slug === slug))
    .filter((template) => template !== undefined);
  const newest = available.sort((a, b) => b.introducedOn.localeCompare(a.introducedOn)).slice(0, 3);
  const dateFormat = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", timeZone: "UTC" });

  return (
    <div className={featured.length ? "grid gap-5 @3xl/agent:grid-cols-[1.15fr_1fr]" : "grid"}>
      {featured.length > 0 && (
        <FeaturedAgents templates={featured} locale={locale} onOpen={onOpen} profileOpen={profileOpen} />
      )}
      <section aria-labelledby="talent-new-agents" className="flex min-w-0 flex-col gap-3">
        <h2 id="talent-new-agents" className="text-base font-semibold tracking-tight">{t("New agents")}</h2>
        <ul className="flex flex-1 flex-col divide-y overflow-hidden rounded-2xl border bg-card">
          {newest.map((template) => {
            const copy = template.copy[locale];
            return (
              <li key={template.slug} className="flex flex-1">
                <button
                  type="button"
                  onClick={() => onOpen(template.slug)}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                >
                  <span aria-hidden="true" className="relative size-9 shrink-0">
                    <SpecialistAvatar slug={template.slug} px={36} tight />
                    {template.logo && <ServiceLogoBadge src={template.logo} className="size-4" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm leading-snug font-semibold">{copy.name}</span>
                    <span className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                      {template.catalogIntro?.[locale] ?? copy.description}
                    </span>
                  </span>
                  <time dateTime={template.introducedOn} className="shrink-0 text-xs text-muted-foreground">
                    {dateFormat.format(new Date(template.introducedOn))}
                  </time>
                  <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
