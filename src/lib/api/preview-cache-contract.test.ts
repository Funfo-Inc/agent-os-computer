import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// The preview PDF cache has TWO writers in two languages:
//   - the control plane's conversion exec (src/lib/api/workspace-file-render-pdf.ts)
//   - the docx/pptx skills' scripts/to_pdf.py, which publish the render the
//     agent already produced to verify its own work
// so the first preview of an agent-authored document costs no conversion.
//
// They only meet through the cache FILENAME. Drift there is silent: the preview
// just re-converts, the optimization quietly stops working, and no test or type
// notices. Hence these.

const TO_PDF_SCRIPTS = [
  "apps/mastra-runtime/default-skills/docx/scripts/to_pdf.py",
  "apps/mastra-runtime/default-skills/pptx/scripts/to_pdf.py",
];
const RENDER_MODULE = "src/lib/api/workspace-file-render-pdf.ts";

/** The one place the cache directory is allowed to be named. */
const CACHE_DIR = "/tmp/funfo-preview-pdf";

test("both writers agree on the cache directory", () => {
  assert.ok(
    readFileSync(RENDER_MODULE, "utf8").includes(`const CACHE_DIR = '${CACHE_DIR}'`),
    `${RENDER_MODULE}: cache dir moved without updating the skills`,
  );
  for (const script of TO_PDF_SCRIPTS) {
    assert.ok(
      readFileSync(script, "utf8").includes(`PREVIEW_CACHE_DIR = "${CACHE_DIR}"`),
      `${script}: cache dir disagrees with the control plane`,
    );
  }
});

test("the two skill copies of to_pdf.py stay in lockstep", () => {
  // They are deliberate duplicates (a skill cannot reference another skill's
  // files — the materialize sweep deletes any skill the agent hasn't attached),
  // so the only protection against one being fixed and the other rotting is
  // this comparison. The module docstrings differ on purpose (each names its own
  // skill and its own verification advice); everything below them must not.
  const codeOf = (path: string) => {
    const text = readFileSync(path, "utf8");
    const end = text.indexOf('"""', text.indexOf('"""') + 3);
    assert.notEqual(end, -1, `${path}: expected a module docstring`);
    return text.slice(end + 3);
  };
  assert.equal(
    codeOf(TO_PDF_SCRIPTS[0]!),
    codeOf(TO_PDF_SCRIPTS[1]!),
    "docx and pptx to_pdf.py have diverged below their docstrings",
  );
});

test("python and JS derive byte-identical cache names for the same file", () => {
  // The real contract check: run the skill's own derivation against a fixture
  // and compare with the JS derivation. Catches the subtle failures — utf-8 vs
  // utf-16 hashing of a non-ASCII path, and float-ms vs integer-ns mtime.
  let python: string;
  try {
    python = execFileSync("python3", ["-c", PY_DERIVE], { encoding: "utf8" }).trim();
  } catch (err) {
    // Some environments have no python3; the contract is still asserted by the
    // textual checks above, so skip rather than fail the suite.
    console.warn(`skipping: python3 unavailable (${err instanceof Error ? err.message : err})`);
    return;
  }

  const [absPath, mtimeMs, size, pythonName] = python.split("\n");
  const jsName =
    createHash("sha256").update(absPath!, "utf8").digest("hex").slice(0, 32) +
    "-" +
    mtimeMs +
    "-" +
    size +
    ".pdf";
  assert.equal(pythonName, jsName, "cache key derivations have diverged");
});

// Mirrors `publish_to_preview_cache` in the skills' to_pdf.py. Deliberately a
// non-ASCII filename: Japanese deliverable names are explicitly supported, and
// hashing them as utf-16 instead of utf-8 is the mistake this catches.
const PY_DERIVE = `
import hashlib, os, tempfile
d = tempfile.mkdtemp()
p = os.path.join(d, "経営会議.pptx")
open(p, "wb").write(b"x" * 321)
abs_source = os.path.abspath(p)
st = os.stat(abs_source)
digest = hashlib.sha256(abs_source.encode("utf-8")).hexdigest()[:32]
ms = st.st_mtime_ns // 1_000_000
print(abs_source)
print(ms)
print(st.st_size)
print(f"{digest}-{ms}-{st.st_size}.pdf")
`;
