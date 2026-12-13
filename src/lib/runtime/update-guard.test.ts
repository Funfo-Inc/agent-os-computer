import assert from "node:assert/strict";
import { test } from "node:test";

import { activeWorkTotal, shouldBlockUpdate } from "./update-guard";

test("the count a person sees is the larger view, not the sum", () => {
  // A background run is also a run on the box: 2 rows + 2 on box = 2 things.
  assert.equal(activeWorkTotal({ runs: 2, tasks: 0, onBox: 2 }), 2);
  // The box can see a chat turn whose row is not written yet.
  assert.equal(activeWorkTotal({ runs: 0, tasks: 0, onBox: 1 }), 1);
  // The rows can see a run the box has lost track of (a zombie).
  assert.equal(activeWorkTotal({ runs: 1, tasks: 1, onBox: 0 }), 2);
  // An unknown box count neither adds nor hides anything.
  assert.equal(activeWorkTotal({ runs: 3, tasks: 0, onBox: null }), 3);
  assert.equal(activeWorkTotal({ runs: 0, tasks: 0, onBox: null }), 0);
});

test("an update is refused while anything runs, unless forced", () => {
  assert.equal(shouldBlockUpdate({ runs: 0, tasks: 0, onBox: 0 }, false), false);
  assert.equal(shouldBlockUpdate({ runs: 0, tasks: 0, onBox: null }, false), false);
  assert.equal(shouldBlockUpdate({ runs: 1, tasks: 0, onBox: null }, false), true);
  assert.equal(shouldBlockUpdate({ runs: 0, tasks: 0, onBox: 1 }, false), true);
  assert.equal(shouldBlockUpdate({ runs: 0, tasks: 1, onBox: 0 }, false), true);
  // Force is the person saying "I know" — it wins over every count.
  assert.equal(shouldBlockUpdate({ runs: 4, tasks: 1, onBox: 5 }, true), false);
});
