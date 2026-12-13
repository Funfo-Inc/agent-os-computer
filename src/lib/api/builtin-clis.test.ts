import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { BUILT_IN_CLIS, builtInCliInstaller } from "./runtime-tool-scripts";

const dir = join(process.cwd(), "apps/mastra-runtime/builtin-clis");

test("the image's built-in CLI installers match the catalog's install scripts", () => {
  for (const cli of BUILT_IN_CLIS) {
    const committed = readFileSync(join(dir, `${cli.key}.sh`), "utf8");
    assert.equal(
      committed,
      builtInCliInstaller(cli),
      `${cli.key}.sh is stale: run \`pnpm tsx scripts/gen-builtin-cli-installers.mts\``,
    );
  }
});

test("each built-in CLI's script ends on its success marker and the build driver installs every one", () => {
  const driver = readFileSync(join(dir, "install.sh"), "utf8");
  for (const cli of BUILT_IN_CLIS) {
    assert.match(cli.script, new RegExp(`\\necho ${cli.successMarker}\\n$`), cli.key);
    assert.match(driver, new RegExp(`\\b${cli.key}\\b`), `install.sh must install ${cli.key}`);
  }
});

test("the image puts the built-in CLIs on PATH after the volume's bin, so an Update wins", () => {
  const dockerfile = readFileSync(join(process.cwd(), "apps/mastra-runtime/Dockerfile"), "utf8");
  assert.match(dockerfile, /PATH=\/home\/mastra\/bin:\/opt\/agent-os\/cli\/bin:/);
  assert.match(dockerfile, /builtin-clis\/install\.sh/);
});
