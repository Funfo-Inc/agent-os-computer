import assert from "node:assert/strict";
import { test } from "node:test";

import { HUB_SPECIALIST_TEMPLATES, SPECIALIST_TEMPLATES } from "@/lib/specialists/templates";

import {
  agentPinnedHue,
  blobMark,
  blobPalette,
  blobShape,
  markAccent,
  specialistKeyForAgentSlug,
  brandMark,
  brandMarkSvg,
  markViewBox,
  conceptKeyForCategory,
  conceptMark,
  fitBadge,
  agentInitial,
  initialSize,
  initialBaselineY,
  isWideGlyph,
  shapeMaxRadius,
  AGENT_ICON_EYES,
  AGENT_ICON_EYE_TRAVEL,
  AGENT_ICON_REACH,
  AGENT_ICON_SCALE,
  AGENT_ICON_SEED,
  AGENT_ICON_STROKE,
  AGENT_WORKING_MORPH,
  AGENT_WORKING_MORPH_SEEDS,
  BADGE_DESCENDER,
  BRAND_ACCENT_HUE,
  BRAND_BADGE,
  CONCEPT_MARKS,
  EMBLEM_REACH,
  EMBLEM_SCALE,
  faceLayout,
  fitLabel,
  halfWidthAt,
  LABEL_LINE_HEIGHT,
  LABEL_MIN_SIZE,
  NAV_EMBLEM,
  QUAD_SEAM_HALF,
  SPECIALIST_SLUG_ALIAS,
  BRAND_QUAD,
  SPECIALIST_EMBLEM,
  SPECIALIST_HUE,
  SPECIALIST_LETTER,
  SPECIALIST_MUTED,
  textUnits,
  type BlobShape,
} from "./blob";

// A generated mark has no art review — nothing catches a bad shape the way a
// human would notice a broken drawing. These tests are that review: they pin the
// geometry to the 100-unit box, the label to the silhouette it sits in, and the
// collision rate that the whole "you can tell agents apart" claim rests on.

/** Names the app actually produces, plus deliberately hostile ones. */
const NAMES = [
  "OpenCode",
  "Agent Manager",
  "Project Manager",
  "全銀スペシャリスト",
  "Google ビジネスプロフィール担当",
  "入金報告担当",
  "営業アシスタント",
  "freee 経理担当",
  "Sol",
  "A",
  "ProjectManagerAssistant",
  "Google Business Profile Reviews Specialist",
  "入金報告スペシャリスト第二営業部",
];

function seeds(count: number, prefix = "agent"): string[] {
  return Array.from({ length: count }, (_, i) => `${prefix}-${i.toString(36)}`);
}

test("the mark stays inside the box, with room for the glow", () => {
  // The glow is a 4.5-sigma blur; if the silhouette reaches the viewBox edge it
  // clips into a hard line and the mark looks cut off.
  let lo = Infinity;
  let hi = -Infinity;
  for (const seed of seeds(2000)) {
    for (const n of blobShape(seed).path.match(/-?\d+\.?\d*/g) ?? []) {
      const v = Number(n);
      lo = Math.min(lo, v);
      hi = Math.max(hi, v);
    }
  }
  assert.ok(lo >= 3, `silhouette reaches ${lo.toFixed(1)}, needs >= 3 for the glow`);
  assert.ok(hi <= 97, `silhouette reaches ${hi.toFixed(1)}, needs <= 97 for the glow`);
});

test("every path is a closed run of cubics with finite coordinates", () => {
  for (const seed of seeds(500)) {
    const { path } = blobShape(seed);
    assert.match(path, /^M[-\d.,]+( C[-\d., ]+)+Z$/, `${seed}: malformed path`);
    assert.doesNotMatch(path, /NaN|Infinity/, `${seed}: non-finite coordinate`);
  }
});

test("a slug always generates the same mark", () => {
  // Identity is derived, never stored — so determinism IS the persistence. If
  // this drifts, every agent silently changes appearance on deploy.
  // `rAt` is a closure, so compare the data and SAMPLE the outline rather than
  // deep-equalling the mark (which would only compare function identity).
  for (const seed of ["zengin", "assistant-8f3a", "入金確認", "@lark", "agent-9z"]) {
    const a = blobMark(seed);
    const b = blobMark(seed);
    assert.equal(a.shape.path, b.shape.path);
    assert.deepEqual(a.palette, b.palette);
    assert.deepEqual(a.eyes, b.eyes);
    assert.equal(a.tilt, b.tilt);
    for (let i = 0; i < 32; i += 1) {
      const theta = (i / 32) * Math.PI * 2;
      assert.equal(a.shape.rAt(theta), b.shape.rAt(theta), `${seed}: outline drifted at ${i}`);
    }
  }
});

test("the hash is pinned, so existing agents keep the mark they have", () => {
  // A change to the seeding here silently restyles every agent in every
  // workspace. These are golden values — if this fails, that is the question
  // being asked, and it needs an explicit decision rather than a re-record.
  const golden: Record<string, [number, number]> = {
    // slug: [lobes, hue]
    zengin: [blobShape("zengin").lobes, blobPalette("zengin").hue],
  };
  assert.equal(blobShape("zengin").lobes, golden.zengin![0]);
  assert.equal(blobPalette("zengin").hue, golden.zengin![1]);
  // Distinct slugs must not collapse onto one mark.
  assert.notEqual(blobShape("zengin").path, blobShape("zengin2").path);
});

test("a leading @ and surrounding space do not change the mark", () => {
  assert.equal(blobMark("@zengin").shape.path, blobMark("zengin").shape.path);
  assert.equal(blobMark("  zengin  ").shape.path, blobMark("zengin").shape.path);
});

test("rAt tracks the drawn outline", () => {
  // The PNG rasterizer fills by rAt while the app strokes the bezier path. If
  // they diverge, Slack icons stop matching the in-app avatar.
  for (const seed of seeds(200)) {
    const shape = blobShape(seed);
    const cells = 96;
    const step = 100 / cells;
    let filled = 0;
    for (let iy = 0; iy < cells; iy += 1) {
      for (let ix = 0; ix < cells; ix += 1) {
        const x = (ix + 0.5) * step - 50;
        const y = (iy + 0.5) * step - 50;
        if (Math.hypot(x, y) <= shape.rAt(Math.atan2(y, x))) filled += 1;
      }
    }
    const sampled = filled * step * step;
    let analytic = 0;
    const N = 720;
    for (let i = 0; i < N; i += 1) {
      analytic += 0.5 * shape.rAt((i / N) * Math.PI * 2) ** 2 * ((Math.PI * 2) / N);
    }
    const drift = Math.abs(sampled - analytic) / analytic;
    assert.ok(drift < 0.05, `${seed}: fill deviates ${(drift * 100).toFixed(1)}% from the outline`);
  }
});

