import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  INLINE_IMAGE_MAX_BYTES,
  INLINE_MESSAGE_MAX_BYTES,
  createInlineBudget,
  fitInlineImage,
  inlineImageNoteSuffix,
  type InlineImageEncoder,
  type ShrinkStep,
} from "./inline-image-fit.js";

const MAX = 1000;

/** Records the steps it was asked for and returns a buffer of the given size. */
function encoderProducing(sizes: number[]): InlineImageEncoder & { steps: ShrinkStep[] } {
  const steps: ShrinkStep[] = [];
  const encode = (async (_input: Buffer, step: ShrinkStep) => {
    steps.push(step);
    const size = sizes[steps.length - 1] ?? sizes[sizes.length - 1] ?? 0;
    return Buffer.alloc(size, 1);
  }) as InlineImageEncoder & { steps: ShrinkStep[] };
  encode.steps = steps;
  return encode;
}

describe("fitInlineImage", () => {
  it("returns the original untouched when it is already within budget", async () => {
    const bytes = Buffer.alloc(MAX, 7);
    const encode = encoderProducing([1]);
    const fitted = await fitInlineImage(bytes, "image/png", { maxBytes: MAX, encode });
    assert.ok(fitted);
    assert.equal(fitted.reduced, false);
    assert.equal(fitted.mimeType, "image/png");
    assert.equal(fitted.bytes, bytes, "the original buffer is passed through, not copied");
    assert.equal(encode.steps.length, 0, "an image within budget is never re-encoded");
  });

  it("re-encodes an oversized image and reports it as reduced", async () => {
    const encode = encoderProducing([MAX - 1]);
    const fitted = await fitInlineImage(Buffer.alloc(MAX + 1), "image/png", {
      maxBytes: MAX,
      encode,
    });
    assert.ok(fitted);
    assert.equal(fitted.reduced, true);
    assert.equal(fitted.bytes.byteLength, MAX - 1);
    assert.equal(fitted.mimeType, "image/jpeg", "the re-encoded copy is always JPEG");
    assert.equal(encode.steps.length, 1, "stops at the first step that fits");
  });

  it("keeps shrinking until a step fits, largest first", async () => {
    const encode = encoderProducing([MAX + 500, MAX + 100, MAX - 10]);
    const fitted = await fitInlineImage(Buffer.alloc(MAX * 10), "image/jpeg", {
      maxBytes: MAX,
      encode,
    });
    assert.ok(fitted);
    assert.equal(fitted.bytes.byteLength, MAX - 10);
    assert.equal(encode.steps.length, 3);
    const dimensions = encode.steps.map((step) => step.maxDimension);
    assert.deepEqual(
      [...dimensions].sort((a, b) => b - a),
      dimensions,
      "steps get smaller, so the best-quality fit wins",
    );
  });

  it("spends quality before pixels, so document text survives the squeeze", async () => {
    // A photographed receipt loses far more to downsampling than to JPEG
    // artefacts: the artefacts blur a glyph's strokes, downsampling deletes
    // them. So the ladder must exhaust quality at the top resolution before
    // it gives up any pixels — the concrete failure was a 3,050-yen line that
    // was legible at 2000px/q18 and a smudge at 1280px/q6, for FEWER bytes.
    const encode = encoderProducing([MAX + 1]);
    await fitInlineImage(Buffer.alloc(MAX * 10), "image/jpeg", { maxBytes: MAX, encode });

    const steps = encode.steps;
    assert.equal(steps[0]?.maxDimension, 2000, "the first try is at or above what vision resizes to");
    const atTopResolution = steps.filter((step) => step.maxDimension === steps[0]!.maxDimension);
    assert.ok(
      atTopResolution.length >= 3,
      `full resolution is tried at ${atTopResolution.length} quality levels; expected several before any pixels go`,
    );
    for (let i = 1; i < steps.length; i += 1) {
      const prev = steps[i - 1]!;
      const step = steps[i]!;
      assert.ok(step.maxDimension <= prev.maxDimension, "resolution never climbs back up");
      if (step.maxDimension === prev.maxDimension) {
        assert.ok(
          step.quality > prev.quality,
          "holding resolution is only worth a step if it buys a smaller file",
        );
      }
    }
    assert.ok(
      steps.at(-1)!.maxDimension < steps[0]!.maxDimension,
      "the ladder still bottoms out in resolution for an image quality alone cannot save",
    );
  });

  it("inlines nothing when even the smallest step is still too big", async () => {
    // Losing the picture beats losing the message: the caller drops the
    // attachment rather than letting an oversized inline copy sink the save.
    const encode = encoderProducing([MAX + 1]);
    const fitted = await fitInlineImage(Buffer.alloc(MAX * 10), "image/jpeg", {
      maxBytes: MAX,
      encode,
    });
    assert.equal(fitted, null);
    assert.ok(encode.steps.length > 1, "every step is tried before giving up");
  });

  it("inlines nothing when the encoder is unavailable, without retrying it", async () => {
    let calls = 0;
    const fitted = await fitInlineImage(Buffer.alloc(MAX * 10), "image/png", {
      maxBytes: MAX,
      encode: async () => {
        calls += 1;
        throw new Error("spawn ffmpeg ENOENT");
      },
    });
    assert.equal(fitted, null);
    assert.equal(calls, 1, "a missing binary fails identically at every step");
  });

  it("never re-encodes a non-image, and drops it when oversized", async () => {
    const encode = encoderProducing([1]);
    const small = Buffer.alloc(MAX);
    const kept = await fitInlineImage(small, "application/pdf", { maxBytes: MAX, encode });
    assert.ok(kept);
    assert.equal(kept.reduced, false);

    const dropped = await fitInlineImage(Buffer.alloc(MAX + 1), "application/pdf", {
      maxBytes: MAX,
      encode,
    });
    assert.equal(dropped, null, "a PDF is not something ffmpeg can shrink");
    assert.equal(encode.steps.length, 0);
  });

  it("caps the default budget well under the ~1.1MB row that was observed to persist", () => {
    // base64 is 4/3 of the bytes, and the stored row runs about twice that.
    const rowBytes = INLINE_IMAGE_MAX_BYTES * (4 / 3) * 2;
    assert.ok(
      rowBytes < 1_135_476,
      `expected the projected row (${Math.round(rowBytes)}) to stay under the largest row known to save`,
    );
  });
});

