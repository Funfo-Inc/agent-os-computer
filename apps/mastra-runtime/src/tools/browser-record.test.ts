import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import {
  buildFocusSegments,
  FOCUS_BINDING,
  FOCUS_LISTENER_SOURCE,
  jpegDimensions,
  planClickRipples,
  renderRippleSprite,
  resampleTimeline,
  rippleFilterChain,
  RIPPLE_DEFAULTS,
  zoomFilterExpressions,
  ZOOM_DEFAULTS,
  type FocusEvent,
  type FocusKind,
} from "./browser-record";

// The zoom plan and its ffmpeg expressions are pure functions on purpose:
// everything here runs without a Chromium, a CDP session, or an ffmpeg binary.

/** Shorthand: most zoom-plan tests don't care what kind of event it was. */
function fe(tMs: number, x: number, y: number, kind: FocusKind = "focus"): FocusEvent {
  return { tMs, x, y, kind };
}

// --- buildFocusSegments ------------------------------------------------------

test("buildFocusSegments: no events → no segments", () => {
  assert.deepEqual(buildFocusSegments([], 10_000), []);
});

test("buildFocusSegments: one click becomes one padded segment", () => {
  const [seg] = buildFocusSegments([fe(5_000, 100, 200, "click")], 20_000);
  assert.ok(seg);
  assert.equal(seg.startMs, 5_000 - ZOOM_DEFAULTS.leadMs);
  assert.equal(seg.endMs, 5_000 + ZOOM_DEFAULTS.holdMs);
  assert.deepEqual(seg.keyframes, [fe(5_000, 100, 200, "click")]);
});

test("buildFocusSegments: padding clamps to the clip bounds", () => {
  const [seg, ...rest] = buildFocusSegments([fe(100, 0, 0)], 1_000);
  assert.ok(seg);
  assert.equal(rest.length, 0);
  assert.equal(seg.startMs, 0);
  assert.equal(seg.endMs, 1_000);
});

test("buildFocusSegments: nearby events merge, distant events split", () => {
  const events: FocusEvent[] = [
    fe(2_000, 10, 10),
    fe(3_000, 20, 20), // 1s gap < mergeGap → same segment
    fe(15_000, 30, 30), // far → its own segment
  ];
  const segs = buildFocusSegments(events, 30_000);
  assert.equal(segs.length, 2);
  assert.equal(segs[0]?.keyframes.length, 2);
  assert.equal(segs[1]?.keyframes.length, 1);
});

test("buildFocusSegments: lead/hold padding overlap folds neighbours together", () => {
  // With the defaults mergeGap (2.5s) exceeds lead+hold (2.3s), so padded
  // windows can't collide — but the fold must hold for any tuning. Shrink the
  // merge gap: 1.2s apart splits the raw groups, yet the 2.3s of padding
  // makes the padded windows overlap, so they must fold into one segment.
  const events: FocusEvent[] = [fe(5_000, 10, 10), fe(6_200, 20, 20)];
  const segs = buildFocusSegments(events, 30_000, { ...ZOOM_DEFAULTS, mergeGapMs: 1_000 });
  assert.equal(segs.length, 1);
  assert.equal(segs[0]?.keyframes.length, 2);
});

test("buildFocusSegments: out-of-range and malformed events are dropped", () => {
  const events: FocusEvent[] = [
    fe(-50, 1, 1),
    fe(99_000, 1, 1),
    fe(Number.NaN, 1, 1),
    fe(1_000, Number.NaN, 1),
  ];
  assert.deepEqual(buildFocusSegments(events, 10_000), []);
});

test("buildFocusSegments: events arrive unsorted, segments come out ordered", () => {
  const events: FocusEvent[] = [fe(20_000, 1, 1), fe(2_000, 2, 2)];
  const segs = buildFocusSegments(events, 40_000);
  assert.equal(segs.length, 2);
  assert.ok(segs[0] && segs[1] && segs[0].startMs < segs[1].startMs);
});

test("buildFocusSegments: segment count is capped", () => {
  const events: FocusEvent[] = [];
  for (let i = 0; i < 40; i++) events.push(fe(i * 10_000, 1, 1));
  const segs = buildFocusSegments(events, 400_000);
  assert.equal(segs.length, ZOOM_DEFAULTS.maxSegments);
});

// --- zoomFilterExpressions ---------------------------------------------------

const FRAME = { width: 2560, height: 1600 };

test("zoomFilterExpressions: no segments → null (encode skips the filter)", () => {
  assert.equal(zoomFilterExpressions([], FRAME, 2), null);
});

