import * as React from "react";

import { isAdminAgentSlug } from "@/lib/mastra/default-agents";
import { cn } from "@/lib/utils";

import {
  agentPinnedHue,
  blobMark,
  brandMark,
  conceptMark,
  faceLayout,
  brandBadgeSize,
  agentInitial,
  initialSize,
  initialBaselineY,
  fitLabel,
  markViewBox,
  BRAND_BADGE,
  GLOW_MARGIN,
  GRADIENT_SPAN,
  QUAD_SEAM_HALF,
  SHEEN_PEAK,
  LABEL_LINE_HEIGHT,
  EMBLEM_SCALE,
  LABEL_MIN_AVATAR_PX,
  markDomId,
  specialistKeyForAgentSlug,
  CONCEPT_MARKS,
  SPECIALIST_EMBLEM,
  SPECIALIST_EMBLEM_FILLED,
  SPECIALIST_LETTER,
  type BlobMark,
} from "./blob";

/** The face the badge and letter emblems are set in. */
const BADGE_FONT = "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif";

/**
 * Layer thresholds. The component is sized by `className`, so it cannot know
 * its own rendered size — callers that draw large pass `px` to unlock the
 * layers that only make sense there. The default is the list size, where a
 * label is unreadable and grain is wasted GPU.
 */
const DEFAULT_PX = 32;
const GLOW_MIN_PX = 20;
const GRAIN_MIN_PX = 40;
// Specialist hub cards render around 32 px, and the emblem is the only thing
// stating the job there — so it unlocks well before the label does.
const EMBLEM_MIN_PX = 28;

/**
 * The id stem of one drawn mark: the mark's own stem and this instance's
 * `useId`, with anything a `url(#…)` reference would need escaped taken out
 * (older React writes `:r1:`). `prefix` only makes the ids readable in a
 * page's markup now; the instance part is what keeps two marks apart.
 */
export function markInstanceId(prefix: string | undefined, markId: string, instanceId: string): string {
  const instance = instanceId.replace(/[^a-zA-Z0-9_-]/g, "");
  return [prefix, markId, instance].filter(Boolean).join("-");
}

type BlobSvgProps = {
  /** A readable stem for this mark's ids. Marks no longer share ids, with or without it. */
  idPrefix?: string;
  mark: BlobMark;
  title?: string | null;
  /** Rendered size in CSS pixels, when the caller knows it. */
  px?: number;
  /** Label text — only drawn at `LABEL_MIN_AVATAR_PX` and above. */
  label?: string | null;
  /**
   * A 1–3 character badge, used by the brand icon. It shares the mark with the
   * eyes rather than replacing them — the logo is the same creature as the
   * agents, so it keeps the face.
   */
  badge?: string | null;
  /**
   * The agent's initial. Drawn at every size — unlike the label, one glyph is
   * still legible in a 16 px sidebar row, which is the size that needed it.
   * Yields to the badge, the label and the emblem, all of which say more.
   */
  initial?: string | null;
  /**
   * Crop the viewBox to the mark's own extent instead of the 100-unit box, so
   * the mark actually fills the slot it is given. `"glow"` keeps enough margin
   * for the outer glow; `true` crops all the way in and drops the glow, which
   * would otherwise clip to a hard edge.
   */
  tight?: boolean | "glow";
  /** An emblem path drawn in place of a specialist's, for concept marks. */
  emblem?: string | null;
  /** Fill `emblem` rather than stroking it — see `SPECIALIST_EMBLEM_FILLED`. */
  emblemFilled?: boolean;
  className?: string;
};

/**
 * The mark itself. Fills its container, so callers size it with `className`
 * (e.g. `size-8`) exactly like the pixel sprites it replaced.
 */
