import assert from "node:assert/strict";
import { test } from "node:test";

import { nextBreak, type Span, type UnitKind, type UnitProbe } from "./page-editor-breaks";

/**
 * The rules are the PDF's (Paged.js on the browser's fragmentation); these pin
 * the decisions. That the editor and the view then agree block for block was
 * checked live against real pages: every block's sheet and offset matched to
 * within a pixel, splits included.
 */

const LINE = 23;
const PAGE_END = 1000;

type Block = { kind: UnitKind; top: number; lines?: number; height?: number; marginTop?: number; endsSheet?: boolean };

function probe(blocks: Block[]): UnitProbe {
  const lines = (block: Block): Span[] =>
    Array.from({ length: block.lines ?? 1 }, (_, i) => ({ top: block.top + i * LINE, bottom: block.top + (i + 1) * LINE }));
  return {
    count: blocks.length,
    kind: (i) => blocks[i].kind,
    box: (i) => ({
      top: blocks[i].top,
      bottom: blocks[i].top + (blocks[i].height ?? (blocks[i].lines ?? 1) * LINE),
      marginTop: blocks[i].marginTop ?? 12,
    }),
    lines: (i) => lines(blocks[i]),
    endsSheet: (i) => Boolean(blocks[i].endsSheet),
  };
}

test("nothing to break when everything fits", () => {
  assert.equal(nextBreak(probe([{ kind: "text", top: 0, lines: 3 }, { kind: "atomic", top: 100, height: 800 }]), 0, 0, PAGE_END), null);
});

test("a paragraph splits between lines, the rest continuing flush", () => {
  // Lines at 900, 923, 946, 969 fit (bottom 992); 992 and 1015 don't.
  const brk = nextBreak(probe([{ kind: "text", top: 0 }, { kind: "text", top: 900, lines: 6 }]), 0, 0, PAGE_END);
  assert.deepEqual(brk, { at: 992 + LINE / 2, offset: 0, next: 1 });
});

test("widows: the break moves up so two lines go on together", () => {
  // Five lines, four fit — but one would be left alone on the next sheet.
  const brk = nextBreak(probe([{ kind: "text", top: 0 }, { kind: "text", top: 908, lines: 5 }]), 0, 0, PAGE_END);
  assert.equal(brk?.at, 908 + 3 * LINE + LINE / 2);
  assert.equal(brk?.offset, 0);
});

test("orphans: one line won't stay behind, so the paragraph moves whole", () => {
  const brk = nextBreak(probe([{ kind: "text", top: 0 }, { kind: "text", top: 970, lines: 4, marginTop: 12 }]), 0, 0, PAGE_END);
  assert.deepEqual(brk, { at: 970 + LINE / 2, offset: 12, next: 1 });
});

test("an image that doesn't fit moves whole, keeping its top margin", () => {
  const brk = nextBreak(probe([{ kind: "text", top: 0 }, { kind: "atomic", top: 700, height: 400, marginTop: 16 }]), 0, 0, PAGE_END);
  assert.deepEqual(brk, { at: 701, offset: 16, next: 1 });
});

test("a heading moves with the block it introduces", () => {
  const blocks: Block[] = [{ kind: "text", top: 0 }, { kind: "heading", top: 850, marginTop: 24 }, { kind: "atomic", top: 890, height: 300 }];
  assert.deepEqual(nextBreak(probe(blocks), 0, 0, PAGE_END), { at: 850 + LINE / 2, offset: 24, next: 1 });
});

test("only the heading right before goes along: an h2 above that h3 stays", () => {
  const blocks: Block[] = [
    { kind: "text", top: 0 },
    { kind: "heading", top: 850, marginTop: 24 },
    { kind: "heading", top: 890, marginTop: 20 },
    { kind: "atomic", top: 930, height: 300 },
  ];
  assert.deepEqual(nextBreak(probe(blocks), 0, 0, PAGE_END), { at: 890 + LINE / 2, offset: 20, next: 2 });
});

test("a heading already opening the sheet stays; the image after it moves alone", () => {
  const blocks: Block[] = [{ kind: "heading", top: 0, marginTop: 24 }, { kind: "atomic", top: 40, height: 990, marginTop: 16 }];
  assert.deepEqual(nextBreak(probe(blocks), 0, 0, PAGE_END), { at: 41, offset: 16, next: 1 });
});

test("a block taller than a sheet, already at the top of one, runs over", () => {
  const blocks: Block[] = [{ kind: "atomic", top: 0, height: 2000 }, { kind: "text", top: 2012, marginTop: 12 }];
  assert.deepEqual(nextBreak(probe(blocks), 0, 0, PAGE_END), { at: 2000.05, offset: 12, next: 1 });
});

test("a paragraph continued from the previous sheet can't move back; it splits again", () => {
  // Began at -46 (two lines on the sheet before); line 45 (989–1012) is the first that won't fit.
  const brk = nextBreak(probe([{ kind: "text", top: -46, lines: 50 }]), 0, 0, PAGE_END);
  assert.deepEqual(brk, { at: 989 + LINE / 2, offset: 0, next: 0 });
});

test("slides: a divider ends its slide even when more would fit", () => {
  const blocks: Block[] = [{ kind: "text", top: 0 }, { kind: "atomic", top: 50, height: 1, endsSheet: true }, { kind: "text", top: 80 }];
  assert.deepEqual(nextBreak(probe(blocks), 0, 0, PAGE_END), { at: 51.05, offset: 0, next: 2 });
});

test("a box a hair past the end whose lines all fit is not split", () => {
  const blocks = probe([{ kind: "text", top: 954, lines: 2 }]);
  const hair: UnitProbe = { ...blocks, box: (i) => ({ ...blocks.box(i), bottom: 1000.3 }) };
  assert.equal(nextBreak(hair, 0, 0, PAGE_END), null);
});