test("zoomFilterExpressions: expressions are structurally sane", () => {
  const segs = buildFocusSegments([fe(5_000, 100, 200)], 20_000);
  const e = zoomFilterExpressions(segs, FRAME, 2);
  assert.ok(e);
  for (const expr of [e.z, e.x, e.y]) {
    // Balanced parentheses — an unbalanced expression kills the whole encode.
    let depth = 0;
    for (const ch of expr) {
      if (ch === "(") depth++;
      if (ch === ")") depth--;
      assert.ok(depth >= 0, `unbalanced parens in ${expr}`);
    }
    assert.equal(depth, 0, `unbalanced parens in ${expr}`);
    // Nothing that would break the filtergraph quoting.
    assert.ok(!expr.includes("'"), `single quote in ${expr}`);
    assert.ok(!expr.includes("NaN") && !expr.includes("Infinity"), `bad number in ${expr}`);
  }
  // Zoom is a trapezoid around zoom 1: base term plus the window sum.
  assert.ok(e.z.startsWith("1+0.8*("));
  // Camera x/y clamp the crop inside the frame.
  assert.ok(e.x.includes("iw-iw/zoom"));
  assert.ok(e.y.includes("ih-ih/zoom"));
});

test("zoomFilterExpressions: event coords are scaled and clamped to the frame", () => {
  // CSS-px x=1500 at scale 2 = 3000 > frame width 2560 → clamped to 2560.
  const segs = buildFocusSegments([fe(5_000, 1500, -40)], 20_000);
  const e = zoomFilterExpressions(segs, FRAME, 2);
  assert.ok(e);
  assert.ok(e.x.includes("2560"));
  assert.ok(!e.x.includes("3000"));
  // y=-40 clamps to 0, so the centre-y term for the segment is plain 0.
  assert.ok(e.y.includes("*(0)"));
});

test("zoomFilterExpressions: multi-event segments pan between keyframes", () => {
  const segs = buildFocusSegments(
    [
      fe(2_000, 100, 100),
      fe(3_000, 300, 100), // moves right by 200 CSS px → +400 frame px
    ],
    20_000,
  );
  const e = zoomFilterExpressions(segs, FRAME, 2);
  assert.ok(e);
  assert.ok(e.x.includes("+400*clip("), "pan delta term missing");
  // y did not move → no zero-delta noise term in the y expression.
  assert.ok(!e.y.includes("+0*clip("));
});

test("zoomFilterExpressions: time uses the frame counter, not timestamps", () => {
  const segs = buildFocusSegments([fe(5_000, 1, 1)], 20_000);
  const e = zoomFilterExpressions(segs, FRAME, 2, ZOOM_DEFAULTS, 20);
  assert.ok(e);
  assert.ok(e.z.includes("(in/20)"));
  assert.ok(!e.z.includes("it"));
});

// --- planClickRipples ----------------------------------------------------------

test("planClickRipples: only click events ripple", () => {
  const events: FocusEvent[] = [
    fe(1_000, 10, 20, "click"),
    fe(2_000, 30, 40, "focus"),
    fe(3_000, 50, 60, "input"),
    fe(4_000, 70, 80, "click"),
  ];
  assert.deepEqual(planClickRipples(events, 10_000), [
    { tMs: 1_000, x: 10, y: 20 },
    { tMs: 4_000, x: 70, y: 80 },
  ]);
});

test("planClickRipples: out-of-clip and malformed clicks are dropped", () => {
  const events: FocusEvent[] = [
    fe(-10, 1, 1, "click"),
    fe(99_000, 1, 1, "click"),
    fe(1_000, Number.NaN, 1, "click"),
  ];
  assert.deepEqual(planClickRipples(events, 10_000), []);
});

test("planClickRipples: sorted and capped", () => {
  const events: FocusEvent[] = [];
  for (let i = 40; i > 0; i--) events.push(fe(i * 100, i, i, "click"));
  const ripples = planClickRipples(events, 100_000);
  assert.equal(ripples.length, RIPPLE_DEFAULTS.maxRipples);
  assert.equal(ripples[0]?.tMs, 100);
  const times = ripples.map((r) => r.tMs);
  assert.deepEqual(times, [...times].sort((a, b) => a - b));
});

// --- renderRippleSprite --------------------------------------------------------

test("renderRippleSprite: buffer holds frameCount RGBA frames", () => {
  const size = 40;
  const frames = 6;
  const buf = renderRippleSprite(size, frames);
  assert.equal(buf.length, size * size * 4 * frames);
});

