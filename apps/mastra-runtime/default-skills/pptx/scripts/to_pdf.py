"""
Export an office document to PDF with LibreOffice, and report what happened
as JSON so the calling agent can check the result instead of guessing.

    python3 skills/pptx/scripts/to_pdf.py deck.pptx [outdir] [timeout_seconds]

Prints one JSON object:
    {"status": "success", "input": "...", "output": "/abs/path/deck.pdf", "bytes": 51234}
    {"status": "error", "input": "...", "error": "..."}

Notes:
- LibreOffice needs a cold start on the first call in a container (several
  seconds). Always give `execute_command` an explicit timeout well above the
  30s default when you run this.
- Exporting a deck to PDF is also the cheapest way to VERIFY it: if
  LibreOffice renders every slide, the file is not corrupt.
- `office/libreoffice.py` runs LibreOffice with a settings folder of its own
  for each call, so this never waits on, or breaks, another conversion.
"""

import hashlib
import json
import os
import sys
from pathlib import Path

from office.libreoffice import LibreOfficeError, convert

# Where the workspace file preview keeps its converted PDFs. Publishing this
# render there means the first in-app preview of a document you just wrote costs
# no conversion at all — you already paid for it verifying your own work.
#
# CONTRACT — the name is also derived, identically, by the control plane in
# src/lib/api/workspace-file-render-pdf.ts:
#
#   sha256(absolute source path as utf-8)[:32] - <mtime in whole ms> - <size> .pdf
#
# mtime comes from NANOSECONDS by integer division on both sides; float
# milliseconds would let Python and JS rounding disagree by 1ms. If the two ever
# drift, the preview simply re-converts — a miss is never a wrong file.
PREVIEW_CACHE_DIR = "/tmp/funfo-preview-pdf"


def publish_to_preview_cache(source: Path, pdf: Path) -> bool:
    """Copy a finished render into the preview cache. Best-effort by design:
    this is an optimization, so it must never fail the user's conversion."""
    try:
        abs_source = os.path.abspath(str(source))
        st = os.stat(abs_source)
        digest = hashlib.sha256(abs_source.encode("utf-8")).hexdigest()[:32]
        name = f"{digest}-{st.st_mtime_ns // 1_000_000}-{st.st_size}.pdf"
        os.makedirs(PREVIEW_CACHE_DIR, mode=0o1777, exist_ok=True)
        # Publish atomically so a concurrent preview never reads a partial file.
        tmp = os.path.join(PREVIEW_CACHE_DIR, f"{name}.{os.getpid()}.part")
        with open(tmp, "wb") as out:
            out.write(pdf.read_bytes())
        os.replace(tmp, os.path.join(PREVIEW_CACHE_DIR, name))
        return True
    except Exception:
        return False


def to_pdf(filename: str, outdir: str | None = None, timeout: int = 120) -> dict:
    src = Path(filename)
    if not src.exists():
        return {"status": "error", "input": filename, "error": f"{filename} does not exist"}

    src = src.absolute()
    target_dir = Path(outdir).absolute() if outdir else src.parent
    target_dir.mkdir(parents=True, exist_ok=True)

    try:
        out = convert(src, "pdf", outdir=target_dir, timeout=timeout)
    except LibreOfficeError as problem:
        return {"status": "error", "input": str(src), "error": str(problem)}

    return {
        "status": "success",
        "input": str(src),
        "output": str(out),
        "bytes": out.stat().st_size,
        "preview_cached": publish_to_preview_cache(src, out),
    }


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(json.dumps({"status": "error", "error": "usage: to_pdf.py <file> [outdir] [timeout]"}))
        sys.exit(2)

    outdir = sys.argv[2] if len(sys.argv) > 2 else None
    timeout = int(sys.argv[3]) if len(sys.argv) > 3 else 120
    report = to_pdf(sys.argv[1], outdir, timeout)
    print(json.dumps(report, indent=2))
    sys.exit(0 if report.get("status") == "success" else 1)
