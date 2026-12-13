import assert from "node:assert/strict";
import { test } from "node:test";

import { JSDOM } from "jsdom";

import {
  SCROLLBAR_ACTIVE_ATTRIBUTE,
  SCROLLBAR_HIDE_AFTER_MS,
  installChatScrollbarAutoHide,
} from "./chat-scrollbar";

/** A page with one chat scroller 300px wide (its right edge at x=300) that
 * overflows, and a hand-run clock. */
function setup({ overflows = true } = {}) {
  const dom = new JSDOM(
    `<div class="chat-scrollbar" id="chat"><p id="row">row</p></div><div id="other"></div>`,
  );
  const { window } = dom;
  const doc = window.document;
  const chat = doc.getElementById("chat")!;
  Object.defineProperty(chat, "scrollHeight", { value: overflows ? 900 : 300 });
  Object.defineProperty(chat, "clientHeight", { value: 300 });
  chat.getBoundingClientRect = () => ({ right: 300 }) as DOMRect;

  let now = 0;
  let nextId = 1;
  const timers = new Map<number, { at: number; run: () => void }>();
  Object.assign(window, {
    setTimeout: (run: () => void, ms: number) => {
      timers.set(nextId, { at: now + ms, run });
      return nextId++;
    },
    clearTimeout: (id: number) => timers.delete(id),
  });
  const advance = (ms: number) => {
    now += ms;
    for (const [id, timer] of [...timers]) {
      if (timer.at <= now) {
        timers.delete(id);
        timer.run();
      }
    }
  };

  const scroll = (target: Element) => target.dispatchEvent(new window.Event("scroll"));
  const move = (target: Element, clientX: number, pointerType = "mouse") => {
    const event = new window.MouseEvent("pointermove", { bubbles: true, clientX });
    Object.defineProperty(event, "pointerType", { value: pointerType });
    target.dispatchEvent(event);
  };
  const leaveWindow = () => {
    const event = new window.MouseEvent("pointerout", { bubbles: true, relatedTarget: null });
    doc.getElementById("row")!.dispatchEvent(event);
  };
  const shown = () => chat.hasAttribute(SCROLLBAR_ACTIVE_ATTRIBUTE);
  const uninstall = installChatScrollbarAutoHide(doc);
  return { doc, chat, advance, scroll, move, leaveWindow, shown, uninstall, timers };
}

test("the bar is hidden until the chat scrolls, and hides a moment after it stops", () => {
  const { chat, advance, scroll, shown } = setup();
  assert.equal(shown(), false);
  scroll(chat);
  assert.equal(shown(), true);
  advance(SCROLLBAR_HIDE_AFTER_MS - 1);
  scroll(chat); // still scrolling: the moment starts over
  advance(SCROLLBAR_HIDE_AFTER_MS - 1);
  assert.equal(shown(), true);
  advance(1);
  assert.equal(shown(), false);
});

test("only chat scrollers are marked", () => {
  const { doc, scroll } = setup();
  const other = doc.getElementById("other")!;
  scroll(other);
  assert.equal(other.hasAttribute(SCROLLBAR_ACTIVE_ATTRIBUTE), false);
});

test("the pointer at the bar's edge shows it and keeps it, until the pointer leaves", () => {
  const { chat, advance, move, scroll, shown } = setup();
  move(chat, 200); // over the messages
  assert.equal(shown(), false);
  move(chat, 290); // over the bar
  assert.equal(shown(), true);
  scroll(chat); // dragging the bar scrolls; it must not start the hide
  advance(SCROLLBAR_HIDE_AFTER_MS * 3);
  assert.equal(shown(), true);
  move(chat, 200);
  assert.equal(shown(), true);
  advance(SCROLLBAR_HIDE_AFTER_MS);
  assert.equal(shown(), false);
});

test("a message near the right edge counts as the bar's edge too", () => {
  const { doc, move, shown } = setup();
  move(doc.getElementById("row")!, 295);
  assert.equal(shown(), true);
});

test("nothing shows at the edge of a chat that does not overflow, or for a finger", () => {
  const short = setup({ overflows: false });
  short.move(short.chat, 295);
  assert.equal(short.shown(), false);
  const touch = setup();
  touch.move(touch.chat, 295, "touch");
  assert.equal(touch.shown(), false);
});

test("leaving the window from the bar hides it", () => {
  const { chat, advance, move, leaveWindow, shown } = setup();
  move(chat, 295);
  leaveWindow();
  advance(SCROLLBAR_HIDE_AFTER_MS);
  assert.equal(shown(), false);
});

test("uninstalling stops listening and cancels a pending hide", () => {
  const { chat, scroll, shown, uninstall, timers } = setup();
  scroll(chat);
  uninstall();
  assert.equal(timers.size, 0);
  chat.removeAttribute(SCROLLBAR_ACTIVE_ATTRIBUTE);
  scroll(chat);
  assert.equal(shown(), false);
});
