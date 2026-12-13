import assert from "node:assert/strict";
import { HOSTING_NAMES } from "../hosting-names.js";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, it } from "node:test";

import { TOOL_BUNDLES, expandBundles } from "../bundles.js";
import { TOOL_AUTH_REQUIREMENTS } from "./auth-requirements.js";
import { gwsNeedsAuthMessage, gwsPullTokenTool } from "./gws-cli.js";
import { REQUEST_CONNECTION_SYSTEM_PROMPT } from "./request-connection.js";

// What `gws_pull_token` tells a Google Workspace agent when no Google account
// is connected: whether the agent computer needs its own Google Cloud project
// first, and so whether there is a setup to walk the person through with the
// `google-app-setup` skill, as Google Ads Max and Google Analytics Ana do
// (docs/integrations/google-own-app.md, "Guided setup in chat").

const NINE_APIS =
  "apiid=gmail.googleapis.com,calendar-json.googleapis.com,drive.googleapis.com,docs.googleapis.com,sheets.googleapis.com,slides.googleapis.com,tasks.googleapis.com,people.googleapis.com,forms.googleapis.com";

describe("gws_pull_token: what no connection tells the agent", () => {
  it("in the Mac app with no project, the walkthrough comes first", () => {
    for (const code of ["not_connected", "reconnect"] as const) {
      const message = gwsNeedsAuthMessage(code, { error: "no connection", googleApp: "missing" });
      assert.match(message, /no Google Cloud project yet/, code);
      assert.match(message, /`google-app-setup`/, code);
      assert.match(message, /one step per message/, code);
      // The person does it: the agent is never told it can set the project up.
      assert.match(message, /the person does themselves/, code);
      assert.match(message, /lane 'gws'/, code);
    }
  });

  it("in the cloud with no project, it is one sign-in and the walkthrough is only on request", () => {
    const message = gwsNeedsAuthMessage("not_connected", { error: "no connection", googleApp: "optional" });
    assert.match(message, /Nothing has to be set up first/);
    assert.match(message, /one Google sign-in through Agent OS's Google Cloud project/);
    assert.match(message, /Only when the person asks/);
    assert.match(message, /`google-app-setup`/);
    assert.match(message, /owner or admin/);
    assert.doesNotMatch(message, /no Google Cloud project yet/);
  });

  it("with a project saved, it is one sign-in, and the link that turns the nine APIs on is kept for later", () => {
    const url = `https://console.cloud.google.com/flows/enableapi?${NINE_APIS}&project=251058045443`;
    const message = gwsNeedsAuthMessage("not_connected", { error: "no connection", googleApp: "saved", enableApisUrl: url });
    assert.match(message, /already has its Google Cloud project/);
    assert.match(message, /one Google sign-in/);
    assert.ok(message.includes(url));
    assert.match(message, /If the card then says a Google API is still turned off/);
    // A new or different project is something the person may still ask for.
    assert.match(message, /different or a new Google Cloud project, the `google-app-setup` skill/);
    assert.doesNotMatch(message, /no Google Cloud project yet/);
  });

  it("a saved project with no link from the control plane gets the nine-API link with no project", () => {
    for (const body of [{ googleApp: "saved" }, { googleApp: "saved", enableApisUrl: "https://evil.example/x" }]) {
      const message = gwsNeedsAuthMessage("reconnect", body);
      assert.ok(message.includes(`https://console.cloud.google.com/flows/enableapi?${NINE_APIS} `), JSON.stringify(body));
      assert.doesNotMatch(message, /evil\.example/);
    }
  });

  it("with several projects saved, the person chooses one on the card", () => {
    const message = gwsNeedsAuthMessage("not_connected", { googleApp: "multiple" });
    assert.match(message, /several Google Cloud projects/i);
    assert.match(message, /lane 'gws'/);
    assert.doesNotMatch(message, /no Google Cloud project yet/);
  });

  it("says only to show the card when the control plane doesn't say", () => {
    for (const body of [{ error: "no connection" }, null, "nope", { googleApp: "something-new" }]) {
      const message = gwsNeedsAuthMessage("not_connected", body);
      assert.match(message, /`request_connection` \(lane 'gws'\)/);
      assert.doesNotMatch(message, /google-app-setup|Google Cloud project/);
    }
  });

  it("a reconnect keeps its own first sentence", () => {
    assert.match(gwsNeedsAuthMessage("reconnect", { googleApp: "missing" }), /^The Google Workspace connection needs to be reconnected\./);
    assert.match(gwsNeedsAuthMessage("not_connected", { googleApp: "missing" }), /^No Google account is connected to this agent yet\./);
  });

  it("never names an implementation, and never asks for the Client secret", () => {
    const bodies = [{ googleApp: "missing" }, { googleApp: "optional" }, { googleApp: "saved" }, { googleApp: "multiple" }, {}];
    for (const body of bodies) {
      const message = gwsNeedsAuthMessage("not_connected", body);
      for (const banned of ["Mastra", ...HOSTING_NAMES, "Funfo", "Google app"]) {
        assert.doesNotMatch(message, new RegExp(banned, "i"), `${banned} in ${JSON.stringify(body)}`);
      }
      assert.doesNotMatch(message, /paste .*secret|send .*secret/i);
    }
  });
});

describe("gws_pull_token: wiring", () => {
  it("the tool says to follow its message, walkthrough included", () => {
    assert.match(String(gwsPullTokenTool.description), /`google-app-setup`/);
    assert.match(String(gwsPullTokenTool.description), /Never run `gws auth`/);
  });

  it("the lane note names the card, the walkthrough and who does the work", () => {
    const req = TOOL_AUTH_REQUIREMENTS.gws_pull_token;
    assert.ok(req);
    assert.equal(req.kind, "connection");
    assert.equal(req.lane, "gws");
    assert.match(req.note, /`request_connection` \(lane 'gws'\)/);
    assert.match(req.note, /`google-app-setup`/);
    assert.match(req.note, /The person does every step in Google Cloud themselves/);
    assert.match(req.note, /Never ask for the Client secret in a chat message/);
    assert.equal(req.note.match(/Google app/g)?.length, 1, "named once, where the note says never to call it that");
  });

  it("the connect-card prompt says when Google Workspace needs the walkthrough", () => {
    assert.match(REQUEST_CONNECTION_SYSTEM_PROMPT, /For 'gws' the card is usually all it takes/);
    assert.match(REQUEST_CONNECTION_SYSTEM_PROMPT, /`gws_pull_token` says the agent computer needs its own Google Cloud project first/);
  });

  it("every agent that holds gws_pull_token gets the walkthrough skill", () => {
    const bundle = TOOL_BUNDLES.find((b) => b.id === "google-workspace");
    assert.ok(bundle);
    assert.deepEqual(bundle.tools, ["gws_pull_token"]);
    assert.deepEqual(bundle.with?.bundles, ["google-app-setup"]);
    const { skills, bundles } = expandBundles({ tools: ["gws_pull_token"] });
    assert.ok(skills.includes("google-app-setup"));
    assert.ok(skills.includes("gws-shared"));
    assert.deepEqual(bundles, ["google-workspace", "google-app-setup"]);
  });
});

describe("google-app-setup skill: the Google Workspace lane", () => {
  const skillPath = resolve(import.meta.dirname, "../../default-skills/google-app-setup/SKILL.md");

  it("has the lane, the nine APIs in one link, and both client types", async () => {
    const skill = await readFile(skillPath, "utf8");
    assert.match(skill, /\| Google Workspace \| `gws` \| Gmail API, Google Calendar API, Google Drive API, Google Docs API, Google Sheets API, Google Slides API, Google Tasks API, People API, Google Forms API \|/);
    assert.ok(skill.includes(`https://console.cloud.google.com/flows/enableapi?${NINE_APIS},`));
    assert.match(skill, /\*\*Web application\*\*/);
    assert.match(skill, /\*\*Desktop app\*\*, with no address/);
    // The address comes from the card, never from the skill.
    assert.doesNotMatch(skill, /\/api\/gws\/oauth\/callback/);
    assert.match(skill, /copied from the card and never typed from\s+memory/);
  });

  it("tells the cloud's one-click sign-in from the Mac app's must, and where a second project goes", async () => {
    const skill = await readFile(skillPath, "utf8");
    assert.match(skill, /## Google Workspace: is a project needed\?/);
    assert.match(skill, /\*\*In the Mac app, always\.\*\*/);
    assert.match(skill, /\*\*In the cloud, it is a choice\.\*\*/);
    assert.match(skill, /don't start a\s+walkthrough nobody asked for/);
    assert.match(skill, /Use this agent computer's own Google\s+Cloud project instead/);
    assert.match(skill, /Settings → Keychain → Google Cloud projects → Add project/);
    assert.match(skill, /Save Google Cloud\s+project/);
  });

  it("says the person does the Google Cloud steps, and keeps the secret out of chat", async () => {
    const skill = await readFile(skillPath, "utf8");
    assert.match(skill, /\*\*The person does every step in Google Cloud themselves\*\*/);
    assert.match(skill, /you can't create the project, turn on an API or make the\s+client for them/);
    assert.match(skill, /## The Client secret never goes in the chat/);
    assert.match(skill, /version: "1\.3\.0"/);
  });
});
