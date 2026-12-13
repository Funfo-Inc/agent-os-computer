import assert from "node:assert/strict";
import { bannedWords } from "../naming/hosting-names";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  CODEX_CLI_TOKEN_USE,
  codexOnThisComputerAdvice,
  codexOnThisComputerStatus,
  codexTokenSource,
  parseCodexTokenUse,
} from "./codex-token-source";

describe("parseCodexTokenUse", () => {
  it("is the Codex CLI only when the agent computer says so", () => {
    assert.equal(parseCodexTokenUse(CODEX_CLI_TOKEN_USE), "codex-cli");
    assert.equal(parseCodexTokenUse("codex-cli"), "codex-cli");
  });

  it("takes an agent computer that says nothing, or anything else, as a model", () => {
    for (const value of [undefined, null, "", "model", "CODEX-CLI", 1, {}, ["codex-cli"]]) {
      assert.equal(parseCodexTokenUse(value), "model");
    }
  });
});

describe("codexTokenSource", () => {
  const uses = ["model", "codex-cli"] as const;
  const editions = [true, false];

  it("uses a working connection for everyone, in both editions", () => {
    for (const use of uses) {
      for (const localEdition of editions) {
        assert.equal(codexTokenSource({ use, localEdition, connection: "active" }), "connection");
      }
    }
  });

  it("gives the Codex CLI the Mac's own Codex when the plan switch is off", () => {
    assert.equal(codexTokenSource({ use: "codex-cli", localEdition: true, connection: "none" }), "this-computer");
  });

  it("gives the Codex CLI the Mac's own Codex when the connection needs a reconnect", () => {
    assert.equal(codexTokenSource({ use: "codex-cli", localEdition: true, connection: "inactive" }), "this-computer");
  });

  it("never gives a model the Mac's Codex while the plan switch is off", () => {
    assert.equal(codexTokenSource({ use: "model", localEdition: true, connection: "none" }), "none");
    assert.equal(codexTokenSource({ use: "model", localEdition: true, connection: "inactive" }), "reconnect");
  });

  it("changes nothing in the cloud", () => {
    for (const use of uses) {
      assert.equal(codexTokenSource({ use, localEdition: false, connection: "none" }), "none");
      assert.equal(codexTokenSource({ use, localEdition: false, connection: "inactive" }), "reconnect");
    }
  });
});

describe("what the coding agent is told", () => {
  const problems = ["not-installed", "signed-out", "not-chatgpt", "error"] as const;

  it("says whose computer, and never names the framework or the provider", () => {
    for (const problem of problems) {
      const advice = codexOnThisComputerAdvice(problem);
      assert.match(advice, /the user's computer/);
      assert.doesNotMatch(advice, bannedWords("this computer", "Mastra", "runtime"));
    }
  });

  it("asks for the tool to be called again once the person has acted", () => {
    for (const problem of problems) {
      assert.match(codexOnThisComputerAdvice(problem), /call this tool again/);
    }
  });

  it("points to where the steps are for the three things a person can fix", () => {
    for (const problem of ["not-installed", "signed-out", "not-chatgpt"] as const) {
      assert.match(codexOnThisComputerAdvice(problem), /Settings → Providers/);
    }
  });

  it("carries the reason Codex gave when it did not answer", () => {
    assert.match(codexOnThisComputerAdvice("error", "timed out"), /\(timed out\)/);
    assert.doesNotMatch(codexOnThisComputerAdvice("error"), /\(/);
  });

  it("reads as nothing connected, except when Codex did not answer", () => {
    assert.equal(codexOnThisComputerStatus("not-installed"), 404);
    assert.equal(codexOnThisComputerStatus("signed-out"), 404);
    assert.equal(codexOnThisComputerStatus("not-chatgpt"), 404);
    assert.equal(codexOnThisComputerStatus("error"), 409);
  });
});

// The agent computer is a package of its own, so the value both sides agree on
// is checked by reading its source. The switch's promise rests on the model's
// request staying silent: a `codex/*` model that also said "codex-cli" would
// run on the Mac's Codex with "Run agents on this plan" off.
describe("what the agent computer sends", () => {
  const runtime = path.join(process.cwd(), "apps/mastra-runtime/src");
  const tool = readFileSync(path.join(runtime, "tools/codex-cli.ts"), "utf8");
  const model = readFileSync(path.join(runtime, "codex-model.ts"), "utf8");

  it("names the same use on both sides", () => {
    assert.match(tool, new RegExp(`export const CODEX_CLI_TOKEN_USE = "${CODEX_CLI_TOKEN_USE}";`));
  });

  it("says so when the token is for the Codex CLI", () => {
    assert.match(tool, /\{ tenantId: env\.tenantId, use: CODEX_CLI_TOKEN_USE \}/);
  });

  it("says nothing when the token is for a model", () => {
    assert.match(model, /llm-oauth\/token/);
    assert.doesNotMatch(model, /\buse:/);
    assert.doesNotMatch(model, /CODEX_CLI_TOKEN_USE|codex-cli"/);
  });
});
