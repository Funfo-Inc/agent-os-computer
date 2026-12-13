"use client";

import { ArrowLeft, ArrowRight, Check, Loader2, Plus } from "lucide-react";
import * as React from "react";
import toast from "react-hot-toast";

import { BrandMark, SpecialistAvatar } from "@/components/agent-art/agent-avatar";
import { useRuntimeAgents } from "@/components/chat/hooks";
import { INSTALL_STAGE_LABEL, isInstallStage, type InstallStage } from "@/components/integrations/runtime-tool-card";
import { findMyInstanceId } from "@/components/integrations/specialist-instances";
import { LANDING_SPECIALISTS, type LandingSpecialist } from "@/components/landing/talent-catalog";
import { useStartPersonalSetup } from "@/components/onboarding/owner-setup/use-start-personal-setup";
import { buildModuleUrl, updateShellUrl } from "@/components/shell/navigation";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { useWorkspaceApi, useWorkspaceSlug } from "@/lib/api/workspace-fetch";
import { useT, type Locale } from "@/lib/i18n";
import { addSpecialist } from "@/lib/specialists/add-from-client";
import { getSpecialistTemplate } from "@/lib/specialists/templates";
import { isAdminAgentSlug } from "@/lib/mastra/default-agents";

import { LOCAL_WELCOME_COPY, type LocalWelcomeCopy } from "./copy";
import {
  specialistsToOffer,
  starterAgents,
  waitingForStarters,
  type StarterKey,
} from "./starter-agents";
import { WelcomeOrgChart, type WelcomeChartAgent } from "./welcome-org-chart";
import { WelcomeContent, WelcomeFooter, WelcomeStep } from "./welcome-layout";

/** How long the screen keeps asking for an agent that is being added. */
const WAIT_FOR_STARTERS_MS = 4 * 60 * 1000;
const ASK_AGAIN_MS = 6000;

type AddState = { status: "adding"; stage?: InstallStage } | { status: "added" } | { status: "error"; message: string };

/**
 * Step 3 of the local edition's welcome: the agents.
 *
 * The org chart introduces the owner's team. Choosing an agent opens its
 * role description. The lineup below lets the owner add a specialist and
 * see it join the chart.
 *
 * Leaving this screen records the welcome as finished (POST
 * /api/app/onboarding). With a model, the Agent Manager's `personal-setup`
 * chat opens; after "Set up later", the app opens.
 */
