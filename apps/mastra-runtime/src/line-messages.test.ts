import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  buttonAction,
  lineValidationProblem,
  postbackText,
  quickReply,
  toLineMessage,
  withQuickReply,
} from "./line-messages";

describe("buttonAction", () => {
  it("sends the label as the person's message by default", () => {
    assert.deepEqual(buttonAction({ label: "Yes" }, "quick_reply"), { type: "message", label: "Yes", text: "Yes" });
    assert.deepEqual(buttonAction({ label: "Standard", text: "I'd like Standard" }, "card"), {
      type: "message",
      label: "Standard",
      text: "I'd like Standard",
    });
  });

  it("opens links, and refuses anything that isn't one", () => {
    assert.deepEqual(buttonAction({ label: "Site", url: "https://agent-os.sh" }, "card"), {
      type: "uri",
      label: "Site",
      uri: "https://agent-os.sh",
    });
    assert.throws(() => buttonAction({ label: "Bad", url: "javascript:alert(1)" }, "card"), /https, http, tel or line/);
  });

  it("sends data silently, or with text shown in the chat", () => {
    assert.deepEqual(buttonAction({ label: "Plan B", data: "plan:b" }, "quick_reply"), {
      type: "postback",
      label: "Plan B",
      data: "plan:b",
    });
    assert.deepEqual(buttonAction({ label: "Plan B", data: "plan:b", text: "Plan B please" }, "quick_reply"), {
      type: "postback",
      label: "Plan B",
      data: "plan:b",
      displayText: "Plan B please",
    });
  });

  it("opens a date picker", () => {
    assert.deepEqual(buttonAction({ label: "Pick a day", pick: "date", data: "booking" }, "card"), {
      type: "datetimepicker",
      label: "Pick a day",
      data: "booking",
      mode: "date",
    });
  });

  it("keeps camera, photo roll and location to tap buttons under a reply", () => {
    assert.deepEqual(buttonAction({ label: "Photo", ask: "camera_roll" }, "quick_reply"), {
      type: "cameraRoll",
      label: "Photo",
    });
    assert.throws(() => buttonAction({ label: "Photo", ask: "camera" }, "card"), /only works on tap buttons/);
  });
});

describe("toLineMessage", () => {
  it("builds a simple card as a Flex bubble with its buttons", () => {
    const flex = toLineMessage({
      type: "card",
      title: "Standard plan",
      text: "Up to 10 agents",
      imageUrl: "https://example.test/p.png",
      buttons: [{ label: "Choose" }, { label: "Details", url: "https://agent-os.sh" }],
    }) as { type: string; altText: string; contents: Record<string, any> };
    assert.equal(flex.type, "flex");
    assert.equal(flex.altText, "Standard plan");
    assert.equal(flex.contents.type, "bubble");
    assert.equal(flex.contents.hero.url, "https://example.test/p.png");
    assert.equal(flex.contents.body.contents[0].text, "Standard plan");
    assert.deepEqual(
      flex.contents.footer.contents.map((button: { action: { type: string } }) => button.action.type),
      ["message", "uri"],
    );
  });

  it("leaves out the picture and footer a card doesn't have", () => {
    const flex = toLineMessage({ type: "card", text: "Thanks!" }) as unknown as { altText: string; contents: Record<string, unknown> };
    assert.equal(flex.altText, "Thanks!");
    assert.equal("hero" in flex.contents, false);
    assert.equal("footer" in flex.contents, false);
  });

  it("passes raw Flex, images and stickers through in LINE's shape", () => {
    assert.deepEqual(toLineMessage({ type: "flex", altText: "Menu", contents: { type: "carousel", contents: [] } }), {
      type: "flex",
      altText: "Menu",
      contents: { type: "carousel", contents: [] },
    });
    assert.deepEqual(toLineMessage({ type: "image", url: "https://example.test/a.jpg" }), {
      type: "image",
      originalContentUrl: "https://example.test/a.jpg",
      previewImageUrl: "https://example.test/a.jpg",
    });
    assert.deepEqual(toLineMessage({ type: "sticker", packageId: "446", stickerId: "1988" }), {
      type: "sticker",
      packageId: "446",
      stickerId: "1988",
    });
    assert.throws(() => toLineMessage({ type: "image" }), /needs a `url` or a workspace `path`/);
  });
});

describe("quick replies", () => {
  it("go on the last message only", () => {
    const messages = withQuickReply(
      [
        { type: "text", text: "one" },
        { type: "text", text: "two" },
      ],
      [{ label: "Yes" }, { label: "No" }],
    );
    assert.equal("quickReply" in messages[0]!, false);
    assert.deepEqual(messages[1]!.quickReply, {
      items: [
        { type: "action", action: { type: "message", label: "Yes", text: "Yes" } },
        { type: "action", action: { type: "message", label: "No", text: "No" } },
      ],
    });
  });

  it("stop at LINE's 13", () => {
    assert.throws(() => quickReply(Array.from({ length: 14 }, (_, i) => ({ label: `b${i}` }))), /at most 13/);
  });
});

describe("lineValidationProblem", () => {
  it("returns LINE's reasons, field by field", async () => {
    const urls: string[] = [];
    const fake = (async (url: string) => {
      urls.push(String(url));
      return new Response(
        JSON.stringify({
          message: "A message (messages[0]) in the request body is invalid",
          details: [{ message: "must be specified", property: "/contents" }],
        }),
        { status: 400 },
      );
    }) as typeof fetch;
    const problem = await lineValidationProblem("tok", "multicast", [{ type: "flex", altText: "x" }], fake);
    assert.equal(urls[0], "https://api.line.me/v2/bot/message/validate/multicast");
    assert.match(problem ?? "", /invalid \(\/contents: must be specified\)/);
  });

  it("checks in batches of 5 and passes when LINE does", async () => {
    let calls = 0;
    const fake = (async () => {
      calls += 1;
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    const messages = Array.from({ length: 7 }, (_, i) => ({ type: "text", text: `m${i}` }));
    assert.equal(await lineValidationProblem("tok", "reply", messages, fake), null);
    assert.equal(calls, 2);
  });
});

describe("postbackText", () => {
  it("says what was tapped, or what was picked", () => {
    assert.equal(postbackText({ data: "plan:b" }), "[Tapped: plan:b]");
    assert.equal(postbackText({ data: "booking", params: { date: "2026-11-20" } }), "[Picked: 2026-11-20 for booking]");
    assert.equal(postbackText({ params: { time: "10:30" } }), "[Picked: 10:30]");
  });
});
