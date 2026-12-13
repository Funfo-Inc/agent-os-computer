import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createSharedHands,
  personTouchNote,
  reportsPersonTouch,
  usesPointerOrKeys,
  withPersonTouchNote,
} from "./browser-shared-hands";

// One browser, an agent and a person using it at once (the Mac app's Browser
// tab). What must hold: an agent's click is never torn in two by the person's
// pointer, the person is never shut out by a step that only reads, and the
// agent is told when the page changed under it.

const down = { type: "mouse", action: "down" } as const;
const up = { type: "mouse", action: "up" } as const;
const move = { type: "mouse", action: "move" } as const;
const wheel = { type: "mouse", action: "wheel" } as const;

/** A step of the agent's that the test finishes when it wants to. */
function step() {
  let finish!: () => void;
  const running = new Promise<void>((resolve) => {
    finish = resolve;
  });
  return { run: () => running, finish };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

test("with nobody else at the page, everything the person does lands", () => {
  const hands = createSharedHands();
  for (const input of [move, down, up, wheel, { type: "key" }, { type: "text" }, { type: "nav" }, { type: "goto" }] as const) {
    assert.equal(hands.person(input, "chat"), "apply");
  }
});

test("while an agent's step runs, the person's input is dropped, and lands again once it is over", async () => {
  const hands = createSharedHands();
  const click = step();
  const acting = hands.agentActs(click.run);
  await tick();
  assert.equal(hands.person(move, "chat"), "drop", "a move would send the agent's press somewhere else");
  assert.equal(hands.person(down, "chat"), "drop");
  assert.equal(hands.person(up, "chat"), "drop", "the press it would end was dropped");
  assert.equal(hands.person({ type: "text" }, "chat"), "drop");
  click.finish();
  await acting;
  assert.equal(hands.person(down, "chat"), "apply");
});

test("a dropped click is not remembered as something the person did", async () => {
  const hands = createSharedHands();
  const click = step();
  const acting = hands.agentActs(click.run);
  await tick();
  hands.person(down, "chat");
  click.finish();
  await acting;
  assert.equal(hands.takeTouch("chat"), null);
});

test("an agent's step waits for a button the person holds, and starts when they let go", async () => {
  const hands = createSharedHands({ waitForReleaseMs: 10_000 });
  assert.equal(hands.person(down, "chat"), "apply");
  let started = false;
  const acting = hands.agentActs(async () => {
    started = true;
  });
  await tick();
  assert.equal(started, false, "the person is in the middle of a press");
  assert.equal(hands.person(move, "chat"), "drop", "their drag stops where it is");
  // Their button comes up without the pointer moving, and the step goes on.
  assert.equal(hands.person(up, "chat"), "release");
  await acting;
  assert.equal(started, true);
});

test("a step does not wait for ever on a button that is never released", async () => {
  const hands = createSharedHands({ waitForReleaseMs: 5 });
  hands.person(down, "chat");
  let started = false;
  await hands.agentActs(async () => {
    started = true;
  });
  assert.equal(started, true);
});

test("a press whose release was lost is forgotten, so later steps start at once", async () => {
  let clock = 1_000;
  const hands = createSharedHands({ now: () => clock, waitForReleaseMs: 60_000, pressLastsMs: 10_000 });
  hands.person(down, "chat");
  clock += 10_001;
  let started = false;
  await hands.agentActs(async () => {
    started = true;
  });
  assert.equal(started, true);
});

test("the view closing lets go of what the person held", async () => {
  const hands = createSharedHands({ waitForReleaseMs: 60_000 });
  hands.person(down, "chat");
  let started = false;
  const acting = hands.agentActs(async () => {
    started = true;
  });
  await tick();
  assert.equal(started, false);
  hands.letGo();
  await acting;
  assert.equal(started, true);
});

test("a step that fails still gives the page back to the person", async () => {
  const hands = createSharedHands();
  await assert.rejects(
    hands.agentActs(async () => {
      throw new Error("no such element");
    }),
    /no such element/,
  );
  assert.equal(hands.person(down, "chat"), "apply");
});

test("the agent is told once what the person did in its conversation's tab, and only there", () => {
  let clock = 5_000;
  const hands = createSharedHands({ now: () => clock });
  hands.person(move, "chat");
  hands.person(wheel, "chat");
  assert.equal(hands.takeTouch("chat"), null, "pointing and scrolling change nothing the agent acts on");

  hands.person(down, "chat");
  clock = 6_000;
  hands.person({ type: "text" }, "chat");
  assert.equal(hands.takeTouch("another chat"), null, "each conversation has its own tab");
  assert.deepEqual(hands.takeTouch("chat"), { at: 6_000, navigated: false });
  assert.equal(hands.takeTouch("chat"), null, "said once");

  hands.person({ type: "goto" }, "chat");
  hands.person({ type: "key" }, "chat");
  assert.deepEqual(hands.takeTouch("chat"), { at: 6_000, navigated: true });
});

test("only tools that use the pointer or the keyboard run as one piece", () => {
  for (const id of ["browser_click", "browser_type", "browser_press", "browser_hover", "browser_drag", "browser_select", "browser_scroll", "browser_fill_secret", "browser_upload"]) {
    assert.equal(usesPointerOrKeys(id), true, id);
  }
  for (const id of ["browser_goto", "browser_snapshot", "browser_wait", "browser_screenshot", "browser_evaluate", "browser_tabs", "browser_download", "browser_back"]) {
    assert.equal(usesPointerOrKeys(id), false, id);
  }
  assert.equal(usesPointerOrKeys("browser_something_new"), true, "a tool nobody listed is treated with care");
});

test("the note goes on the result of a step that looks at the page, in words the agent can act on", () => {
  const touch = { at: 1, navigated: false };
  const noted = withPersonTouchNote({ success: true, url: "http://localhost:3000/" }, touch, "browser_click") as Record<string, unknown>;
  assert.equal(noted.success, true);
  assert.equal(noted.url, "http://localhost:3000/");
  assert.match(String(noted.userActivity), /clicked or typed in this browser since your last step/);
  assert.match(String(noted.userActivity), /take a fresh browser_snapshot/);

  assert.match(personTouchNote(touch, "browser_snapshot"), /This snapshot shows the page as it is now/);
  assert.doesNotMatch(personTouchNote(touch, "browser_snapshot"), /take a fresh browser_snapshot/);
  assert.match(personTouchNote({ at: 1, navigated: true }, "browser_click"), /went to another page/);
});

test("a result with nothing to say, or that is not an object, is returned as it was", () => {
  const result = { success: true };
  assert.equal(withPersonTouchNote(result, null, "browser_click"), result);
  assert.equal(withPersonTouchNote("done", { at: 1, navigated: false }, "browser_click"), "done");
  assert.equal(withPersonTouchNote(undefined, { at: 1, navigated: false }, "browser_click"), undefined);
});

test("the tools that put a card in the chat, and the one that closes the browser, say nothing", () => {
  assert.equal(reportsPersonTouch("browser_request_takeover"), false);
  assert.equal(reportsPersonTouch("browser_request_signin"), false);
  assert.equal(reportsPersonTouch("browser_close"), false);
  assert.equal(reportsPersonTouch("browser_snapshot"), true);
});