export function AgentsStep({
  tenantId,
  locale,
  withModel,
  codexOnTheWay,
  codyOnTheWay,
  onBack,
  onFinished,
}: {
  tenantId: string;
  locale: Locale;
  /** A model was connected on the step before. */
  withModel: boolean;
  /** The Mac's Codex is signed in to a ChatGPT plan, so Codex Ada is being added or already is. */
  codexOnTheWay: boolean;
  /** The Mac has Claude Code, so Claude Code Cody is being added. */
  codyOnTheWay: boolean;
  /** Back to the model step, for a person who set nothing up and thinks again. */
  onBack: () => void;
  onFinished: () => void;
}) {
  const copy = LOCAL_WELCOME_COPY[locale];
  const t = useT();
  const workspaceSlug = useWorkspaceSlug();
  const apiFetch = useWorkspaceApi();
  const { fleetAgents, refreshAgents, loading } = useRuntimeAgents();
  const { start: startPersonalSetup } = useStartPersonalSetup();
  const [selected, setSelected] = React.useState<LandingSpecialist | null>(null);
  const [adds, setAdds] = React.useState<Record<string, AddState>>({});
  const finishedRef = React.useRef(false);

  const handles = React.useMemo(() => fleetAgents.map((agent) => agent.handle), [fleetAgents]);
  const starters = React.useMemo(
    () => starterAgents({ handles, codexOnTheWay, codyOnTheWay }),
    [handles, codexOnTheWay, codyOnTheWay],
  );
  const offered = React.useMemo(() => specialistsToOffer(LANDING_SPECIALISTS, starters), [starters]);

  const addedSlugs = new Set(
    LANDING_SPECIALISTS
      .filter(({ slug }) => adds[slug]?.status === "added" || findMyInstanceId(fleetAgents, slug))
      .map(({ slug }) => slug),
  );

  async function add(slug: string) {
    const template = getSpecialistTemplate(slug);
    if (!template || loading || addedSlugs.has(slug) || adds[slug]?.status === "adding") return;
    const update = (state: AddState) => setAdds((previous) => ({ ...previous, [slug]: state }));
    update({ status: "adding" });
    try {
      await addSpecialist(apiFetch, template, (stage) => {
        if (isInstallStage(stage)) update({ status: "adding", stage });
      });
      update({ status: "added" });
      window.dispatchEvent(new Event("agent-os:agent-saved"));
    } catch (err) {
      update({ status: "error", message: err instanceof Error ? err.message : String(err) });
      // The server may have finished even if the connection dropped.
      void refreshAgents();
    }
  }

  // An agent that is being added shows up in the list by itself: ask again
  // until it does, and give up quietly after a few minutes.
  const waiting = waitingForStarters(starters);
  React.useEffect(() => {
    if (!waiting) return;
    const startedAt = Date.now();
    const timer = window.setInterval(() => {
      if (Date.now() - startedAt > WAIT_FOR_STARTERS_MS) window.clearInterval(timer);
      else void refreshAgents().catch(() => {});
    }, ASK_AGAIN_MS);
    return () => window.clearInterval(timer);
  }, [waiting, refreshAgents]);

  const finish = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    // Fire-and-forget, and safe to repeat: the welcome will not open again.
    void fetch("/api/app/onboarding", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tenantId }),
    }).catch(() => {});
    const goHome = () => {
      if (workspaceSlug) updateShellUrl(buildModuleUrl(workspaceSlug, "chat"));
    };
    if (withModel) {
      void startPersonalSetup().catch((err: unknown) => {
        toast.error(
          t("Couldn't start the setup chat: {error}", {
            error: err instanceof Error ? err.message : String(err),
          }),
        );
        goHome();
      });
    } else {
      goHome();
    }
    onFinished();
  };

  const specialistName = (slug: string) => LANDING_SPECIALISTS.find((one) => one.slug === slug)?.names[locale];
  const starterCopy: Record<StarterKey, { name: string; line: string }> = {
    "agent-manager": { name: copy.agentManagerName, line: copy.agentManagerLine },
    "project-manager": { name: copy.projectManagerName, line: copy.projectManagerLine },
    codex: { name: specialistName("codex") ?? "Codex Ada", line: copy.codexLine },
    "claude-code": { name: specialistName("claude-code") ?? "Claude Code Cody", line: copy.codyLine },
    browser: { name: specialistName("browser") ?? "Browser Ben", line: copy.browserLine },
  };

  const roster = new Map(fleetAgents.filter((agent) => !isAdminAgentSlug(agent.id)).map((agent) => [agent.id, agent]));
  const chartAgents: WelcomeChartAgent[] = starters.map((starter) => {
    const slug = starter.avatarSlug.replace(/^@/, "");
    const agent = roster.get(slug);
    roster.delete(slug);
    return {
      slug,
      name: agent?.name || starterCopy[starter.key].name,
      description: starterCopy[starter.key].line,
      templateId: agent?.templateId,
      adding: starter.state === "adding",
    };
  });
  for (const agent of roster.values()) {
    chartAgents.push({ slug: agent.id, name: agent.name, description: agent.description, templateId: agent.templateId });
  }

  return (
    <WelcomeStep labelledBy="local-welcome-agents-title">
      <WelcomeContent wide>
        <div className="flex items-center gap-2.5">
          <BrandMark px={30} title="" className="size-[30px]" />
          <span className="text-sm font-semibold tracking-tight">Agent OS</span>
        </div>

        <div className="mt-7 space-y-3">
          <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
            {copy.agentsEyebrow}
          </p>
          <h1
            id="local-welcome-agents-title"
            className="whitespace-pre-line text-[28px] font-semibold leading-tight tracking-tight text-balance"
          >
            {copy.agentsTitle}
          </h1>
          <p className="max-w-[34rem] text-sm leading-6 text-muted-foreground text-pretty">{copy.agentsIntro}</p>
        </div>

        <section className="mt-6" aria-labelledby="local-welcome-starters">
          <h2 id="local-welcome-starters" className="sr-only">{copy.startersHeading}</h2>
          <WelcomeOrgChart agents={chartAgents} addingNote={copy.starterAdding} />
        </section>

        <SpecialistLineup
          specialists={offered}
          addedSlugs={addedSlugs}
          locale={locale}
          copy={copy}
          onSelect={setSelected}
        />

        <p className="mt-6 rounded-lg bg-muted/50 px-3.5 py-2.5 text-xs leading-5 text-muted-foreground">
          {withModel ? copy.startNote : copy.laterNote}
        </p>
      </WelcomeContent>
      <WelcomeFooter>
        <Button type="button" variant="ghost" className="h-9 gap-1.5 px-3 text-muted-foreground" onClick={onBack}>
          <ArrowLeft className="size-3.5" />
          {t("Back")}
        </Button>
        <Button type="button" className="h-9 gap-1.5 px-4" onClick={finish}>
          {copy.start}
          <ArrowRight className="size-3.5" />
        </Button>
      </WelcomeFooter>

      <SpecialistDialog
        specialist={selected}
        locale={locale}
        copy={copy}
        loading={loading}
        added={Boolean(selected && addedSlugs.has(selected.slug))}
        addState={selected ? adds[selected.slug] : undefined}
        onAdd={add}
        onClose={() => setSelected(null)}
      />
    </WelcomeStep>
  );
}

