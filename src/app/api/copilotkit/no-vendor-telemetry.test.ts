import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";

// CopilotKit's server package reads its reporting switch once, while it is
// imported, so the module that sets the switch has to load first.

const here = path.join("src", "app", "api", "copilotkit");

test("the route loads the switch before anything else", () => {
  const source = readFileSync(path.join(here, "runtime.ts"), "utf8");
  const firstImport = source.match(/^import\s[^;]*;/m)?.[0];
  assert.equal(firstImport, 'import "./no-vendor-telemetry";');
});

function reportingSwitchAfterImport(env: Record<string, string>): string {
  const script = `
    await import(${JSON.stringify(path.resolve(here, "no-vendor-telemetry.ts"))});
    process.stdout.write(String(process.env.COPILOTKIT_TELEMETRY_DISABLED));
  `;
  const childEnv: NodeJS.ProcessEnv = { ...process.env, ...env };
  if (!("COPILOTKIT_TELEMETRY_DISABLED" in env)) delete childEnv.COPILOTKIT_TELEMETRY_DISABLED;
  return execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", script], {
    env: childEnv,
    encoding: "utf8",
  });
}

test("reporting is off unless the operator says otherwise", () => {
  assert.equal(reportingSwitchAfterImport({}), "true");
});

test("an operator who sets the switch keeps their choice", () => {
  assert.equal(reportingSwitchAfterImport({ COPILOTKIT_TELEMETRY_DISABLED: "false" }), "false");
});