const BlobSvg = React.memo(function BlobSvg({
  idPrefix,
  mark,
  title,
  px,
  label,
  badge,
  initial,
  emblem,
  emblemFilled,
  tight,
  className,
}: BlobSvgProps) {
  // One set of ids per drawn mark, never shared between two of them. The ids
  // used to be derived from the mark alone, so every copy of an agent's
  // picture on a page pointed at the first copy's gradient and clip path. A
  // browser paints nothing from a definition inside a `display: none` subtree:
  // with the sidebar's Agents tab kept mounted behind the Groups tab, that
  // first copy was hidden, and the agent's picture in the group vanished
  // (2026-11-20). `useId` also renders in a Server Component, which this must.
  const uid = markInstanceId(idPrefix, markDomId(mark), React.useId());
  const size = px ?? DEFAULT_PX;
  const { shape, palette, eyes, tilt, specialist } = mark;

  const withBadge = Boolean(badge);
  // A full crop removes the margin the glow needs, so the two never combine.
  const withGlow = tight !== true && size >= GLOW_MIN_PX;
  const withGrain = size >= GRAIN_MIN_PX;
  const withLabel = !withBadge && Boolean(label) && size >= LABEL_MIN_AVATAR_PX;
  const emblemPath = emblem ?? (specialist ? SPECIALIST_EMBLEM[specialist] : undefined);
  const filledEmblem = emblem
    ? Boolean(emblemFilled)
    : Boolean(specialist && SPECIALIST_EMBLEM_FILLED.has(specialist));
  const letter = specialist ? SPECIALIST_LETTER[specialist] : undefined;
  // A specialist's emblem is a bonus layer on a mark that already says who it
  // is by colour and silhouette, so it waits for room. A CONCEPT's emblem is
  // the whole content — a category with no emblem is six near-identical blobs
  // in one column — so an explicitly supplied one skips the gate.
  const withEmblem =
    !withBadge && Boolean(letter ?? emblemPath) && !withLabel && (Boolean(emblem) || size >= EMBLEM_MIN_PX);
  // No size gate, deliberately: the label needs 96 px because prose turns to
  // mush below it, but a single glyph is exactly what still reads at list size.
  const withInitial = !withBadge && !withLabel && !withEmblem && Boolean(initial);

  const { eyeY, labelY, emblemY, badgeY } = faceLayout(
    eyes,
    // An initial borrows the brand mark's face: eyes up, glyph centred below.
    // It is the same composition problem, so it gets the same tuned answer.
    withBadge || withInitial ? "badge" : withLabel ? "label" : withEmblem ? "emblem" : "plain",
  );
  const fitted = withLabel && label ? fitLabel(shape, label, labelY) : null;
  // The badge is pinned to "HQ" and fills what the eyes leave it; an initial is
  // one arbitrary glyph in any script, so it is measured per character.
  const glyph = withBadge ? badge : withInitial ? initial : null;
  const glyphSize = !glyph
    ? 0
    : withBadge
      ? brandBadgeSize(shape, badgeY)
      : initialSize(shape, glyph, badgeY);
  const viewBox = tight
    ? markViewBox(shape, tight === "glow" ? GLOW_MARGIN : 2)
    : "0 0 100 100";

  const sheen = palette.sheen ?? SHEEN_PEAK;
  const angle = (palette.angle * Math.PI) / 180;
  // Rounded, because these land in JSX attributes: Math.cos/Math.sin are not
  // required to be correctly rounded, Node's V8 and the browser's disagree in
  // the last ULP at some angles, and React reports that as a hydration mismatch
  // on the gradient's coordinates. Two decimals is the precision the mark's own
  // path data already carries (blob.ts writes toFixed(2)), and in a 100-unit
  // viewBox it sits orders of magnitude below one device pixel.
  const gx = Number((Math.cos(angle) * GRADIENT_SPAN).toFixed(2));
  const gy = Number((Math.sin(angle) * GRADIENT_SPAN).toFixed(2));
  // A hashed mark ramps light → mid → deep; the brand mark paints a 2×2 quad
  // instead — the top row's gradient overlaid by the bottom row's through a
  // luminance mask ramping across the horizontal seam, an exact bilinear
  // blend. Same construction as `brandMarkSvg` and the PNG rasterizer.
  const quad = palette.quad;
  const seamStart = (50 - QUAD_SEAM_HALF) / 100;
  const seamEnd = (50 + QUAD_SEAM_HALF) / 100;
  const stops = [
    { offset: 0, color: palette.light },
    { offset: 0.52, color: palette.mid },
    { offset: 1, color: palette.deep },
  ];

  return (
    <svg
      viewBox={viewBox}
      className={cn("block", className)}
      role="img"
      aria-label={title ?? undefined}
      aria-hidden={title ? undefined : true}
    >
      {title ? <title>{title}</title> : null}
      <defs>
        {/* userSpaceOnUse so the gradient spans the whole mark regardless of
            how the shape's bounding box happens to fall. */}
        {quad ? (
          <>
            <linearGradient
              id={`bqt-${uid}`}
              gradientUnits="userSpaceOnUse"
              x1="0"
              y1="0"
              x2="100"
              y2="0"
            >
              <stop offset={seamStart} stopColor={quad.tl} />
              <stop offset={seamEnd} stopColor={quad.tr} />
            </linearGradient>
            <linearGradient
              id={`bqb-${uid}`}
              gradientUnits="userSpaceOnUse"
              x1="0"
              y1="0"
              x2="100"
              y2="0"
            >
              <stop offset={seamStart} stopColor={quad.bl} />
              <stop offset={seamEnd} stopColor={quad.br} />
            </linearGradient>
            <linearGradient
              id={`bqf-${uid}`}
              gradientUnits="userSpaceOnUse"
              x1="0"
              y1="0"
              x2="0"
              y2="100"
            >
              <stop offset={seamStart} stopColor="#000000" />
              <stop offset={seamEnd} stopColor="#ffffff" />
            </linearGradient>
            <mask id={`bqm-${uid}`}>
              <rect x="0" y="0" width="100" height="100" fill={`url(#bqf-${uid})`} />
            </mask>
          </>
        ) : (
          <linearGradient
            id={`bg-${uid}`}
            gradientUnits="userSpaceOnUse"
            x1={50 - gx}
            y1={50 - gy}
            x2={50 + gx}
            y2={50 + gy}
          >
            {stops.map((s) => (
              <stop key={s.offset} offset={s.offset} stopColor={s.color} />
            ))}
          </linearGradient>
        )}
        <radialGradient id={`bs-${uid}`} cx="0.34" cy="0.26" r="0.72">
          <stop offset="0" stopColor="#ffffff" stopOpacity={sheen} />
          <stop offset="0.55" stopColor="#ffffff" stopOpacity={sheen * 0.16} />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </radialGradient>
        <clipPath id={`bc-${uid}`}>
          <path d={shape.path} />
        </clipPath>
        {withGlow ? (
          <filter id={`bl-${uid}`} x="-45%" y="-45%" width="190%" height="190%">
            <feGaussianBlur stdDeviation="4.5" />
          </filter>
        ) : null}
        {withGrain ? (
          <filter id={`bn-${uid}`} x="0%" y="0%" width="100%" height="100%">
            <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="3" seed="7" />
            <feColorMatrix type="saturate" values="0" />
            <feComponentTransfer>
              <feFuncA type="linear" slope="0.9" intercept="-0.32" />
            </feComponentTransfer>
          </filter>
        ) : null}
      </defs>

      <g transform={`rotate(${tilt.toFixed(1)} 50 50)`}>
        {withGlow ? (
          <path d={shape.path} fill={palette.glow} filter={`url(#bl-${uid})`} opacity="0.5" />
        ) : null}
        {quad ? null : <path d={shape.path} fill={`url(#bg-${uid})`} />}
        <g clipPath={`url(#bc-${uid})`}>
          {quad ? (
            <>
              <rect x="0" y="0" width="100" height="100" fill={`url(#bqt-${uid})`} />
              <rect
                x="0"
                y="0"
                width="100"
                height="100"
                fill={`url(#bqb-${uid})`}
                mask={`url(#bqm-${uid})`}
              />
            </>
          ) : null}
          <rect x="0" y="0" width="100" height="100" fill={`url(#bs-${uid})`} />
          {withGrain ? (
            <g opacity="0.34" style={{ mixBlendMode: "screen" }}>
              <rect x="0" y="0" width="100" height="100" filter={`url(#bn-${uid})`} />
            </g>
          ) : null}
        </g>

        <g transform={`rotate(${eyes.tilt.toFixed(1)} 50 ${eyeY})`}>
          {[-1, 1].map((side) => {
            const h = eyes.height * (eyes.wink && side < 0 ? 0.45 : 1);
            return (
              <rect
                key={side}
                x={50 + (side * eyes.gap) / 2 - eyes.width / 2}
                y={eyeY - h / 2}
                width={eyes.width}
                height={h}
                rx={eyes.width / 2}
                fill="#ffffff"
              />
            );
          })}
        </g>

        {glyph ? (
          <text
            x="50"
            // The badge is Latin by construction, so it keeps its tuned 0.35em
            // drop; an initial can be any script and asks `blob` where its own
            // baseline goes.
            y={
              withBadge
                ? badgeY + glyphSize * 0.35
                : initialBaselineY(glyph, badgeY, glyphSize)
            }
            textAnchor="middle"
            fill="#ffffff"
            fontFamily={BADGE_FONT}
            fontSize={glyphSize}
            fontWeight="700"
            // Tightening only pays across a pair of letters; a lone initial has
            // no gap to close and the shift would just push it off centre.
            letterSpacing={withBadge ? "-0.02em" : undefined}
          >
            {glyph}
          </text>
        ) : null}

        {fitted
          ? fitted.lines.map((line, i) => {
              const lh = fitted.size * LABEL_LINE_HEIGHT;
              const first = labelY - ((fitted.lines.length - 1) * lh) / 2 + fitted.size * 0.35;
              return (
                <text
                  key={i}
                  x="50"
                  y={first + i * lh}
                  textAnchor="middle"
                  fill="#ffffff"
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  fontSize={fitted.size}
                  fontWeight="600"
                  opacity="0.97"
                >
                  {line}
                </text>
              );
            })
          : null}

        {withEmblem && letter ? (
          <text
            x="50"
            y={emblemY + EMBLEM_SCALE * 6 * 0.72}
            textAnchor="middle"
            fill="#ffffff"
            fontFamily={BADGE_FONT}
            // Matched to the emblem's authored ±6 box so a lettered specialist
            // and a drawn one carry the same optical weight in a hub row.
            fontSize={EMBLEM_SCALE * 6 * 1.55}
            fontWeight="700"
            opacity="0.97"
          >
            {letter}
          </text>
        ) : withEmblem && emblemPath ? (
          <path
            d={emblemPath}
            transform={`translate(50 ${emblemY}) scale(${EMBLEM_SCALE})`}
            fill={filledEmblem ? "#ffffff" : "none"}
            stroke={filledEmblem ? "none" : "#ffffff"}
            // Stroke is in the pre-scale frame, so divide to keep the drawn
            // weight constant however the emblem is scaled.
            strokeWidth={1.9 / EMBLEM_SCALE}
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity="0.95"
          />
        ) : null}
      </g>
    </svg>
  );
});