/* ------------------------------------------------------------- specialists */

/** The service a specialist works with, as a small mark on its avatar's corner. */
function SpecialistMark({ slug, logo, px, idPrefix }: { slug: string; logo: string | null; px: number; idPrefix: string }) {
  const badge = px > 40 ? 22 : 18;
  return (
    <span className="relative block size-full">
      <SpecialistAvatar slug={slug} px={px} tight idPrefix={idPrefix} />
      {logo ? (
        // eslint-disable-next-line @next/next/no-img-element -- the Talent pool's small static service marks
        <img
          src={logo}
          alt=""
          width={badge}
          height={badge}
          decoding="async"
          className="absolute -right-1 -bottom-1 rounded-md bg-white object-contain p-0.5 shadow-[0_0_0_2px_var(--background)]"
          style={{ width: badge, height: badge }}
        />
      ) : null}
    </span>
  );
}

/** Every specialist that can be added, greeting in turn. Choosing one says what it can do. */
function SpecialistLineup({
  specialists,
  addedSlugs,
  locale,
  copy,
  onSelect,
}: {
  specialists: LandingSpecialist[];
  addedSlugs: ReadonlySet<string>;
  locale: Locale;
  copy: LocalWelcomeCopy;
  onSelect: (specialist: LandingSpecialist) => void;
}) {
  const t = useT();

  return (
    <section className="mt-5 rounded-xl border bg-card px-4 pt-4 pb-5" aria-labelledby="local-welcome-specialists">
      <div className="text-center">
        <h2 id="local-welcome-specialists" className="text-[13px] font-semibold leading-5">
          {copy.specialistsHeading}
        </h2>
        <p className="mt-0.5 text-[11px] leading-5 text-muted-foreground">{copy.specialistsHint}</p>
      </div>
      <ul className="mt-4 flex flex-wrap justify-center gap-x-1.5 gap-y-4">
        {specialists.map((specialist, index) => {
          const name = specialist.names[locale];
          // "Google Workspace Sam" is Sam under a small mark; the full name is the card's.
          const firstName = name.split(/\s+/).at(-1) ?? name;
          return (
            <li
              key={specialist.slug}
              className="flex w-[62px] flex-col items-center"
              style={{
                "--greeting-delay": `${index * 0.13}s`,
                "--greeting-tilt": `${index % 2 ? -7 : 7}deg`,
              } as React.CSSProperties}
            >
              <button
                type="button"
                title={name}
                aria-label={addedSlugs.has(specialist.slug) ? `${name} · ${t("Added")}` : name}
                aria-haspopup="dialog"
                onClick={() => onSelect(specialist)}
                className="relative flex w-full flex-col items-center rounded-xl px-0 pt-1.5 pb-1 hover:bg-muted focus-visible:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span
                  aria-hidden
                  className="block size-10 origin-[50%_85%] motion-safe:animate-[agent-os-greeting_6.6s_ease-in-out_var(--greeting-delay)_infinite_both]"
                >
                  <SpecialistMark slug={specialist.slug} logo={specialist.logo} px={40} idPrefix="local-welcome-lineup" />
                </span>
                {addedSlugs.has(specialist.slug) && (
                  <span aria-hidden className="absolute top-0.5 right-1 grid size-4 place-items-center rounded-full bg-primary text-primary-foreground">
                    <Check className="size-3" />
                  </span>
                )}
                <span
                  aria-hidden
                  className="mt-1.5 block h-1 w-6 rounded-full bg-foreground/10 motion-safe:animate-[agent-os-greeting-shadow_6.6s_ease-in-out_var(--greeting-delay)_infinite_both]"
                />
                <span aria-hidden className="mt-1 max-w-full text-[10px] leading-4 text-muted-foreground [overflow-wrap:anywhere]">
                  {firstName}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function SpecialistDialog({
  specialist,
  locale,
  copy,
  loading,
  added,
  addState,
  onAdd,
  onClose,
}: {
  specialist: LandingSpecialist | null;
  locale: Locale;
  copy: LocalWelcomeCopy;
  loading: boolean;
  added: boolean;
  addState?: AddState;
  onAdd: (slug: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const adding = addState?.status === "adding";
  // The card keeps its last specialist while it closes, so it does not empty first.
  const [last, setLast] = React.useState<LandingSpecialist | null>(specialist);
  const shown = specialist ?? last;
  React.useEffect(() => {
    if (specialist) setLast(specialist);
  }, [specialist]);

  return (
    <Dialog
      open={Boolean(specialist)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="max-w-[26rem] p-0">
        {shown ? (
          <>
            <div className="flex items-center gap-3.5 px-5 pt-5 pr-12">
              <span className="block size-14 shrink-0" aria-hidden>
                <SpecialistMark slug={shown.slug} logo={shown.logo} px={56} idPrefix="local-welcome-detail" />
              </span>
              <div className="min-w-0">
                <p className="text-[11px] font-medium text-muted-foreground">{shown.categories[locale]}</p>
                <DialogTitle className="text-base font-semibold tracking-tight">{shown.names[locale]}</DialogTitle>
              </div>
            </div>
            <div className="space-y-3 px-5 pt-4 pb-5">
              <h3 className="text-xs font-medium text-muted-foreground">{copy.specialistDoes}</h3>
              <DialogDescription className="text-sm leading-6 text-foreground text-pretty">
                {shown.descriptions[locale]}
              </DialogDescription>
              {shown.areas[locale].length > 0 ? (
                <ul className="flex flex-wrap gap-1.5">
                  {shown.areas[locale].map((area) => (
                    <li key={area} className="rounded-md bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                      {area}
                    </li>
                  ))}
                </ul>
              ) : null}
              {!added && getSpecialistTemplate(shown.slug)?.provision.kind === "cli" && (
                <p className="text-xs leading-5 text-muted-foreground">{copy.specialistInstallNote}</p>
              )}
              {!added && addState?.status === "error" && (
                <p role="alert" className="break-words text-xs leading-5 text-destructive">{addState.message}</p>
              )}
            </div>
            <div className="flex items-center justify-end gap-3 border-t px-5 py-3">
              {added ? (
                <>
                  <span role="status" className="mr-auto inline-flex items-center gap-1.5 text-sm">
                    <Check aria-hidden className="size-4" /> {t("Added")}
                  </span>
                  <Button type="button" variant="outline" onClick={onClose}>{t("Done")}</Button>
                </>
              ) : (
                <Button type="button" disabled={loading || adding} onClick={() => onAdd(shown.slug)}>
                  {adding ? <Loader2 aria-hidden className="size-4 animate-spin" /> : <Plus aria-hidden className="size-4" />}
                  <span aria-live="polite">
                    {adding
                      ? t(addState.stage ? INSTALL_STAGE_LABEL[addState.stage] : "Adding…")
                      : t("Add {name}", { name: shown.names[locale] })}
                  </span>
                </Button>
              )}
            </div>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
