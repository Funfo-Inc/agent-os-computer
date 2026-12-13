"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight, FolderKanban, MessagesSquare, Share2, Users } from "lucide-react";

import { AgentComputerIcon } from "@/components/icons/agent-computer";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

import { ChannelsAsset } from "./assets/channels";
import { ComputerAsset } from "./assets/computer";
import { ProjectAsset } from "./assets/project";
import { TeamAsset } from "./assets/team";
import { SharingAsset } from "./assets/sharing";
import { TalentAsset, TalentAvatarStack } from "./talent";
import { Eyebrow, Wrap, toneStyle, type Tone } from "./bits";
import type { LandingSpecialist } from "./talent-catalog";
import { useLandingLocale } from "./locale";

export type FeatureId = "computer" | "channels" | "talent" | "access" | "thread" | "project";

const FEATURE_IDS: FeatureId[] = ["computer", "talent", "channels", "project", "access", "thread"];

/** `#feature-<id>` selects a tab from anywhere on the page (the footer links use it). */
const HASH = /^#feature-(computer|channels|talent|access|thread|project)$/;
// Keep links to the replaced sections useful.
const HASH_ALIASES: Record<string, FeatureId> = { "#feature-brain": "project", "#talent": "talent" };

/**
 * How long a tab holds before the rail advances on its own: one full run of
 * its loop plus a beat, so the story on screen finishes before it changes.
 */
const DWELL_MS: Record<FeatureId, number> = {
  computer: 13500,
  channels: 13500,
  talent: 16500,
  access: 11500,
  thread: 13500,
  project: 11500,
};

type Tab = { id: FeatureId; tone: Tone; icon?: React.ComponentType<React.SVGProps<SVGSVGElement>>; title: string; blurb: string };