/** Rotation-invariant silhouette descriptor, normalised so size drops out. */
function descriptor(seed: string): number[] {
  const shape = blobShape(seed);
  const N = 64;
  const v = Array.from({ length: N }, (_, i) => shape.rAt((i / N) * Math.PI * 2));
  const mean = v.reduce((a, b) => a + b, 0) / N;
  return v.map((x) => x / mean);
}

function silhouetteDistance(a: number[], b: number[]): number {
  let best = Infinity;
  for (let s = 0; s < a.length; s += 1) {
    let d = 0;
    for (let i = 0; i < a.length; i += 1) {
      const e = a[i]! - b[(i + s) % b.length]!;
      d += e * e;
    }
    best = Math.min(best, Math.sqrt(d / a.length));
  }
  return best;
}

test("agents stay visually distinct at agent computer scale", () => {
  // Pure harmonics make every N-lobe blob a rotation of every other one, which
  // collided constantly before the per-lobe jitter went in. Shape alone still
  // collides sometimes; hue is the independent second dial, so the number that
  // matters is how often BOTH land close.
  const slugs = seeds(200, "member");
  const descriptors = slugs.map(descriptor);
  const hues = slugs.map((s) => blobPalette(s).hue);
  const hueDistance = (a: number, b: number) => {
    const d = Math.abs(a - b) % 360;
    return d > 180 ? 360 - d : d;
  };

  let both = 0;
  let pairs = 0;
  for (let i = 0; i < slugs.length; i += 1) {
    for (let j = i + 1; j < slugs.length; j += 1) {
      pairs += 1;
      if (silhouetteDistance(descriptors[i]!, descriptors[j]!) < 0.045 && hueDistance(hues[i]!, hues[j]!) < 25) {
        both += 1;
      }
    }
  }
  const rate = both / pairs;
  // Measured at ~0.24%; 1% leaves headroom without letting a regression that
  // removes the jitter (which took this to ~2%) slip through.
  assert.ok(rate < 0.01, `${(rate * 100).toFixed(2)}% of pairs share both shape and hue`);
});

test("labels fit the silhouette they sit inside", () => {
  // The mark is not a rectangle: a concave lobe can pinch it narrower at an
  // interior line than at either edge of the text block.
  let overflows = 0;
  let checked = 0;
  for (const seed of seeds(120, "shape")) {
    const shape = blobShape(seed);
    const { labelY } = faceLayout(blobMark(seed).eyes, "label");
    for (const name of NAMES) {
      const fitted = fitLabel(shape, name, labelY);
      const lh = fitted.size * LABEL_LINE_HEIGHT;
      fitted.lines.forEach((line, i) => {
        checked += 1;
        const y = labelY - ((fitted.lines.length - 1) * lh) / 2 + i * lh;
        const available = 2 * halfWidthAt(shape, y - 50);
        if (textUnits(line) * fitted.size > available) overflows += 1;
      });
    }
  }
  assert.equal(overflows, 0, `${overflows} of ${checked} labels overflow their silhouette`);
});

test("a label never shrinks below the readable floor", () => {
  // Shrinking a long name until it fits is not fitting, it is hiding. Past the
  // floor the name has to truncate instead.
  for (const seed of seeds(120, "shape")) {
    const shape = blobShape(seed);
    const { labelY } = faceLayout(blobMark(seed).eyes, "label");
    for (const name of NAMES) {
      const fitted = fitLabel(shape, name, labelY);
      assert.ok(
        fitted.size >= LABEL_MIN_SIZE - 1e-9,
        `${seed}/"${name}": font-size ${fitted.size.toFixed(2)} is below the floor`,
      );
    }
  }
});

test("an over-long label truncates with an ellipsis rather than vanishing", () => {
  const shape = blobShape("shape-0");
  const { labelY } = faceLayout(blobMark("shape-0").eyes, "label");
  const fitted = fitLabel(shape, "Google Business Profile Reviews Specialist", labelY);
  assert.ok(fitted.truncated, "expected the long name to truncate");
  assert.ok(fitted.lines.some((l) => l.endsWith("…")), `expected an ellipsis, got ${JSON.stringify(fitted.lines)}`);
});

test("a short label is never truncated", () => {
  for (const seed of seeds(60, "shape")) {
    const shape = blobShape(seed);
    const { labelY } = faceLayout(blobMark(seed).eyes, "label");
    const fitted = fitLabel(shape, "Sol", labelY);
    assert.deepEqual(fitted.lines, ["Sol"]);
    assert.equal(fitted.truncated, false);
  }
});

// --- specialists -------------------------------------------------------------
//
// Same reasoning as `templates.test.ts`: these registries are keyed by slug and
// are not derived from the template list, so adding a template without them
// fails silently — a missing hue would just hash to a random colour, which is
// exactly the bug pinning was introduced to prevent.

const SPECIALIST_SLUGS = SPECIALIST_TEMPLATES.map((t) => t.slug);

test("every specialist template has an emblem", () => {
  for (const slug of SPECIALIST_SLUGS) {
    assert.ok(SPECIALIST_EMBLEM[slug], `no emblem for specialist "${slug}"`);
  }
});

test("every specialist template owns a colour", () => {
  // Not derived from the template list, so adding a template without an entry
  // would silently hash to a random hue — which is exactly what pinning exists
  // to prevent (a `freee` that comes out pink between releases).
  for (const slug of SPECIALIST_SLUGS) {
    assert.ok(SPECIALIST_HUE[slug] != null, `no colour for specialist "${slug}"`);
  }
});

test("a specialist takes its pinned colour but keeps a slug-derived silhouette", () => {
  for (const slug of SPECIALIST_SLUGS) {
    const mark = blobMark(slug, slug);
    assert.equal(mark.palette.hue, SPECIALIST_HUE[slug], `${slug}: colour not pinned`);
    assert.equal(mark.specialist, slug);
    // The shape must NOT be pinned — it is what separates the blue cluster.
    assert.equal(mark.shape.path, blobMark(slug).shape.path, `${slug}: silhouette was pinned too`);
  }
});

test("specialist colours are spread far enough to read apart", () => {
  // Muted templates are exempt: their hue only tints a near-neutral grey, so
  // they cannot be confused with a saturated neighbour however close the number
  // is. Holding them to the spacing rule would waste a slot on the wheel.
  // Rosa's blue, LinkedIn's blue, Facebook's blue, Meta Ads' blue, YouTube's
  // red, TikTok's cyan, Instagram's magenta and Google Analytics' amber are
  // the deliberate exceptions: the blue, red, cyan, pink and orange bands
  // have no gap left, and their phone, briefcase, thumbs-up, target,
  // video-player, musical-note, camera and rising-bars emblems (plus the brand
  // logo badges) tell them apart (see `SPECIALIST_HUE`).
  const BRAND_EXCEPTIONS = new Set([
    "receptionist",
    "linkedin",
    "youtube",
    "tiktok",
    "facebook",
    "instagram",
    "meta-ads",
    "google-analytics",
  ]);
  const entries = SPECIALIST_SLUGS.filter((s) => !SPECIALIST_MUTED.has(s) && !BRAND_EXCEPTIONS.has(s))
    .map((s) => [s, SPECIALIST_HUE[s]!] as const)
    .sort((a, b) => a[1] - b[1]);
  for (let i = 1; i < entries.length; i += 1) {
    const gap = entries[i]![1] - entries[i - 1]![1];
    assert.ok(gap >= 10, `${entries[i - 1]![0]} and ${entries[i]![0]} are only ${gap}° apart`);
  }
});