describe("createInlineBudget", () => {
  it("gives a lone attachment the whole budget, exactly as before", () => {
    const budget = createInlineBudget(1);
    assert.equal(budget.allowance(), INLINE_MESSAGE_MAX_BYTES);
  });

  it("splits the budget evenly, so no picture wins by arriving first", () => {
    const budget = createInlineBudget(4);
    const first = budget.allowance();
    budget.spend(first);
    assert.equal(first, INLINE_MESSAGE_MAX_BYTES / 4);
    assert.equal(budget.allowance(), first, "the second attachment gets the same share");
  });

  it("never lets a message inline more than one message's worth", () => {
    const budget = createInlineBudget(20);
    let spent = 0;
    for (let i = 0; i < 20; i += 1) {
      const allowance = budget.allowance();
      if (allowance === 0) break;
      // Worst case: every attachment spends its whole share.
      spent += allowance;
      budget.spend(allowance);
    }
    assert.ok(
      spent <= INLINE_MESSAGE_MAX_BYTES,
      `a 20-file message inlined ${spent} bytes against a ${INLINE_MESSAGE_MAX_BYTES} budget`,
    );
  });

  it("stops rather than hand out a share too small to be a picture", () => {
    // Under ~64KB the encoder's smallest step won't reach the target for any
    // real photograph, so the attachment would be dropped anyway — after four
    // wasted ffmpeg runs. The budget says no first.
    const budget = createInlineBudget(50);
    assert.ok(budget.allowance() >= 64 * 1024);
    budget.spend(INLINE_MESSAGE_MAX_BYTES);
    assert.equal(budget.allowance(), 0, "an exhausted budget offers nothing");
  });
});

describe("inlineImageNoteSuffix", () => {
  it("says nothing when the agent is looking at the original", () => {
    assert.equal(
      inlineImageNoteSuffix({ bytes: Buffer.alloc(1), mimeType: "image/png", reduced: false }),
      "",
    );
  });

  it("flags a reduced copy so the agent knows to open the file for detail", () => {
    const suffix = inlineImageNoteSuffix({
      bytes: Buffer.alloc(1),
      mimeType: "image/jpeg",
      reduced: true,
    });
    assert.match(suffix, /reduced resolution/);
    assert.match(suffix, /full-resolution original/);
  });

  it("tells the agent to open the file when nothing could be inlined", () => {
    const suffix = inlineImageNoteSuffix(null);
    assert.match(suffix, /too large/);
    assert.match(suffix, /saved file/);
  });

  it("says which of the two reasons it was, since they read differently", () => {
    // "too large" would be a lie about a 40KB thumbnail that lost the draw.
    const suffix = inlineImageNoteSuffix(null, "budget");
    assert.match(suffix, /carries several files/);
    assert.match(suffix, /saved file/);
  });
});