/** Six feature tabs. Interaction, deep links and reduced motion stop autoplay. */
export function LandingFeatures({ specialists }: { specialists: LandingSpecialist[] }) {
  const { t, locale } = useLandingLocale();
  const [value, setValue] = React.useState<FeatureId>("computer");
  const [auto, setAuto] = React.useState(true);
  const [paused, setPaused] = React.useState(false);
  const [inView, setInView] = React.useState(false);
  const panelRef = React.useRef<HTMLDivElement>(null);
  const tabListRef = React.useRef<HTMLDivElement>(null);
  const tabs: Tab[] = [
    {
      id: "computer",
      tone: "orange",
      icon: AgentComputerIcon,
      title: t("The agent computer"),
      blurb: t("A browser, terminal and files that stay"),
    },
    {
      id: "talent",
      tone: "violet",
      title: t("Talent pool"),
      blurb: t("Add a specialist to your team"),
    },
    {
      id: "channels",
      tone: "azure",
      icon: MessagesSquare,
      title: t("Everywhere your team works"),
      blurb: t("Chat, Lark, LINE, Slack, Teams, phone"),
    },
    {
      id: "project",
      tone: "rose",
      icon: FolderKanban,
      title: t("Shared projects"),
      blurb: t("People and agents in one member list"),
    },
    {
      id: "access",
      tone: "yellow",
      icon: Users,
      title: t("Shared agents & skills"),
      blurb: t("Share people’s access and agents’ know-how"),
    },
    {
      id: "thread",
      tone: "violet",
      icon: Share2,
      title: t("Shared threads"),
      blurb: t("Add a teammate; they get the same agent"),
    },
  ];

  const activeIndex = FEATURE_IDS.indexOf(value);
  const selectFeature = (next: FeatureId) => {
    setAuto(false);
    setValue(next);
  };

  // Keep the selected tab visible in the phone's scrolling rail, including
  // automatic advances, deep links, locale changes and viewport resizes.
  React.useEffect(() => {
    const list = tabListRef.current;
    if (!list) return;
    const reveal = () => {
      if (list.scrollWidth <= list.clientWidth) return;
      const active = list.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!active) return;
      const left = active.getBoundingClientRect().left - list.getBoundingClientRect().left + list.scrollLeft;
      list.scrollTo({ left: left - (list.clientWidth - active.offsetWidth) / 2, behavior: "instant" });
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    return () => observer.disconnect();
  }, [value, locale]);

  React.useEffect(() => {
    const fromHash = () => {
      const match = HASH.exec(window.location.hash);
      const next = match ? match[1] as FeatureId : HASH_ALIASES[window.location.hash];
      if (!next) return;
      setAuto(false);
      setValue(next);
      document.getElementById("features")?.scrollIntoView({ block: "start" });
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, []);

  React.useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    const observer = new IntersectionObserver(
      ([entry]) => setInView(Boolean(entry?.isIntersecting)),
      { threshold: 0.35 },
    );
    observer.observe(panel);
    return () => observer.disconnect();
  }, []);

  React.useEffect(() => {
    if (!auto || paused || !inView) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = window.setTimeout(() => {
      setValue((current) => FEATURE_IDS[(FEATURE_IDS.indexOf(current) + 1) % FEATURE_IDS.length]!);
    }, DWELL_MS[value]);
    return () => window.clearTimeout(id);
  }, [auto, paused, inView, value]);

  return (
    <section id="features" className="border-y border-border bg-muted/50 py-[clamp(52px,7vw,96px)]" style={toneStyle("orange")}>
      <Wrap>
        <div className="flex gap-4 max-md:flex-col md:items-end md:gap-8">
          <div className="flex-1">
            <Eyebrow>{t("Product")}</Eyebrow>
            <h2 className="mt-3.5 max-w-[22ch] text-[clamp(25px,3vw,36px)] leading-[1.25] font-bold tracking-[-0.03em] text-balance">
              {t("For people and AI to work as a team")}
            </h2>
          </div>
          <p className="flex-1 text-[clamp(14.5px,1.15vw,16.5px)] leading-[1.68] text-foreground/70 md:max-w-[52ch]">
            {t(
              "Share conversations and knowledge, and move Projects forward together. Reach your agents from your usual chat tools, with one agent computer supporting your team’s work.",
            )}
          </p>
        </div>

        <div
          ref={panelRef}
          onPointerEnter={() => setPaused(true)}
          onPointerLeave={() => setPaused(false)}
        >
          <Tabs
            value={value}
            onValueChange={(next) => {
              if (!FEATURE_IDS.includes(next as FeatureId)) return;
              selectFeature(next as FeatureId);
            }}
            orientation="horizontal"
            className="mt-8 min-w-0 flex-col gap-3 rounded-3xl border border-border bg-background p-2 shadow-[0_30px_60px_-50px_rgb(0_0_0/0.4)] md:mt-12 lg:gap-4 lg:p-3"
          >
            <div className="min-w-0">
              <TabsList
                ref={tabListRef}
                onPointerDown={() => setAuto(false)}
                onFocusCapture={() => setAuto(false)}
                className="h-auto! w-full max-w-full items-stretch justify-start gap-1 overflow-x-auto rounded-2xl bg-muted p-1.5 [scrollbar-width:thin] sm:grid sm:grid-cols-3 sm:overflow-visible xl:grid-cols-6"
              >
                {tabs.map((tab) => (
                  <TabsTrigger
                    key={tab.id}
                    value={tab.id}
                    title={tab.blurb}
                    style={toneStyle(tab.tone)}
                    className={cn(
                      "h-auto w-[190px] flex-none flex-col items-start justify-start gap-2 rounded-xl px-3.5 py-3 text-left whitespace-normal transition-[background,box-shadow,color] duration-200 sm:w-full sm:min-w-0",
                      "data-active:bg-background data-active:shadow-[0_12px_30px_-18px_rgb(0_0_0/0.35)]",
                    )}
                  >
                    <span className="flex h-9 shrink-0 items-center">
                      {tab.icon ? <span className="lp-cmark flex size-8 shrink-0 items-center justify-center text-white">
                        <tab.icon className="size-4" strokeWidth={2.2} aria-hidden="true" />
                      </span> : <TalentAvatarStack />}
                    </span>
                    <span className="block min-h-[2.75em] w-full text-[13.5px] leading-snug font-semibold text-foreground [word-break:auto-phrase]">
                      {tab.id === "computer" && locale === "ja" ? (
                        <><span className="whitespace-nowrap">{t("Agent")}</span><wbr /><span className="whitespace-nowrap">{t("Computer")}</span></>
                      ) : tab.title}
                    </span>
                  </TabsTrigger>
                ))}
              </TabsList>
              <div className="mt-2 flex items-center justify-between gap-2 px-1 text-xs text-muted-foreground sm:hidden">
                <span>{t("Swipe to explore features")}</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-label={t("Previous feature")}
                    disabled={activeIndex === 0}
                    onClick={() => selectFeature(FEATURE_IDS[activeIndex - 1]!)}
                    className="flex size-8 items-center justify-center rounded-full border border-border bg-background disabled:opacity-30"
                  >
                    <ChevronLeft className="size-4" aria-hidden />
                  </button>
                  <span className="whitespace-nowrap tabular-nums">{activeIndex + 1} / {tabs.length}</span>
                  <button
                    type="button"
                    aria-label={t("Next feature")}
                    disabled={activeIndex === tabs.length - 1}
                    onClick={() => selectFeature(FEATURE_IDS[activeIndex + 1]!)}
                    className="flex size-8 items-center justify-center rounded-full border border-border bg-background disabled:opacity-30"
                  >
                    <ChevronRight className="size-4" aria-hidden />
                  </button>
                </div>
              </div>
            </div>

            <TabsContent
              value="computer"
              keepMounted
              className="m-0 min-w-0"
              style={toneStyle("orange")}
              onPointerDown={() => setAuto(false)}
              onFocusCapture={() => setAuto(false)}
            >
              <ComputerAsset />
            </TabsContent>

            <TabsContent value="talent" keepMounted className="m-0 min-w-0" style={toneStyle("violet")} onPointerDown={() => setAuto(false)} onFocusCapture={() => setAuto(false)}>
              <TalentAsset specialists={specialists} />
            </TabsContent>

            <TabsContent value="channels" keepMounted className="m-0 min-w-0" style={toneStyle("azure")}>
              <ChannelsAsset />
            </TabsContent>

            <TabsContent value="project" keepMounted className="m-0 min-w-0" style={toneStyle("rose")} onPointerDown={() => setAuto(false)} onFocusCapture={() => setAuto(false)}>
              <ProjectAsset />
            </TabsContent>

            <TabsContent value="access" keepMounted className="m-0 min-w-0" style={toneStyle("yellow")} onPointerDown={() => setAuto(false)} onFocusCapture={() => setAuto(false)}>
              <SharingAsset />
            </TabsContent>

            <TabsContent value="thread" keepMounted className="m-0 min-w-0" style={toneStyle("violet")}>
              <TeamAsset />
            </TabsContent>
          </Tabs>
        </div>
      </Wrap>
    </section>
  );
}