/**
 * The generated mark for a workspace agent.
 *
 * Nothing is stored: the silhouette, gradient, eyes and tilt are all derived
 * from the slug, so an agent has a stable identity the moment it is created
 * and no existing agent needs backfilling.
 *
 * An agent installed from a specialist template takes that template's pinned
 * colour and emblem — the same identity its hub card wears, which is what a
 * member picked it by. The silhouette still hashes from the instance's own
 * slug, so two members' copies of one specialist read as the same job without
 * being the same mark (see `blobMark` / `specialistKeyForAgentSlug`).
 *
 * The workspace admin (管理者 — slug `administrator`, or `leader` on older
 * workspaces) is the exception: it renders the Agent OS brand mark, because the
 * admin speaks for the workspace itself rather than being one agent among many.
 */
export function AgentAvatar({
  idPrefix,
  slug,
  name,
  isLeader,
  templateId,
  px,
  label,
  tight,
  className,
}: {
  /** Isolate repeated marks from definitions in other previews. */
  idPrefix?: string;
  slug?: string | null;
  name?: string | null;
  /** Force the admin (brand-mark) rendering even for a non-admin slug. */
  isLeader?: boolean;
  /**
   * The agent's stamped `agents.template_id`, when the caller has the row. Wins
   * over slug inference, so an agent converted to another template wears the
   * one it is on now; without it the slug answers, which is right for every
   * instance that still carries the slug it was installed under.
   */
  templateId?: string | null;
  /** Rendered size in CSS pixels — unlocks grain, emblem and label layers. */
  px?: number;
  /** Draw the agent's name inside the mark (needs `px` >= 96). */
  label?: boolean;
  /**
   * Crop to the mark's extent so it fills its slot, for a mark drawn with no
   * tile behind it (see `BlobSvg`). The admin's brand mark is always cropped.
   */
  tight?: boolean | "glow";
  className?: string;
}) {
  const normalized = (slug ?? "").replace(/^@/, "").trim();
  if (isLeader || isAdminAgentSlug(normalized.toLowerCase())) {
    return <BrandMark idPrefix={idPrefix} px={px} title={name ?? "Agent OS"} className={className} />;
  }
  const seed = normalized || name || "agent";
  const mark = blobMark(seed, specialistKeyForAgentSlug(normalized, templateId), agentPinnedHue(normalized, name));
  return (
    <BlobSvg
      idPrefix={idPrefix}
      mark={mark}
      title={name ?? undefined}
      px={px}
      tight={tight}
      label={label ? (name ?? null) : null}
      // Falls back to the slug so an unnamed agent still gets a glyph, and to
      // nothing at all when neither yields a letter — an emoji-only name draws
      // the plain face rather than a box.
      initial={agentInitial(name) ?? agentInitial(normalized)}
      className={cn("size-full", className)}
    />
  );
}