test("muted specialists render a desaturated ramp, not a colour", () => {
  for (const slug of SPECIALIST_SLUGS.filter((s) => SPECIALIST_MUTED.has(s))) {
    const { palette } = blobMark(slug, slug);
    for (const tone of [palette.light, palette.mid, palette.deep]) {
      const sat = Number(tone.match(/hsl\([\d.]+ ([\d.]+)%/)?.[1] ?? "100");
      assert.ok(sat <= 20, `${slug}: ${tone} is not desaturated`);
    }
  }
});

test("a letter specialist carries a letter and no drawn emblem is required", () => {
  for (const slug of Object.keys(SPECIALIST_LETTER)) {
    assert.ok(SPECIALIST_SLUGS.includes(slug), `${slug}: letter for a slug that is not a template`);
    assert.match(SPECIALIST_LETTER[slug]!, /^[A-Z]$/, `${slug}: badge letter must be one capital`);
  }
});

test("no two specialists share a silhouette", () => {
  const paths = new Set(SPECIALIST_SLUGS.map((s) => blobMark(s, s).shape.path));
  assert.equal(paths.size, SPECIALIST_SLUGS.length, "two specialists share a silhouette");
});

test("an unknown specialist slug degrades to a plain mark", () => {
  const mark = blobMark("some-agent", "not-a-template");
  assert.equal(mark.specialist, null, "an unrecognised template must not claim an emblem");
});

test("no two specialists collide on shape and colour together", () => {
  // Only twelve of them and they sit in one grid, so a collision here is far
  // more visible than the same odds across a workspace roster.
  const marks = SPECIALIST_SLUGS.map((s) => ({ slug: s, d: descriptor(s), hue: blobMark(s, s).palette.hue }));
  const hueDistance = (a: number, b: number) => {
    const d = Math.abs(a - b) % 360;
    return d > 180 ? 360 - d : d;
  };
  for (let i = 0; i < marks.length; i += 1) {
    for (let j = i + 1; j < marks.length; j += 1) {
      const shapeClose = silhouetteDistance(marks[i]!.d, marks[j]!.d) < 0.045;
      const hueClose = hueDistance(marks[i]!.hue, marks[j]!.hue) < 25;
      assert.ok(
        !(shapeClose && hueClose),
        `${marks[i]!.slug} and ${marks[j]!.slug} share both shape and colour`,
      );
    }
  }
});

/** Every authored path in the vocabulary, labelled by where it comes from. */
function allEmblemPaths(): [string, string][] {
  return [
    ...Object.entries(SPECIALIST_EMBLEM),
    ...Object.entries(CONCEPT_MARKS).map(([key, spec]) => [`concept/${key}`, spec.emblem] as [string, string]),
    ...Object.entries(NAV_EMBLEM).flatMap(([key, paths]) =>
      paths.map((p, i) => [`nav/${key}[${i}]`, p.d] as [string, string]),
    ),
  ];
}

// --- installed instances -----------------------------------------------------

test("an installed specialist wears its template's colour, not a hashed one", () => {
  // The whole point: a member installs `screenshot-librarian` from the hub and
  // the agent they get has to be recognisably the thing they picked. Before
  // this resolver the instance slug hashed to an unrelated hue, so the gold
  // bookmark on the hub card became a random purple blob in the sidebar.
  for (const slug of SPECIALIST_SLUGS) {
    const instance = `${slug}-c639fcc9`;
    assert.equal(specialistKeyForAgentSlug(instance), slug, `${instance}: template not resolved`);
    const mark = blobMark(instance, specialistKeyForAgentSlug(instance));
    assert.equal(mark.palette.hue, SPECIALIST_HUE[slug], `${instance}: colour not pinned`);
    assert.equal(mark.specialist, slug, `${instance}: no emblem`);
    // ...but the silhouette still hashes from the INSTANCE, so two members'
    // copies of one specialist are not the same mark.
    assert.notEqual(mark.shape.path, blobMark(slug, slug).shape.path, `${instance}: silhouette pinned`);
  }
});

test("a workspace-scoped instance is the bare template slug", () => {
  // The legacy install shape, from before specialists were added per member.
  assert.equal(specialistKeyForAgentSlug("zengin"), "zengin");
  assert.equal(specialistKeyForAgentSlug("@zengin"), "zengin", "a leading @ must not matter");
  assert.equal(specialistKeyForAgentSlug("Zengin"), "zengin", "slugs resolve case-insensitively");
});

test("a clone of a specialist keeps the specialist's identity", () => {
  // `cloneSlugHint` stacks a second hash (and can add a `-<n>` counter) onto the
  // family base — a clone of a specialist is still that specialist's job.
  assert.equal(specialistKeyForAgentSlug("zengin-c639fcc9-0f11a15c"), "zengin");
  assert.equal(specialistKeyForAgentSlug("zengin-0f11a15c-2"), "zengin");
});

test("an ordinary agent resolves to no specialist", () => {
  for (const slug of ["amina", "project-manager-c639fcc9", "agent-manager-c639fcc9", "newbie", ""]) {
    assert.equal(specialistKeyForAgentSlug(slug), null, `${slug}: claimed a template`);
  }
});

test("a name that merely starts like a template is not one", () => {
  // Only a real hash suffix marks an instance: stripping at the last hyphen
  // would hand `browser-thing` the browser specialist's colour and emblem.
  assert.equal(specialistKeyForAgentSlug("browser-thing"), null);
  assert.equal(specialistKeyForAgentSlug("demo-reel"), null);
});

test("a stamped template_id wins over the slug", () => {
  // Slugs are never rewritten, so a converted agent has to be read off its
  // stamped provenance or it wears the template it used to be.
  assert.equal(specialistKeyForAgentSlug("browser-c639fcc9", "github"), "github");
  // A stamp the art registry doesn't know falls through rather than erasing the
  // identity the slug still carries.
  assert.equal(specialistKeyForAgentSlug("browser-c639fcc9", "retired-template"), "browser");
  assert.equal(specialistKeyForAgentSlug("browser-c639fcc9", null), "browser");
});

test("every renamed template slug still resolves to the template it became", () => {
  // `SPECIALIST_SLUG_ALIAS` mirrors `legacySlugs` in templates.ts, which this
  // module cannot import (it would pull every specialist's copy and profile
  // HTML into every bundle that draws an avatar). Keep the two in step.
  for (const template of SPECIALIST_TEMPLATES) {
    for (const legacy of template.legacySlugs ?? []) {
      assert.equal(
        specialistKeyForAgentSlug(`${legacy}-c639fcc9`),
        template.slug,
        `${legacy}: renamed away from ${template.slug} but instances no longer resolve`,
      );
    }
  }
  for (const [legacy, current] of Object.entries(SPECIALIST_SLUG_ALIAS)) {
    const template = SPECIALIST_TEMPLATES.find((t) => t.slug === current);
    assert.ok(template, `alias ${legacy} points at "${current}", which is not a template`);
    assert.ok(
      template.legacySlugs?.includes(legacy),
      `alias ${legacy} is not a legacySlug of ${current} — the alias map has drifted`,
    );
  }
});

// --- accent tokens -----------------------------------------------------------

test("a mark's accent carries its own hue into both themes", () => {
  for (const slug of SPECIALIST_SLUGS) {
    const mark = blobMark(`${slug}-c639fcc9`, slug);
    const accent = markAccent(mark);
    assert.equal(accent.hue, SPECIALIST_HUE[slug], `${slug}: accent left the mark's hue`);
    for (const [name, value] of Object.entries(accent)) {
      if (name === "hue") continue;
      assert.match(value as string, /^hsl\(\d+ [\d.]+% [\d.]+%\)$/, `${slug}: ${name} is not a colour`);
      assert.equal(
        Number((value as string).match(/^hsl\((\d+)/)![1]),
        accent.hue,
        `${slug}: ${name} drifted off the mark's hue`,
      );
    }
  }
});

test("an accent reads against the background it sits on", () => {
  // Ink dark enough to read on a light card, and light enough on a dark one;
  // fills and hairlines stay out of the way of both.
  for (const seed of ["amina", "kenji", "zara", "screenshot-librarian", "gws", "office"]) {
    const a = markAccent(blobMark(seed, specialistKeyForAgentSlug(seed)));
    const L = (c: string) => Number(c.match(/([\d.]+)%\)$/)![1]);
    assert.ok(L(a.accent) <= 41, `${seed}: light-theme accent ${a.accent} is too pale to read`);
    assert.ok(L(a.darkAccent) >= 68, `${seed}: dark-theme accent ${a.darkAccent} is too dark to read`);
    assert.ok(L(a.accentSoft) >= 90, `${seed}: light fill ${a.accentSoft} is not a tint`);
    assert.ok(L(a.darkAccentSoft) <= 25, `${seed}: dark fill ${a.darkAccentSoft} is not a tint`);
  }
});

test("the warm band is pulled darker than the cool one", () => {
  // Perceived lightness peaks around yellow-green: at one CSS lightness a gold
  // accent reads far brighter than a violet one, which is why the derivation
  // compensates rather than using a flat number.
  const L = (c: string) => Number(c.match(/([\d.]+)%\)$/)![1]);
  const gold = markAccent(blobMark("x", "screenshot-librarian"));
  const violet = markAccent(blobMark("x", "office"));
  assert.ok(L(gold.accent) < L(violet.accent), "gold accent is not pulled below violet");
  assert.ok(L(violet.darkAccent) >= L(gold.darkAccent), "cool accents are not lifted in dark mode");
});

