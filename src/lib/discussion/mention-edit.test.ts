import assert from "node:assert/strict";
import test from "node:test";

import { broadcastNewlyAdded, newlyMentionedUserIds } from "./mention-edit";

const WEI = "3f7c1e2a-9b4d-4c5e-8a1f-2b3c4d5e6f70";
const AYA = "6a2b3c4d-5e6f-4a1b-9c2d-3e4f5a6b7c80";
const AUTHOR = "11112222-3333-4444-8555-666677778888";

test("an edit notifies only the people it adds", () => {
  assert.deepEqual(
    newlyMentionedUserIds({
      previousBody: `ping <@u:${WEI}|Wei>`,
      nextBody: `ping <@u:${WEI}|Wei> and <@u:${AYA}|Aya>`,
    }),
    [AYA],
  );
});

test("an edit that changes nothing about the mentions notifies nobody", () => {
  assert.deepEqual(
    newlyMentionedUserIds({
      previousBody: `typo <@u:${WEI}|Wei>`,
      nextBody: `fixed <@u:${WEI}|Wei>`,
    }),
    [],
  );
  // Dropping a mention is not an event for anyone either.
  assert.deepEqual(
    newlyMentionedUserIds({
      previousBody: `<@u:${WEI}|Wei> <@u:${AYA}|Aya>`,
      nextBody: `<@u:${WEI}|Wei>`,
    }),
    [],
  );
});

test("editing yourself in is not an event", () => {
  assert.deepEqual(
    newlyMentionedUserIds({
      previousBody: "no mentions",
      nextBody: `note to self <@u:${AUTHOR}|Me> and <@u:${WEI}|Wei>`,
      authorUserId: AUTHOR,
    }),
    [WEI],
  );
});

test("a broadcast counts as new only when the edit introduced it", () => {
  assert.equal(
    broadcastNewlyAdded({ previousBody: "quiet", nextBody: "<@e:everyone> ship day" }),
    true,
  );
  // Already announced when the message was posted — do not announce it twice.
  assert.equal(
    broadcastNewlyAdded({
      previousBody: "<@e:everyone> ship day",
      nextBody: "<@e:everyone> ship day (moved to 4pm)",
    }),
    false,
  );
  assert.equal(
    broadcastNewlyAdded({ previousBody: "<@e:everyone> hi", nextBody: "hi" }),
    false,
  );
});
