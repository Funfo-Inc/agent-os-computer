"use client";

import * as React from "react";

import {
  blobShape,
  AGENT_ICON_EYES,
  AGENT_ICON_EYE_TRAVEL,
  AGENT_ICON_SCALE,
  AGENT_ICON_SEED,
  AGENT_ICON_STROKE,
  AGENT_WORKING_MORPH,
} from "@/components/agent-art/blob";
import { useTumblingPupil } from "@/components/pixel-art/use-tumbling-pupil";
import { cn } from "@/lib/utils";

// Well behind the 1s loading spinners: this indicator can sit on screen for a
// whole agent run, and the calmer rotation reads as steady work rather than a
// frantic wait. One number feeds both the SMIL spin and the eye physics, so
// the drag the eye sees always matches the spin.
const SPIN_PERIOD_MS = 2400;
const SPIN_DUR = `${SPIN_PERIOD_MS}ms`;

// The shape-shift is the slowest clock in the icon — over three seconds of
// settling into each silhouette, so the shifting registers as a slow ambient
// change rather than an event. LOCKED to the spin on purpose: each of the four
// legs is exactly a spin and a half, so a silhouette always settles as the
// rotation completes a half-turn and the whole loop closes every six spins.
// (A detuned ratio was tried first to keep the loop from visibly repeating,
// but two clocks sliding past each other read as jitter, not liveliness.)
const MORPH_PERIOD_MS = SPIN_PERIOD_MS * 6;
const MORPH_DUR = `${MORPH_PERIOD_MS}ms`;

/** Built once — the seed is pinned, so re-deriving per render buys nothing. */
const AGENT_SHAPE = blobShape(AGENT_ICON_SEED);

// The cycle: icon → flower → star → scallop → icon. The frames come from
// blob.ts already resampled onto one command skeleton, which is what lets SMIL
// interpolate `d` between different lobe counts at all.
const MORPH_VALUES = [...AGENT_WORKING_MORPH.paths, AGENT_WORKING_MORPH.paths[0]!].join(";");

// The eyes duck toward the centre exactly as far as each silhouette's valleys
// demand (derived in blob.ts), riding the same clock and easing as the body so
// the scrunch always matches the flare.
const DUCK_VALUES = [...AGENT_WORKING_MORPH.eyeDuck, AGENT_WORKING_MORPH.eyeDuck[0]!]
  .map((duck) => `0 ${duck}`)
  .join(";");

// Ease-in-out per leg: the mark settles into each silhouette rather than
// drifting through it. keyTimes must be explicit for spline mode, and both
// animations share these so body and eyes never desynchronise.
const SEGMENTS = AGENT_WORKING_MORPH.paths.length;
const KEY_TIMES = Array.from({ length: SEGMENTS + 1 }, (_, i) => (i / SEGMENTS).toFixed(3)).join(";");
const KEY_SPLINES = Array.from({ length: SEGMENTS }, () => "0.4 0 0.6 1").join(";");

function useReducedMotion(): boolean {
  const [reduced, setReduced] = React.useState(false);
  React.useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(query.matches);
    const onChange = (event: MediaQueryListEvent) => setReduced(event.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return reduced;
}

/**
 * The agent icon hard at work, on three clocks at once:
 *
 * - The body spins (SMIL rotate — reliable on SVG sub-elements cross-browser).
 * - The body SHAPE-SHIFTS through the generator's own range — flower, star,
 *   scallop, home (`AGENT_WORKING_MORPH`) — because the still icon is one
 *   agent's silhouette caught resting, and an agent at work runs through many.
 * - The eyes behave like a real pair of balls inside the spinning drum
 *   (`useTumblingPupil`): gravity rests them at the bottom, the wall's
 *   friction carries them up the advancing side, and they detach and tumble
 *   back down. A slow duck toward the centre rides the morph clock so the
 *   spikier silhouettes' deeper valleys never shave them.
 *
 * The eyes move TOGETHER, as one body rather than two independent balls — a
 * face keeps its eyes a fixed distance apart however it is thrown around, and
 * letting them drift apart stops reading as a face at all. That is also why
 * they do not inherit the spin: the body turns, the face does not.
 *
 * Honors `prefers-reduced-motion` by rendering fully static, which is exactly
 * `AgentIcon`. `currentColor` and the same ±6 grid as the rest of the set.
 */
export function AgentIconWorking({
  className,
  title,
}: {
  className?: string;
  title?: string;
}) {
  const reduced = useReducedMotion();
  const eyesRef = useTumblingPupil<SVGGElement>({
    radius: AGENT_ICON_EYE_TRAVEL,
    spinPeriodMs: SPIN_PERIOD_MS,
    active: !reduced,
  });

  return (
    <svg
      viewBox="-8 -8 16 16"
      className={cn("block", className)}
      fill="none"
      role="img"
      aria-label={title || undefined}
      aria-hidden={title ? undefined : true}
    >
      {title ? <title>{title}</title> : null}
      <g transform={`scale(${AGENT_ICON_SCALE.toFixed(4)}) translate(-50 -50)`}>
        <g>
          <path
            d={AGENT_SHAPE.path}
            fill="none"
            stroke="currentColor"
            strokeWidth={AGENT_ICON_STROKE}
            strokeLinejoin="round"
          >
            {reduced ? null : (
              <animate
                attributeName="d"
                values={MORPH_VALUES}
                keyTimes={KEY_TIMES}
                calcMode="spline"
                keySplines={KEY_SPLINES}
                dur={MORPH_DUR}
                repeatCount="indefinite"
              />
            )}
          </path>
          {reduced ? null : (
            <animateTransform
              attributeName="transform"
              type="rotate"
              from="0 50 50"
              to="360 50 50"
              dur={SPIN_DUR}
              repeatCount="indefinite"
            />
          )}
        </g>
        {/* Outer group: the SMIL duck. Inner group: the JS tumble — the hook
            owns that `transform` outright, so the two motions compose instead
            of overwriting each other. */}
        <g>
          {reduced ? null : (
            <animateTransform
              attributeName="transform"
              type="translate"
              values={DUCK_VALUES}
              keyTimes={KEY_TIMES}
              calcMode="spline"
              keySplines={KEY_SPLINES}
              dur={MORPH_DUR}
              repeatCount="indefinite"
            />
          )}
          <g ref={eyesRef}>
            {[-1, 1].map((side) => (
              <rect
                key={side}
                x={50 + (side * AGENT_ICON_EYES.gap) / 2 - AGENT_ICON_EYES.width / 2}
                y={AGENT_ICON_EYES.cy - AGENT_ICON_EYES.height / 2}
                width={AGENT_ICON_EYES.width}
                height={AGENT_ICON_EYES.height}
                rx={AGENT_ICON_EYES.width / 2}
                fill="currentColor"
              />
            ))}
          </g>
        </g>
      </g>
    </svg>
  );
}