/**
 * The generated mark for a specialist template. Same generator, but the hue is
 * pinned to the tool's brand colour and an emblem states the job, so `freee`
 * can never come out pink. The silhouette still hashes from the slug, which is
 * what keeps the blue-branded tools (lark / gws / zengin / browser) apart.
 */
export function SpecialistAvatar({
  idPrefix,
  slug,
  title,
  px,
  tight,
  className,
}: {
  slug: string;
  idPrefix?: string;
  title?: string | null;
  px?: number;
  /** Crop to the mark's extent so it fills its slot — see `BlobSvg`. */
  tight?: boolean | "glow";
  className?: string;
}) {
  const mark = blobMark(slug, slug);
  return (
    <BlobSvg
      idPrefix={idPrefix}
      mark={mark}
      title={title ?? undefined}
      px={px}
      tight={tight}
      className={cn("size-full", className)}
    />
  );
}

/**
 * The Agent OS product mark: the same generated silhouette every agent wears,
 * swept through the full hue range and carrying the "HQ" badge instead of a
 * face. Used for the app logo, the workspace admin's avatar, and — rendered
 * ahead of time by `scripts/gen-agent-os-mark-svg.mjs` — the favicon and the
 * static logo that the login and onboarding pages embed.
 */
export function BrandMark({
  idPrefix,
  px,
  title,
  className,
}: {
  idPrefix?: string;
  px?: number;
  title?: string | null;
  className?: string;
}) {
  return (
    <BlobSvg
      idPrefix={idPrefix}
      mark={brandMark()}
      badge={BRAND_BADGE}
      tight
      title={title ?? "Agent OS"}
      px={px}
      className={cn("size-full", className)}
    />
  );
}

/**
 * A mark standing for a concept rather than an agent — the Specialists section
 * header and the catalog categories under it. Renders nothing for an unknown
 * key (including `null`, which is what `conceptKeyForCategory` returns for a
 * category nobody has drawn yet) instead of inventing a mark, so a gap shows up
 * as a hole rather than as a plausible-looking wrong icon.
 */
export function ConceptMark({
  concept,
  title,
  px,
  tight,
  className,
}: {
  concept: keyof typeof CONCEPT_MARKS | string | null | undefined;
  title?: string | null;
  px?: number;
  tight?: boolean | "glow";
  className?: string;
}) {
  const mark = concept ? conceptMark(concept) : null;
  const spec = concept ? CONCEPT_MARKS[concept] : undefined;
  if (!mark || !spec) return null;
  return (
    <BlobSvg
      mark={mark}
      emblem={spec.emblem}
      emblemFilled={spec.filled}
      title={title ?? undefined}
      px={px}
      tight={tight}
      className={cn("size-full", className)}
    />
  );
}