test("renderRippleSprite: ring expands and fades; corners stay transparent", () => {
  const size = 64;
  const frames = 8;
  const buf = renderRippleSprite(size, frames);
  const frameBytes = size * size * 4;
  const alphaAt = (f: number, x: number, y: number) => buf[f * frameBytes + (y * size + x) * 4 + 3] ?? 0;
  // Corners are always outside the ring.
  for (let f = 0; f < frames; f++) {
    assert.equal(alphaAt(f, 0, 0), 0);
    assert.equal(alphaAt(f, size - 1, size - 1), 0);
  }
  // The centre dot marks the click on the first frame, then fades out.
  const c = Math.floor((size - 1) / 2);
  assert.ok(alphaAt(0, c, c) > 100, "first-frame centre dot missing");
  assert.equal(alphaAt(frames - 1, c, c), 0);
  // Somewhere on the mid-frame there is visible ring pixel coverage.
  let visible = 0;
  const mid = Math.floor(frames / 2);
  for (let i = 0; i < size * size; i++) {
    if ((buf[mid * frameBytes + i * 4 + 3] ?? 0) > 32) visible++;
  }
  assert.ok(visible > 50, `mid-frame ring nearly invisible (${visible} px)`);
});

// --- rippleFilterChain -----------------------------------------------------------

test("rippleFilterChain: no ripples → null (encode keeps the single-input path)", () => {
  assert.equal(rippleFilterChain([], FRAME, 2, 144), null);
});

test("rippleFilterChain: one branch per ripple, ending in [rippled]", () => {
  const chain = rippleFilterChain(
    [
      { tMs: 1_000, x: 100, y: 200 },
      { tMs: 2_500, x: 640, y: 400 },
    ],
    FRAME,
    2,
    144,
  );
  assert.ok(chain);
  assert.ok(chain.startsWith("[1:v]split=2[rs0][rs1]"));
  // Sprite is front-padded with transparent frames so overlay never stalls.
  assert.ok(chain.includes("tpad=start_duration=1.000:start_mode=add:color=black@0.0"));
  assert.ok(chain.includes("tpad=start_duration=2.500"));
  // Overlay centres the sprite on the scaled click point: 100*2 - 144/2 = 128.
  assert.ok(chain.includes("overlay=eof_action=pass:x=128:y=328"));
  assert.ok(chain.endsWith("[rippled]"));
  // The base stream runs on after each ripple ends.
  assert.equal((chain.match(/eof_action=pass/g) ?? []).length, 2);
});

test("rippleFilterChain: click coords clamp to the frame before centring", () => {
  // x=1500 CSS at scale 2 → 3000, clamps to 2560; minus half sprite = 2488.
  const chain = rippleFilterChain([{ tMs: 0, x: 1500, y: -40 }], FRAME, 2, 144);
  assert.ok(chain);
  assert.ok(chain.includes("x=2488"));
  assert.ok(chain.includes("y=-72"));
  assert.ok(chain.includes("start_duration=0.000"));
});

// --- resampleTimeline --------------------------------------------------------

test("resampleTimeline: empty input → empty output", () => {
  assert.deepEqual(resampleTimeline([], 20, 5_000), []);
});

test("resampleTimeline: picks the latest frame at or before each tick", () => {
  // Frames at 0ms and 1000ms, 2 fps over 2s → ticks at 0, 500, 1000, 1500.
  assert.deepEqual(resampleTimeline([0, 1_000], 2, 2_000), [0, 0, 1, 1]);
});

test("resampleTimeline: a late first frame backfills the leading gap", () => {
  assert.deepEqual(resampleTimeline([900], 2, 2_000), [0, 0, 0, 0]);
});

test("resampleTimeline: sparse frames duplicate, bursts collapse", () => {
  // A repaint burst between ticks: only the last frame before the next tick
  // survives; a long still stretch repeats one frame.
  const frames = [0, 100, 120, 140, 3_000];
  const out = resampleTimeline(frames, 1, 4_000);
  assert.deepEqual(out, [0, 3, 3, 4]);
});

test("resampleTimeline: always yields at least one output frame", () => {
  assert.deepEqual(resampleTimeline([0], 20, 1), [0]);
});

// --- jpegDimensions ----------------------------------------------------------

/** A structurally minimal JPEG: SOI, APP0 stub, SOF0 with dims, EOI. */
function tinyJpeg(width: number, height: number): Buffer {
  const sof = Buffer.alloc(2 + 2 + 15);
  sof.writeUInt16BE(0xffc0, 0);
  sof.writeUInt16BE(15, 2); // segment length
  sof.writeUInt8(8, 4); // precision
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]), // SOI
    Buffer.from([0xff, 0xe0, 0x00, 0x04, 0x4a, 0x46]), // APP0 stub
    sof,
    Buffer.from([0xff, 0xd9]), // EOI
  ]);
}

test("jpegDimensions: reads width/height from the SOF header", () => {
  assert.deepEqual(jpegDimensions(tinyJpeg(2560, 1600)), { width: 2560, height: 1600 });
});

test("jpegDimensions: rejects non-JPEG bytes", () => {
  assert.equal(jpegDimensions(Buffer.from("not a jpeg at all")), null);
  assert.equal(jpegDimensions(Buffer.alloc(0)), null);
});

