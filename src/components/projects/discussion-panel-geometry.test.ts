import assert from "node:assert/strict";
import { test } from "node:test";

import { discussionDockMaxWidth, discussionDockWidth, parseDiscussionPanelPreference } from "./discussion-panel-geometry";

test("discussion docks by default, independent of old floating-window coordinates", () => {
  assert.deepEqual(parseDiscussionPanelPreference(null), { floating: false, width: 400 });
  assert.deepEqual(parseDiscussionPanelPreference('{"x":20,"y":20,"height":560}'), { floating: false, width: 400 });
  assert.deepEqual(parseDiscussionPanelPreference('{"floating":true,"width":460}'), { floating: true, width: 460 });
});

test("narrow panes fall back to floating without consuming artifact space", () => {
  for (const width of [0, 320, 390, 640, 719, NaN, Infinity]) {
    assert.equal(discussionDockWidth(width, 400), 0);
  }
  assert.equal(discussionDockWidth(720, 400), 320);
  assert.equal(discussionDockWidth(800, 400), 400);
});

test("resizing preserves at least 400px for the artifact and bounds the panel", () => {
  assert.equal(discussionDockWidth(1024, 400), 400);
  assert.equal(discussionDockWidth(900, 560), 500);
  assert.equal(discussionDockWidth(1440, -20), 320);
  assert.equal(discussionDockWidth(1024, NaN), 400);
});

test("a wide pane lets the panel grow past the old 560px ceiling", () => {
  assert.equal(discussionDockWidth(1440, 900), 900);
  assert.equal(discussionDockWidth(1440, 1200), 1040);
  assert.equal(discussionDockMaxWidth(1440), 1040);
  assert.equal(discussionDockMaxWidth(2560), 2160);
  for (const width of [0, 719, NaN, Infinity]) assert.equal(discussionDockMaxWidth(width), 0);
});

test("corrupt or outdated preferences cannot strand the panel offscreen", () => {
  for (const raw of ['{broken', 'null', 'false', '"floating"']) {
    assert.deepEqual(parseDiscussionPanelPreference(raw), { floating: false, width: 400 });
  }
  assert.deepEqual(parseDiscussionPanelPreference('{"floating":"true","width":"500"}'), { floating: false, width: 400 });
  // A saved width wider than this screen is kept and fitted when it is used.
  assert.equal(parseDiscussionPanelPreference('{"width":1200}').width, 1200);
  assert.equal(discussionDockWidth(1024, parseDiscussionPanelPreference('{"width":1200}').width), 624);
  assert.equal(parseDiscussionPanelPreference('{"width":-100}').width, 320);
});
