import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import { landingContactChannels, landingEmailAddress, landingLineUrl } from "./contact-channels";

describe("landing contact channels", () => {
  afterEach(() => {
    delete process.env.LANDING_LINE_URL;
    delete process.env.LANDING_EMAIL;
  });

  it("keeps every action closed when nothing is configured", () => {
    assert.deepEqual(landingContactChannels(), { lineUrl: null, email: null });
  });

  it("accepts only a plain address for the email button", () => {
    process.env.LANDING_EMAIL = " sana@ask.example.com ";
    assert.equal(landingEmailAddress(), "sana@ask.example.com");
    for (const bad of ["sana", "sana@", "@example.com", "a b@example.com", "sana@example.com?bcc=x@y.z", "sana@localhost"]) {
      process.env.LANDING_EMAIL = bad;
      assert.equal(landingEmailAddress(), null, bad);
    }
  });

  it("accepts only an https LINE add-friend link", () => {
    process.env.LANDING_LINE_URL = "https://lin.ee/abc123";
    assert.equal(landingLineUrl(), "https://lin.ee/abc123");
    process.env.LANDING_LINE_URL = "https://line.me/R/ti/p/@agentos";
    assert.equal(landingLineUrl(), "https://line.me/R/ti/p/@agentos");
    process.env.LANDING_LINE_URL = "http://lin.ee/abc123";
    assert.equal(landingLineUrl(), null);
    process.env.LANDING_LINE_URL = "https://evil.example/lin.ee";
    assert.equal(landingLineUrl(), null);
  });
});
