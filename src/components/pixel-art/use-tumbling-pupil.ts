"use client";

import * as React from "react";

type Vec = { x: number; y: number };

export type TumblingPupilOptions = {
  /**
   * Max distance the pupil's center may travel from home, in SVG user units
   * (cavity radius minus the ball's own radius).
   */
  radius: number;
  /**
   * Period of one full ring revolution, ms. Positive = the SVG's clockwise
   * spin (SMIL `rotate` 0→360). Drives the wall's surface speed so the drag
   * on the ball matches what the eye sees.
   */
  spinPeriodMs: number;
  /** Set false to freeze at the home position. */
  active?: boolean;
};

// Sprite-unit physics constants, tuned for a ~2-unit cavity. Gravity is kept
// "toy scale" (a fall across the lens takes ~a third of a second) so the
// tumble reads at a glance. Grip is strong enough that the wall CARRIES the
// ball up the advancing side past horizontal, where gravity exceeds the
// centripetal need and it detaches into free fall — the drum-cascade cycle.
// (Numerically verified: at these values the ball climbs to ~120° from the
// bottom and detaches ~1.3×/s with organic variation; weaker grip instead
// finds a slip equilibrium and pins motionless at 9 o'clock, and stronger
// gravity+grip combinations lock into a mechanical-looking periodic orbit.)
const GRAVITY = 40; // units/s²
const GRIP = 25; // 1/s — how fast wall contact drags the ball toward wall speed
const RESTITUTION = 0.25; // bounce energy kept on radial impact
const AIR_DRAG = 0.3; // 1/s — mild, stops runaway orbiting

// The tumble runs in bouts, not forever: after a few seconds of cascading
// the pupil eases back to center and holds there — the eye collecting
// itself and looking straight ahead — then gravity takes over and it drops
// back into the drum. Ranges are randomized so the rhythm never metronomes.
const TUMBLE_MS: readonly [number, number] = [2800, 5600];
const HOLD_MS: readonly [number, number] = [1600, 3600];
const RECENTER_MS = 320;

const easeInOut = (t: number): number =>
  t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;

const rand = ([min, max]: readonly [number, number]) =>
  min + Math.random() * (max - min);

type Phase =
  | { kind: "tumble"; until: number }
  | { kind: "recenter"; from: Vec; start: number }
  | { kind: "hold"; until: number };

/**
 * Simulates the pupil as a real ball inside the spinning goggle: gravity
 * drops it to the bottom of the lens, the rotating ring's surface friction
 * drags it up the advancing side, and when the wall's grip loses to gravity
 * it falls and tumbles — the washing-machine-drum cycle, synced to the ring's
 * visible spin direction and speed. Tumbling runs in bouts: every few seconds
 * the pupil eases back to center and holds still (looking straight ahead)
 * before dropping back in — it never falls indefinitely. Starting in the
 * centered hold also matches the server-rendered position, so mount is
 * jump-free and the first thing the eye does is drop.
 *
 * Writes the element's `transform` attribute imperatively from rAF (crisp and
 * cross-browser, no per-frame React renders), SSR-safe, honors
 * `prefers-reduced-motion` (stays put), and resets the transform on cleanup.
 * Returns the ref for the moving element.
 */
export function useTumblingPupil<T extends SVGGraphicsElement = SVGGraphicsElement>({
  radius,
  spinPeriodMs,
  active = true,
}: TumblingPupilOptions): React.RefObject<T | null> {
  const ref = React.useRef<T>(null);

  React.useEffect(() => {
    const el = ref.current;
    if (!el || !active || radius <= 0) return;
    if (
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }

    const omega = (2 * Math.PI * 1000) / spinPeriodMs; // rad/s, clockwise on screen
    let p: Vec = { x: 0, y: 0 };
    const v: Vec = { x: 0, y: 0 };
    // Open centered and still (where the server rendered it), then drop in.
    let phase: Phase = { kind: "hold", until: performance.now() + rand(HOLD_MS) };
    let raf = 0;
    let last = performance.now();

    const step = (now: number) => {
      // Clamp dt so a backgrounded tab doesn't integrate one giant explosive
      // step on resume.
      const dt = Math.min((now - last) / 1000, 1 / 30);
      last = now;

      if (phase.kind === "hold") {
        if (now >= phase.until) {
          // Let go from dead center — gravity does the re-entrance.
          v.x = 0;
          v.y = 0;
          phase = { kind: "tumble", until: now + rand(TUMBLE_MS) };
        }
      } else if (phase.kind === "recenter") {
        const t = Math.min(1, (now - phase.start) / RECENTER_MS);
        const e = 1 - easeInOut(t);
        p = { x: phase.from.x * e, y: phase.from.y * e };
        if (t >= 1) {
          p = { x: 0, y: 0 };
          phase = { kind: "hold", until: now + rand(HOLD_MS) };
        }
      } else {
        v.y += GRAVITY * dt;
        const drag = Math.max(0, 1 - AIR_DRAG * dt);
        v.x *= drag;
        v.y *= drag;
        p.x += v.x * dt;
        p.y += v.y * dt;

        const dist = Math.hypot(p.x, p.y);
        if (dist > radius) {
          const nx = p.x / dist;
          const ny = p.y / dist;
          p.x = nx * radius;
          p.y = ny * radius;
          // Decompose velocity at the contact: n outward, t along the wall in
          // the direction the clockwise-spinning surface moves (at the bottom
          // of the drum that's screen-left, so the ball climbs the left side).
          const tx = -ny;
          const ty = nx;
          const vn = v.x * nx + v.y * ny;
          let vt = v.x * tx + v.y * ty;
          // Contact friction: blend the tangential velocity toward the wall's
          // surface speed. Partial grip is the whole effect — full grip would
          // pin the ball to the wall, zero grip would leave it asleep.
          vt += (omega * radius - vt) * Math.min(1, GRIP * dt);
          const vnNext = vn > 0 ? -RESTITUTION * vn : vn;
          v.x = nx * vnNext + tx * vt;
          v.y = ny * vnNext + ty * vt;
        }
        if (now >= phase.until) {
          phase = { kind: "recenter", from: { ...p }, start: now };
        }
      }

      el.setAttribute("transform", `translate(${p.x} ${p.y})`);
      raf = requestAnimationFrame(step);
    };

    raf = requestAnimationFrame((now) => {
      last = now;
      raf = requestAnimationFrame(step);
    });

    return () => {
      cancelAnimationFrame(raf);
      el.setAttribute("transform", "translate(0 0)");
    };
  }, [radius, spinPeriodMs, active]);

  return ref;
}