test("jpegDimensions: EOI before any SOF → null", () => {
  assert.equal(jpegDimensions(Buffer.from([0xff, 0xd8, 0xff, 0xd9])), null);
});

// --- FOCUS_LISTENER_SOURCE ---------------------------------------------------

// The injected page script is evaluated in a stub DOM: `addEventListener`
// collects the handlers, the binding collects what would be sent to the
// recorder, and events are plain objects shaped like the real ones.

function installListener() {
  const sent: Array<{ t: number; k?: string; x: number; y: number }> = [];
  let installs = 0;
  const listeners = new Map<string, (e: unknown) => void>();
  const sandbox: Record<string, unknown> = {
    JSON,
    Date,
    addEventListener: (name: string, fn: (e: unknown) => void) => {
      installs++;
      listeners.set(name, fn);
    },
  };
  const window = sandbox as Record<string, unknown>;
  sandbox.window = window;
  window[FOCUS_BINDING] = (payload: string) => {
    sent.push(JSON.parse(payload) as { t: number; k?: string; x: number; y: number });
  };
  const evaluate = () => runInNewContext(FOCUS_LISTENER_SOURCE, sandbox);
  evaluate();
  return {
    sent,
    evaluate,
    installCount: () => installs,
    fire: (name: string, e: Record<string, unknown>) => listeners.get(name)?.(e),
  };
}

/** An element whose bounding rect is centred on (cx, cy). */
function elementAt(cx: number, cy: number, size = 20) {
  return {
    getBoundingClientRect: () => ({
      left: cx - size / 2,
      top: cy - size / 2,
      width: size,
      height: size,
    }),
  };
}

test("focus listener: trusted click reports the pointer position as a click", () => {
  const dom = installListener();
  dom.fire("click", { isTrusted: true, clientX: 320, clientY: 240, target: elementAt(9, 9) });
  assert.equal(dom.sent.length, 1);
  assert.deepEqual(
    { k: dom.sent[0]?.k, x: dom.sent[0]?.x, y: dom.sent[0]?.y },
    { k: "click", x: 320, y: 240 },
  );
});

test("focus listener: synthetic events never steer the camera", () => {
  // Page JS re-dispatching el.click() lands at (0,0) — the demo-clip bug that
  // zoomed the whole recording into the top-left corner.
  const dom = installListener();
  dom.fire("click", { isTrusted: false, clientX: 0, clientY: 0, target: elementAt(640, 400) });
  dom.fire("input", { isTrusted: false, target: elementAt(640, 400) });
  dom.fire("focusin", { isTrusted: false, target: elementAt(640, 400) });
  dom.fire("change", { isTrusted: false, target: elementAt(640, 400) });
  assert.deepEqual(dom.sent, []);
});

test("focus listener: trusted (0,0) click falls back to the target's centre", () => {
  // Keyboard activation (Enter on a button) fires a trusted click at (0,0).
  const dom = installListener();
  dom.fire("click", { isTrusted: true, clientX: 0, clientY: 0, target: elementAt(500, 60) });
  assert.equal(dom.sent.length, 1);
  assert.deepEqual(
    { k: dom.sent[0]?.k, x: dom.sent[0]?.x, y: dom.sent[0]?.y },
    { k: "click", x: 500, y: 60 },
  );
});

test("focus listener: typing reports the field's centre as input, focus as focus", () => {
  // An autofocused field fires no focusin for a fill that happens
  // mid-recording — `input` is what makes the camera find it. Kinds matter:
  // only clicks get a ripple, so typing must NOT be tagged as a click.
  const dom = installListener();
  dom.fire("input", { isTrusted: true, target: elementAt(550, 59) });
  dom.fire("focusin", { isTrusted: true, target: elementAt(300, 40) });
  dom.fire("change", { isTrusted: true, target: elementAt(300, 40) });
  assert.deepEqual(
    dom.sent.map((s) => s.k),
    ["input", "focus", "focus"],
  );
  assert.deepEqual({ x: dom.sent[0]?.x, y: dom.sent[0]?.y }, { x: 550, y: 59 });
});

test("focus listener: zero-size targets are ignored", () => {
  const dom = installListener();
  dom.fire("focusin", { isTrusted: true, target: elementAt(100, 100, 0) });
  dom.fire("input", { isTrusted: true, target: {} });
  assert.deepEqual(dom.sent, []);
});

test("focus listener: re-evaluation is a no-op", () => {
  // Installed both on-new-document and into the live document — the second
  // evaluation must not double the listeners.
  const dom = installListener();
  const once = dom.installCount();
  dom.evaluate();
  assert.equal(dom.installCount(), once);
});
