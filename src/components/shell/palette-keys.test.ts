import assert from "node:assert/strict";
import { test } from "node:test";

import { isImeKey, paletteKeyAction } from "./palette-keys";

const at = (active: number, count = 3, composing = false) => ({ active, count, composing });

test("the arrows move the highlight and wrap at both ends", () => {
  assert.deepEqual(paletteKeyAction("ArrowDown", at(0)), { kind: "move", index: 1 });
  assert.deepEqual(paletteKeyAction("ArrowDown", at(2)), { kind: "move", index: 0 });
  assert.deepEqual(paletteKeyAction("ArrowUp", at(1)), { kind: "move", index: 0 });
  assert.deepEqual(paletteKeyAction("ArrowUp", at(0)), { kind: "move", index: 2 });
});

test("Enter opens the highlighted row", () => {
  assert.deepEqual(paletteKeyAction("Enter", at(1)), { kind: "run", index: 1 });
});

test("a highlight past the end of a shorter list counts as its last row", () => {
  // Typing narrows the list before the highlight is reset.
  assert.deepEqual(paletteKeyAction("Enter", at(7)), { kind: "run", index: 2 });
  assert.deepEqual(paletteKeyAction("ArrowDown", at(7)), { kind: "move", index: 0 });
});

test("nothing happens with no rows, other keys, or while an input method composes", () => {
  assert.equal(paletteKeyAction("Enter", at(0, 0)), null);
  assert.equal(paletteKeyAction("ArrowDown", at(0, 0)), null);
  assert.equal(paletteKeyAction("a", at(0)), null);
  assert.equal(paletteKeyAction("Enter", at(0, 3, true)), null);
  assert.equal(paletteKeyAction("ArrowDown", at(0, 3, true)), null);
});

test("isImeKey catches Safari's conversion Enter as well as isComposing", () => {
  assert.equal(isImeKey({ isComposing: true, keyCode: 13 }), true);
  assert.equal(isImeKey({ isComposing: false, keyCode: 229 }), true);
  assert.equal(isImeKey({ isComposing: false, keyCode: 13 }), false);
});
