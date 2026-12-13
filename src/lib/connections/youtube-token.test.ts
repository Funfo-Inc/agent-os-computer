import assert from "node:assert/strict";
import test from "node:test";

import {
  YOUTUBE_ANALYTICS_SCOPE,
  YOUTUBE_REQUIRED_SCOPE,
  YOUTUBE_SCOPES,
  youtubeScopeProblem,
} from "./youtube-token";

test("the YouTube card asks only for sensitive YouTube scopes (no restricted ones)", () => {
  assert.deepEqual([...YOUTUBE_SCOPES], ["openid", "email", YOUTUBE_REQUIRED_SCOPE, YOUTUBE_ANALYTICS_SCOPE]);
  for (const scope of YOUTUBE_SCOPES) {
    assert.doesNotMatch(scope, /gmail|auth\/drive$|youtubepartner/);
  }
});

test("a grant without the manage-videos box is refused; analytics alone missing is allowed", () => {
  assert.equal(youtubeScopeProblem(`openid email ${YOUTUBE_REQUIRED_SCOPE} ${YOUTUBE_ANALYTICS_SCOPE}`), null);
  assert.equal(youtubeScopeProblem(`${YOUTUBE_REQUIRED_SCOPE}`), null);
  assert.equal(youtubeScopeProblem("https://www.googleapis.com/auth/youtube"), null);
  assert.match(youtubeScopeProblem(`openid email ${YOUTUBE_ANALYTICS_SCOPE}`) ?? "", /unticked/);
  assert.match(youtubeScopeProblem("") ?? "", /unticked/);
});