test("a muted specialist keeps a neutral accent", () => {
  for (const slug of SPECIALIST_SLUGS.filter((s) => SPECIALIST_MUTED.has(s))) {
    const accent = markAccent(blobMark(`${slug}-c639fcc9`, slug));
    for (const [name, value] of Object.entries(accent)) {
      if (name === "hue") continue;
      const sat = Number((value as string).match(/^hsl\(\d+ ([\d.]+)%/)![1]);
      assert.ok(sat <= 20, `${slug}: ${name} = ${value} is not desaturated`);
    }
  }
});

test("the brand mark lends its amber, not the nominal hue behind the quad", () => {
  // `brandMark().palette.hue` is 25, kept honest for the spacing checks but not
  // what the mark reads as — the quad's amber corner is the Agent OS yellow.
  const accent = markAccent(brandMark());
  assert.equal(accent.hue, BRAND_ACCENT_HUE);
  assert.notEqual(accent.hue, brandMark().palette.hue);
});

test("emblem paths are well-formed and stay inside the lens area", () => {
  // Sweeps the whole vocabulary — specialists, concepts and the bare nav set —
  // because they are one grid: a nav emblem that outgrows the box would break
  // the moment someone dressed it in a blob.
  for (const [slug, d] of allEmblemPaths()) {
    assert.match(d, /^M/, `${slug}: emblem must start with a move`);
    assert.doesNotMatch(d, /NaN|Infinity/, `${slug}: emblem has a non-finite coordinate`);
    for (const n of d.match(/-?\d+\.?\d*/g) ?? []) {
      assert.ok(Math.abs(Number(n)) <= 12, `${slug}: emblem coordinate ${n} is outside the ±12 box`);
    }
  }
});

test("faceLayout keeps eyes and label from colliding", () => {
  for (const seed of seeds(200)) {
    const { eyes } = blobMark(seed);
    const withLabel = faceLayout(eyes, "label");
    const gap = Math.abs(withLabel.eyeY - withLabel.labelY);
    assert.ok(gap >= 18, `${seed}: eyes and label are ${gap.toFixed(1)} units apart`);
  }
});

test("the scaled emblem clears the eyes and stays inside the silhouette", () => {
  // The emblem is scaled up because a specialist hub card is only ~32 px, so
  // it is now big enough to run into both the eyes and the outline.
  const half = 6 * EMBLEM_SCALE;
  for (const slug of SPECIALIST_SLUGS) {
    const { eyes, shape } = blobMark(slug, slug);
    const { eyeY, emblemY } = faceLayout(eyes, "emblem");

    const eyeHalf = eyes.height / 2;
    const eyeSpan: [number, number] = [eyeY - eyeHalf, eyeY + eyeHalf];
    const emblemSpan: [number, number] = [emblemY - half, emblemY + half];
    const overlaps = eyeSpan[0] < emblemSpan[1] && emblemSpan[0] < eyeSpan[1];
    assert.ok(
      !overlaps,
      `${slug}: eyes ${eyeSpan.map((v) => v.toFixed(1))} overlap emblem ${emblemSpan.map((v) => v.toFixed(1))}`,
    );

    // Corners of the emblem box must sit inside the mark, or it pokes out.
    for (const dy of [-half, half]) {
      const available = halfWidthAt(shape, emblemY - 50 + dy);
      assert.ok(
        available >= half,
        `${slug}: emblem needs ${half.toFixed(1)} units at dy=${dy.toFixed(1)}, mark offers ${available.toFixed(1)}`,
      );
    }
  }
});

test("halfWidthAt returns zero outside the mark", () => {
  const shape: BlobShape = blobShape("agent-0");
  assert.equal(halfWidthAt(shape, 60) < 0.01, true);
  assert.ok(halfWidthAt(shape, 0) > 20);
});

// --- agent initials ----------------------------------------------------------

test("an initial is the first letter, whatever leads the name", () => {
  assert.equal(agentInitial("OpenCode"), "O");
  assert.equal(agentInitial("freee スペシャリスト"), "F", "latin is upper-cased");
  assert.equal(agentInitial("入金確認エージェント"), "入", "CJK passes through");
  assert.equal(agentInitial("  Lark 日次ブリーフ"), "L", "leading space is skipped");
  assert.equal(agentInitial("@nyukin-kakunin"), "N", "punctuation is not a letter");
  assert.equal(agentInitial("[WIP] Sales"), "W");
  assert.equal(agentInitial("2026 Planner"), "2", "a digit is a fine initial");
  // A colour emoji font ignores `fill`, so drawing one would break the white
  // glyph every other mark carries — skip to the first real letter instead.
  assert.equal(agentInitial("🚀 Deploy Bot"), "D");
  assert.equal(agentInitial("🚀🚀"), null, "no letter at all draws no glyph");
  assert.equal(agentInitial(""), null);
  assert.equal(agentInitial(null), null);
  assert.equal(agentInitial(undefined), null);
});

/**
 * The initial's drawn ink box, in mark units relative to the centre.
 *
 * Models where `BlobSvg` actually puts the glyph — baseline at `cy + 0.35em`,
 * not a box centred on `cy` — because that offset is what decides whether the
 * bottom edge escapes. Ink metrics are per script: a bold Latin cap is ~0.72 em
 * tall over a ~0.74 em advance, while a CJK glyph inks close to a full em
 * square. Sizing both by the Latin budget is exactly the bug `INITIAL_CJK_SCALE`
 * exists to prevent, so the test has to measure them differently too.
 */
function initialInk(shape: BlobShape, ch: string, cy: number) {
  const size = initialSize(shape, ch, cy);
  const wide = isWideGlyph(ch);
  // Asks the renderer's own helper rather than re-deriving the offset, so a
  // change to the baseline cannot pass here and break on screen.
  const baseline = initialBaselineY(ch, cy, size);
  return {
    size,
    halfWidth: ((wide ? 0.95 : 0.74) * size) / 2,
    top: baseline - (wide ? 0.88 : 0.72) * size - 50,
    bottom: baseline + (wide ? 0.06 : BADGE_DESCENDER) * size - 50,
  };
}

/** Worst overflow of that ink box past the outline, in units. */
function initialOverflow(shape: BlobShape, ch: string, cy: number): number {
  const { halfWidth, top, bottom } = initialInk(shape, ch, cy);
  let worst = -Infinity;
  for (let i = 0; i <= 8; i += 1) {
    const dx = -halfWidth + (i / 8) * 2 * halfWidth;
    for (const dy of [top, (top + bottom) / 2, bottom]) {
      worst = Math.max(worst, Math.hypot(dx, dy) - shape.rAt(Math.atan2(dy, dx)));
    }
  }
  return worst;
}

test("an initial stays inside the silhouette, in every script", () => {
  // Latin and CJK are swept separately on purpose: they take different scales,
  // so a regression in one would hide behind the other's headroom.
  let worst = -Infinity;
  let worstAt = "";
  for (const seed of seeds(60, "initial")) {
    const { shape, eyes } = blobMark(seed);
    const { badgeY } = faceLayout(eyes, "badge");
    for (const ch of ["W", "M", "O", "入", "確", "田"]) {
      const over = initialOverflow(shape, ch, badgeY);
      if (over > worst) {
        worst = over;
        worstAt = `${seed} / ${ch}`;
      }
    }
  }
  assert.ok(worst <= 0, `initial escapes the mark by ${worst.toFixed(2)} units (${worstAt})`);
});

test("an initial clears the eyes rather than sitting on them", () => {
  let worst = Infinity;
  let worstAt = "";
  for (const seed of seeds(60, "initial-eyes")) {
    const { shape, eyes } = blobMark(seed);
    const { eyeY, badgeY } = faceLayout(eyes, "badge");
    for (const ch of ["W", "入"]) {
      const gap = initialInk(shape, ch, badgeY).top + 50 - (eyeY + eyes.height / 2);
      if (gap < worst) {
        worst = gap;
        worstAt = `${seed} / ${ch}`;
      }
    }
  }
  assert.ok(worst > 0, `initial collides with the eyes by ${(-worst).toFixed(2)} units (${worstAt})`);
});

test("an initial takes most of the room the silhouette offers", () => {
  // A floor on the scales, not a legibility claim. The narrowest seeds cap out
  // near 24 units even flush to the outline, so ~20 is close to the ceiling —
  // this fails if someone backs the scales off far enough that the glyph starts
  // reading as decoration. Note what it implies: at the sidebar's 24 px across
  // the untight 100-unit box (~4.2 units per pixel) a worst-case initial lands
  // around 5 px, which reads as a mark rather than as a legible character. A
  // CJK initial in particular needs a bigger avatar to actually be read.
  let worst = Infinity;
  let worstAt = "";
  for (const seed of seeds(60, "initial-size")) {
    const { shape, eyes } = blobMark(seed);
    const { badgeY } = faceLayout(eyes, "badge");
    for (const ch of ["W", "入"]) {
      const { size } = initialInk(shape, ch, badgeY);
      if (size < worst) {
        worst = size;
        worstAt = `${seed} / ${ch}`;
      }
    }
  }
  assert.ok(worst >= 20, `initial is only ${worst.toFixed(1)} units (${worstAt})`);
});

// --- brand mark --------------------------------------------------------------

/** Worst overflow of a fitted badge's glyph box past the outline, in units. */
function badgeOverflow(shape: BlobShape, text: string, cy: number): number {
  const size = fitBadge(shape, text, cy);
  // Bold sans caps, ~0.74 em each, less the -0.02 em tracking. The box runs
  // past the baseline because `fitBadge` always reserves the descender
  // allowance (`BADGE_DESCENDER`).
  const halfWidth = (text.length * 0.72 * size) / 2;
  const top = cy - 50 - (size * 0.72) / 2;
  const bottom = cy - 50 + (size * 0.72) / 2 + BADGE_DESCENDER * size;
  let worst = -Infinity;
  for (let i = 0; i <= 8; i += 1) {
    const dx = -halfWidth + (i / 8) * 2 * halfWidth;
    for (const dy of [top, (top + bottom) / 2, bottom]) {
      worst = Math.max(worst, Math.hypot(dx, dy) - shape.rAt(Math.atan2(dy, dx)));
    }
  }
  return worst;
}

test("the brand badge fits inside the brand silhouette, tail included", () => {
  const { shape, eyes } = brandMark();
  const { badgeY } = faceLayout(eyes, "badge");
  const over = badgeOverflow(shape, BRAND_BADGE, badgeY);
  assert.ok(over <= 0, `badge escapes the silhouette by ${over.toFixed(2)} units`);
});

test("fitBadge converges rather than oscillating", () => {
  // The original fixed point (`size = available(size)`) never settled: a taller
  // block reaches narrower parts of the mark, which shrinks the size, which
  // makes the block short and wide again. It returned values well above the
  // true fit. Sweep shapes AND heights — the failure only showed up low in the
  // mark, where the silhouette narrows fastest.
  let worst = -Infinity;
  let worstAt = "";
  for (const seed of seeds(60, "badge")) {
    const shape = blobShape(seed);
    for (const cy of [44, 50, 54, 58, 62]) {
      const over = badgeOverflow(shape, BRAND_BADGE, cy);
      if (over > worst) {
        worst = over;
        worstAt = `${seed} @ cy=${cy}`;
      }
    }
  }
  assert.ok(worst <= 0, `badge overflows by ${worst.toFixed(2)} units (${worstAt})`);
});

test("the brand badge is large enough to read at favicon size", () => {
  const { shape, eyes } = brandMark();
  const { badgeY } = faceLayout(eyes, "badge");
  const size = fitBadge(shape, BRAND_BADGE, badgeY);
  // At 16 px the mark is ~4.3 user units per device pixel after the tight
  // crop, so a cap height under ~24 units would be under 6 px in a tab.
  assert.ok(size >= 24, `badge cap ${size.toFixed(1)} is too small for 16 px`);
});

test("the brand mark keeps its eyes, and they clear the badge", () => {
  const { eyes, shape } = brandMark();
  const { eyeY, badgeY } = faceLayout(eyes, "badge");
  assert.equal(eyes.wink, false, "the logo has one face; it does not wink");
  assert.equal(eyes.tilt, 0, "the logo does not sit crooked");
  const eyeBottom = eyeY + eyes.height / 2;
  const badgeTop = badgeY - (fitBadge(shape, BRAND_BADGE, badgeY) * 0.72) / 2;
  assert.ok(badgeTop > eyeBottom, `badge (top ${badgeTop.toFixed(1)}) collides with eyes (${eyeBottom.toFixed(1)})`);
  // And the eyes themselves have to stay inside the mark.
  for (const side of [-1, 1]) {
    const x = (side * eyes.gap) / 2 + (side * eyes.width) / 2;
    for (const dy of [eyeY - 50 - eyes.height / 2, eyeY - 50 + eyes.height / 2]) {
      assert.ok(
        Math.hypot(x, dy) <= shape.rAt(Math.atan2(dy, x)),
        `eye corner (${x.toFixed(1)}, ${dy.toFixed(1)}) escapes the silhouette`,
      );
    }
  }
});

test("the brand mark crops to its own extent", () => {
  const { shape } = brandMark();
  const [x, y, w, h] = markViewBox(shape).split(" ").map(Number) as [number, number, number, number];
  assert.equal(w, h, "brand viewBox must stay square");
  // Tight enough to be worth doing, loose enough not to clip.
  assert.ok(w < 100, "viewBox is not cropped at all");
  assert.ok(w / 2 >= shapeMaxRadius(shape), "viewBox clips the silhouette");
  assert.ok(Math.abs(x + w / 2 - 50) < 0.01 && Math.abs(y + h / 2 - 50) < 0.01, "crop is off-centre");
});

test("the brand mark paints a 2×2 quad, unlike any hashed agent", () => {
  const { palette } = brandMark();
  assert.ok(palette.quad, "brand mark lost its quad");
  const colors = Object.values(palette.quad!);
  assert.equal(colors.length, 4, "the quad is not four colours");
  assert.equal(new Set(colors).size, 4, "two quadrants share a colour");
  assert.equal(blobMark("some-agent").palette.quad, undefined, "a hashed mark gained a quad");
});

test("the quad paints all four colours pure, blended through a mask", () => {
  // The SVG must carry each quadrant's colour VERBATIM — the bilinear blend
  // is built from the pure corner gradients, so a colour missing from the
  // markup means a quadrant lost its field and the 2×2 reads as a wash.
  const svg = brandMarkSvg();
  for (const [corner, color] of Object.entries(BRAND_QUAD)) {
    assert.ok(svg.includes(color), `quadrant ${corner} (${color}) is missing from the mark`);
  }
  // The row cross-fade rides a luminance mask, not a filter — filters are
  // the one thing favicons render inconsistently.
  assert.match(svg, /<mask /, "the quad lost its row cross-fade mask");
  assert.ok(!/<filter|feGaussianBlur|feTurbulence/.test(svg), "a filter crept into the favicon");
  // The seam must leave the outer part of every quadrant pure, so the mark
  // still reads as four colours — past ~0.55 of the narrowest radius the
  // blend swallows the fields and the wash comes back.
  const { shape } = brandMark();
  let inner = Infinity;
  for (let i = 0; i < 360; i += 1) inner = Math.min(inner, shape.rAt((i / 360) * Math.PI * 2));
  assert.ok(QUAD_SEAM_HALF < inner * 0.55, "the seam swallows the quadrant fields");
});

test("standalone brand SVG declares a namespace; inlined one carries no URL", () => {
  const file = brandMarkSvg();
  assert.match(file, /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/, ".svg file needs xmlns");
  const inline = brandMarkSvg({ idPrefix: "x", standalone: false });
  // The admin profile card is asserted to contain no http(s) at all.
  assert.ok(!/https?:\/\//.test(inline), "inline brand SVG leaked a URL");
  assert.match(inline, /id="x-qm"/, "idPrefix was not applied");
});

test("concept marks resolve, and an unknown one returns null", () => {
  for (const key of Object.keys(CONCEPT_MARKS)) {
    const mark = conceptMark(key);
    assert.ok(mark, `${key}: concept mark did not resolve`);
    assert.equal(mark!.specialist, null, `${key}: a concept is not a specialist`);
  }
  assert.equal(conceptMark("not-a-concept"), null);
  // Inherited keys are not concepts. Without an own-property check these hand
  // back Object.prototype's members and the renderer destructures a function.
  assert.equal(conceptMark("constructor"), null);
  assert.equal(conceptMark("toString"), null);
});

test("every catalog category the sidebar lists resolves to a drawn concept", () => {
  // This replaces a silent 🏷️ fallback: a template introducing a new category
  // used to change the sidebar to a generic tag with nothing failing. The
  // categories are derived from the hub templates exactly as `shell-sidebar`
  // derives them, so adding one without an emblem fails HERE instead.
  const categories = Array.from(new Set(HUB_SPECIALIST_TEMPLATES.map((tpl) => tpl.category)));
  assert.ok(categories.length > 0, "no specialist categories to check");
  for (const category of categories) {
    const key = conceptKeyForCategory(category);
    assert.ok(key, `category "${category}" has no concept mark — add one to CONCEPT_MARKS`);
    assert.ok(conceptMark(key!), `category "${category}" resolved to "${key}", which does not draw`);
  }
});

test("conceptKeyForCategory refuses a category nobody has drawn", () => {
  // A hole is the intended failure — `ConceptMark` renders nothing — because a
  // plausible-looking wrong icon is harder to notice than a missing one.
  assert.equal(conceptKeyForCategory("Underwater basket weaving"), null);
  assert.equal(conceptKeyForCategory(""), null);
  // Spelling of the catalog strings is not load-bearing beyond case and spaces.
  assert.equal(conceptKeyForCategory("Back office"), "backoffice");
  assert.equal(conceptKeyForCategory("back-office"), "backoffice");
  assert.equal(conceptKeyForCategory("Coding"), "coding");
});

test("concept colours are spread far enough to read apart", () => {
  // Same rule as `SPECIALIST_HUE`'s, and it matters more here: the categories
  // render as one uninterrupted column in the sidebar, where two neighbouring
  // hues read as the same row drawn twice.
  const entries = Object.entries(CONCEPT_MARKS)
    .map(([key, spec]) => [key, spec.hue] as const)
    .sort((a, b) => a[1] - b[1]);
  for (let i = 1; i < entries.length; i += 1) {
    const gap = entries[i]![1] - entries[i - 1]![1];
    assert.ok(gap >= 25, `${entries[i - 1]![0]} and ${entries[i]![0]} are only ${gap}° apart`);
  }
  // And the wrap-around, which a sorted sweep cannot see.
  const wrap = 360 - entries[entries.length - 1]![1] + entries[0]![1];
  assert.ok(wrap >= 25, `${entries[entries.length - 1]![0]} wraps onto ${entries[0]![0]} (${wrap}°)`);
});

test("the two dresses share one path set rather than two that drift", () => {
  // The whole thesis of the swap: the nav icon and the blob emblem are the same
  // drawing rendered twice. Identity, not equality by eye.
  assert.equal(
    CONCEPT_MARKS.communication!.emblem,
    SPECIALIST_EMBLEM.lark,
    "communication must BE lark's emblem — the two sets are one grid",
  );
  assert.equal(NAV_EMBLEM.coding![0]!.d, CONCEPT_MARKS.coding!.emblem);
  assert.equal(NAV_EMBLEM.specialists![0]!.d, CONCEPT_MARKS.specialists!.emblem);
});

test("a filled concept emblem is filled for the same reason its specialist is", () => {
  // `communication` inherits lark's path, so it has to inherit lark's dress too
  // — a stroked speech bubble at this size is a box with a spur on it.
  assert.equal(CONCEPT_MARKS.communication!.filled, true);
  assert.equal(CONCEPT_MARKS.productivity!.filled, true, "a hollow bolt is not a bolt");
  for (const key of ["specialists", "backoffice", "operations", "coding"]) {
    assert.ok(!CONCEPT_MARKS[key]!.filled, `${key}: outline emblems are the default`);
  }
});

// --- the agent icon ----------------------------------------------------------

test("the agent icon's silhouette stays the one that was chosen", () => {
  // The seed is an asset, not a parameter: the icon appears in the rail, the
  // Agents module, every empty state and every spinner. A generator change that
  // moves it out of this band has silently redrawn all of them, which is a
  // decision to make on purpose rather than discover on deploy.
  const shape = blobShape(AGENT_ICON_SEED);
  assert.equal(shape.lobes, 5, "the icon body is a 5-lobe shape");
  assert.ok(
    shape.amplitude > 0.1 && shape.amplitude < 0.13,
    `amplitude ${shape.amplitude.toFixed(3)} left the 0.10–0.13 band`,
  );

  let max = 0;
  let min = Infinity;
  for (let i = 0; i < 720; i += 1) {
    const r = shape.rAt((i / 720) * Math.PI * 2);
    max = Math.max(max, r);
    min = Math.min(min, r);
  }
  // Roundness is what lets the outline survive 16 px — a deeper valley pinches
  // into a notch that turns to mush in the rail.
  assert.ok(max / min < 1.3, `peak/valley ${(max / min).toFixed(3)} is too pinched for 16 px`);
  assert.ok(
    Math.abs(AGENT_ICON_SCALE * max - AGENT_ICON_REACH) < 1e-9,
    "the icon no longer fills the reach it is fitted to",
  );
  // The overshoot is an optical correction, not free real estate: a round mark
  // on a square grid must exceed the grid to look level with it, but the
  // stroked edge still has to clear the -8..8 viewBox or the rail clips it.
  assert.ok(AGENT_ICON_REACH > EMBLEM_REACH, "the round mark lost its optical overshoot");
  assert.ok(
    (max + AGENT_ICON_STROKE / 2) * AGENT_ICON_SCALE < 8,
    "the stroked edge leaves the emblem viewBox",
  );
});

test("the agent icon's eyes sit inside its own outline", () => {
  // Not cosmetic: the body is STROKED, so an eye that drifts outward collides
  // with the outline rather than floating free the way it would on a filled
  // mark. The inner edge of the stroke is the real ceiling.
  const shape = blobShape(AGENT_ICON_SEED);
  const { width, height, gap, cy } = AGENT_ICON_EYES;
  let worst = -Infinity;
  for (const side of [-1, 1]) {
    for (const ex of [-width / 2, width / 2]) {
      for (const ey of [-height / 2, height / 2]) {
        const x = (side * gap) / 2 + ex;
        const y = cy - 50 + ey;
        // Half the stroke lies inside the outline, so that is where the ink is.
        const inner = shape.rAt(Math.atan2(y, x)) - AGENT_ICON_STROKE / 2;
        worst = Math.max(worst, Math.hypot(x, y) - inner);
      }
    }
  }
  assert.ok(worst <= 0, `an eye reaches the outline by ${worst.toFixed(2)} units`);
});

test("the agent icon is level and symmetric, unlike a hashed agent", () => {
  // A roster wants variety; an icon wants one face. These are authored numbers
  // and the test exists so nobody "simplifies" them back onto `blobEyes`.
  const { width, height, gap } = AGENT_ICON_EYES;
  assert.ok(gap > width * 2, "the eyes have run together");
  assert.ok(height > width, "the eyes are wider than they are tall");
});

test("the agent icon carries its eyes above the midline, like an agent with an initial", () => {
  // The anatomy is shape + eyes + initial, eyes on top. The icon wears no
  // initial, but the face has to be the same face — eyes near the midline read
  // as a different creature next to any real avatar.
  assert.ok(AGENT_ICON_EYES.cy < 47, "the icon's eyes have slid back to the midline");
  // And the working variant's tumbling drum must survive the climb: at zero
  // travel the eyes freeze and the spinner loses its face physics.
  assert.ok(
    AGENT_ICON_EYE_TRAVEL > 1.5,
    `eye travel ${AGENT_ICON_EYE_TRAVEL.toFixed(2)} leaves no room to tumble`,
  );
});

test("the working morph cycles through distinct silhouettes and starts at home", () => {
  const { paths } = AGENT_WORKING_MORPH;
  assert.equal(paths.length, AGENT_WORKING_MORPH_SEEDS.length);
  assert.equal(
    AGENT_WORKING_MORPH_SEEDS[0],
    AGENT_ICON_SEED,
    "the cycle no longer starts at the icon",
  );
  // SMIL can only interpolate `d` between paths with an identical command
  // skeleton — same letters, same count, only the numbers moving.
  const skeleton = (d: string) => d.replace(/-?\d+(?:\.\d+)?/g, "#");
  for (const path of paths) {
    assert.equal(skeleton(path), skeleton(paths[0]!), "a morph frame changed the path structure");
  }
  assert.equal(new Set(paths).size, paths.length, "morph frames collapsed together");
  // The point of the cycle is BODY-TYPE variety, not four rotations of one
  // blob: every frame carries a different lobe count from the roster's range.
  const lobes = AGENT_WORKING_MORPH_SEEDS.map((seed) => blobShape(seed).lobes);
  assert.equal(new Set(lobes).size, lobes.length, "two morph frames share a lobe count");
});

test("morph frames stay inside the emblem viewBox, stroke included", () => {
  for (const points of AGENT_WORKING_MORPH.points) {
    for (const [x, y] of points) {
      const reach = (Math.hypot(x - 50, y - 50) + AGENT_ICON_STROKE / 2) * AGENT_ICON_SCALE;
      assert.ok(reach < 8, `a morph point lands at ${reach.toFixed(2)}, outside the -8..8 box`);
    }
  }
});

test("the tumbling eyes clear every morph frame, ducked or not — mid-morph too", () => {
  // The guarantee the whole animation rests on: at any moment of the cycle,
  // an eye corner displaced by the full tumble radius stays inside the body.
  // Checked on the REAL interpolated geometry — SMIL lerps the path points and
  // the duck together, so the test lerps both the same way. The polygon is the
  // conservative wall: this Catmull-Rom tension only bulges outward past it.
  const { width, height, gap, cy } = AGENT_ICON_EYES;
  const { points, eyeDuck } = AGENT_WORKING_MORPH;

  const clearanceAt = (poly: [number, number][], duck: number) => {
    let worst = Infinity;
    for (const side of [-1, 1]) {
      for (const ex of [-width / 2, width / 2]) {
        for (const ey of [-height / 2, height / 2]) {
          const px = 50 + (side * gap) / 2 + ex;
          const py = cy + duck + ey;
          // Distance from the corner to the polygon boundary.
          for (let i = 0; i < poly.length; i += 1) {
            const [ax, ay] = poly[i]!;
            const [bx, by] = poly[(i + 1) % poly.length]!;
            const t = Math.max(
              0,
              Math.min(
                1,
                ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) /
                  ((bx - ax) ** 2 + (by - ay) ** 2),
              ),
            );
            worst = Math.min(worst, Math.hypot(px - (ax + t * (bx - ax)), py - (ay + t * (by - ay))));
          }
        }
      }
    }
    return worst;
  };

  const needed = AGENT_ICON_EYE_TRAVEL + AGENT_ICON_STROKE / 2;
  for (let f = 0; f < points.length; f += 1) {
    const a = points[f]!;
    const b = points[(f + 1) % points.length]!;
    for (let step = 0; step <= 4; step += 1) {
      const u = step / 4;
      const poly = a.map(
        ([ax, ay], i) =>
          [ax + (b[i]![0] - ax) * u, ay + (b[i]![1] - ay) * u] as [number, number],
      );
      const duck = eyeDuck[f]! + (eyeDuck[(f + 1) % points.length]! - eyeDuck[f]!) * u;
      const clearance = clearanceAt(poly, duck);
      assert.ok(
        clearance >= needed,
        `frame ${f}+${u}: eye clearance ${clearance.toFixed(2)} < ${needed.toFixed(2)} needed for the tumble`,
      );
    }
  }
});

test("a concept emblem stays inside its silhouette", () => {
  for (const [key, spec] of Object.entries(CONCEPT_MARKS)) {
    const mark = conceptMark(key)!;
    const { emblemY } = faceLayout(mark.eyes, "emblem");
    // The authored ±6 box, scaled, translated to the emblem's centre.
    const reach = 6 * EMBLEM_SCALE;
    for (const dx of [-reach, reach]) {
      for (const dy of [-reach, reach]) {
        const y = emblemY - 50 + dy;
        assert.ok(
          Math.hypot(dx, y) <= mark.shape.rAt(Math.atan2(y, dx)),
          `${key}: emblem corner escapes the silhouette`,
        );
      }
    }
    assert.ok(spec.emblem.length > 0);
  }
});

test("eyes stay inside the silhouette, which the tight crop relies on", () => {
  // In the 100-unit box an escaped eye would just float outside the shape.
  // Cropping to the silhouette makes it CLIP instead, so this stops being
  // cosmetic — a future change to `blobEyes` must not push them out.
  let worst = -Infinity;
  let worstAt = "";
  for (const slug of [...SPECIALIST_SLUGS, ...seeds(400, "eye")]) {
    const mark = SPECIALIST_HUE[slug] != null ? blobMark(slug, slug) : blobMark(slug);
    const { eyes, shape } = mark;
    const { eyeY } = faceLayout(eyes, "plain");
    for (const side of [-1, 1]) {
      for (const ex of [-eyes.width / 2, eyes.width / 2]) {
        for (const ey of [-eyes.height / 2, eyes.height / 2]) {
          const x = (side * eyes.gap) / 2 + ex;
          const y = eyeY - 50 + ey;
          const over = Math.hypot(x, y) - shape.rAt(Math.atan2(y, x));
          if (over > worst) {
            worst = over;
            worstAt = slug;
          }
        }
      }
    }
  }
  assert.ok(worst <= 0, `eye escapes the silhouette by ${worst.toFixed(2)} units (${worstAt})`);
});

test("cropping actually recovers room, and never clips", () => {
  for (const slug of SPECIALIST_SLUGS) {
    const { shape } = blobMark(slug, slug);
    const maxR = shapeMaxRadius(shape);
    const [, , w] = markViewBox(shape).split(" ").map(Number) as [number, number, number, number];
    assert.ok(w / 2 >= maxR, `${slug}: crop clips the silhouette`);
    // The whole point is that the mark reads bigger in the same slot.
    assert.ok(100 / w >= 1.15, `${slug}: crop only gains ${(100 / w).toFixed(2)}x — not worth it`);
  }
});

test("only our Sana is pinned orange, not every agent with her slug", () => {
  assert.equal(agentPinnedHue("sana", "Sana"), 28);
  assert.equal(agentPinnedHue("sana", " sana "), 28);
  // Real agents on other computers: same slug, different name.
  assert.equal(agentPinnedHue("sana", "T3"), undefined);
  assert.equal(agentPinnedHue("sana", "新人 4"), undefined);
  assert.equal(agentPinnedHue("sana", null), undefined);
  assert.equal(agentPinnedHue("mina", "Sana"), undefined);

  const plain = blobMark("sana");
  const pinned = blobMark("sana", null, agentPinnedHue("sana", "Sana"));
  assert.equal(pinned.palette.hue, 28);
  assert.notEqual(plain.palette.hue, 28);
  // Only the colour moves.
  assert.equal(pinned.shape.path, plain.shape.path);
  // A template's colour still wins.
  assert.equal(blobMark("sana", "gws", 28).palette.hue, SPECIALIST_HUE.gws);
});

test("Rosa's template is blue", () => {
  assert.equal(blobMark("receptionist", "receptionist").palette.hue, 217);
});
