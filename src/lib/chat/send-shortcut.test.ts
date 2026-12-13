import assert from "node:assert/strict";
import { test } from "node:test";

import {
  composerEnterAction,
  steerShortcutLabel,
  parseSendShortcut,
  type SendShortcut,
} from "./send-shortcut";

const enter = {
  key: "Enter", metaKey: false, ctrlKey: false, shiftKey: false, altKey: false,
  repeat: false, isComposing: false, keyCode: 13,
};
const idle = { menuOpen: false, isRunning: false, canQueue: false, queueBlocked: false };

test("new and invalid preferences keep the existing modifier-Enter default", () => {
  for (const value of [null, undefined, "", "unknown", "mod-enter"]) {
    assert.equal(parseSendShortcut(value), "mod-enter");
  }
  assert.equal(parseSendShortcut("enter"), "enter");
});

test("the keys that steer are named for the platform and the send shortcut", () => {
  assert.equal(steerShortcutLabel("enter", "⌘ Enter"), "⌘ Enter");
  assert.equal(steerShortcutLabel("enter", "Ctrl+Enter"), "Ctrl+Enter");
  assert.equal(steerShortcutLabel("mod-enter", "⌘ Enter"), "⌘ ⇧ Enter");
  assert.equal(steerShortcutLabel("mod-enter", "Ctrl+Enter"), "Ctrl+Shift+Enter");
});

test("only the chosen Enter gesture sends", () => {
  assert.equal(composerEnterAction(enter, "enter", idle), "send");
  assert.equal(composerEnterAction(enter, "mod-enter", idle), "newline");
  for (const modifier of [{ metaKey: true }, { ctrlKey: true }]) {
    assert.equal(composerEnterAction({ ...enter, ...modifier }, "mod-enter", idle), "send");
    assert.equal(composerEnterAction({ ...enter, ...modifier }, "enter", idle), "newline");
  }
});

for (const shortcut of ["enter", "mod-enter"] satisfies SendShortcut[]) {
  const send = { ...enter, metaKey: shortcut === "mod-enter" };

  test(`${shortcut}: Shift/Alt+Enter insert a line, never send`, () => {
    assert.equal(composerEnterAction({ ...send, shiftKey: true }, shortcut, idle), "newline");
    assert.equal(composerEnterAction({ ...send, altKey: true }, shortcut, idle), "newline");
  });

  test(`${shortcut}: IME confirmation belongs to the browser, even with a menu open`, () => {
    for (const ime of [{ isComposing: true }, { keyCode: 229 }]) {
      for (const menuOpen of [true, false]) {
        assert.equal(composerEnterAction({ ...send, ...ime }, shortcut, { ...idle, menuOpen }), "native");
      }
    }
  });

  test(`${shortcut}: Enter selects a caret-menu item without sending`, () => {
    assert.equal(composerEnterAction(send, shortcut, { ...idle, menuOpen: true }), "menu");
  });

  test(`${shortcut}: a running reply queues a ready draft and never turns the send gesture into Stop`, () => {
    const running = { ...idle, isRunning: true };
    assert.equal(composerEnterAction(send, shortcut, { ...running, canQueue: true }), "queue");
    assert.equal(composerEnterAction(send, shortcut, running), "ignore");
    assert.equal(composerEnterAction(send, shortcut, { ...running, queueBlocked: true }), "ignore");
  });

  test(`${shortcut}: the send gesture plus one more key steers the reply`, () => {
    const steer = shortcut === "enter"
      ? { ...enter, metaKey: true }
      : { ...enter, metaKey: true, shiftKey: true };
    const steerable = { ...idle, isRunning: true, canQueue: true, canSteer: true };
    assert.equal(composerEnterAction(steer, shortcut, steerable), "steer");
    assert.equal(composerEnterAction({ ...steer, metaKey: false, ctrlKey: true }, shortcut, steerable), "steer");
    // The plain send gesture still queues.
    assert.equal(composerEnterAction(send, shortcut, steerable), "queue");
    // Held down, or with uploads in the way, it does nothing rather than a new line.
    assert.equal(composerEnterAction({ ...steer, repeat: true }, shortcut, steerable), "ignore");
    assert.equal(composerEnterAction(steer, shortcut, { ...steerable, queueBlocked: true }), "ignore");
  });

  test(`${shortcut}: when the draft cannot be steered, or no reply is running, those keys stay a new line`, () => {
    const steer = shortcut === "enter"
      ? { ...enter, metaKey: true }
      : { ...enter, metaKey: true, shiftKey: true };
    assert.equal(composerEnterAction(steer, shortcut, idle), "newline");
    assert.equal(composerEnterAction(steer, shortcut, { ...idle, canSteer: true }), "newline");
    assert.equal(
      composerEnterAction(steer, shortcut, { ...idle, isRunning: true, canQueue: true }),
      "newline",
    );
  });

  test(`${shortcut}: holding Enter cannot send or queue repeatedly`, () => {
    assert.equal(composerEnterAction({ ...send, repeat: true }, shortcut, idle), "ignore");
    assert.equal(composerEnterAction({ ...send, repeat: true }, shortcut, {
      ...idle, isRunning: true, canQueue: true,
    }), "ignore");
  });
}
