"""
Run LibreOffice from a skill script.

Every call gets a settings folder (a LibreOffice "profile") of its own, made
for the call and removed after it. Two things follow from that:

- Runs do not wait on each other. LibreOffice lets one program at a time use
  a profile, and the agent computer's file preview converts documents too.
- A run that was cut off cannot leave a broken profile for the next one.

The price is a slower start (a few seconds to fill the new folder), so give
`execute_command` a timeout of at least 120 seconds for a script that calls
this.

    from office.libreoffice import convert, LibreOfficeError

    pdf = convert("report.docx", "pdf")                      # next to the source
    xlsx = convert("book.xlsx", "xlsx", outdir="/tmp/out", settings=RECALCULATE)

The same file is kept in the docx, pptx and xlsx skills, because an agent may
hold only one of them.
"""

from __future__ import annotations

import os
import shutil
import subprocess
import tempfile
from pathlib import Path

# Settings for a run, written into its profile before LibreOffice starts.
# Each entry is (path in LibreOffice's settings tree, name, value).
Setting = tuple[str, str, str]

# Work every formula out again when a spreadsheet is opened, whatever saved
# it. LibreOffice's own default trusts the values stored in the file.
RECALCULATE: list[Setting] = [
    ("/org.openoffice.Office.Calc/Formula/Load", "OOXMLRecalcMode", "0"),
    ("/org.openoffice.Office.Calc/Formula/Load", "ODFRecalcMode", "0"),
]


class LibreOfficeError(RuntimeError):
    """LibreOffice is missing, ran out of time, or wrote no file."""


def _settings_file(settings: list[Setting]) -> str:
    items = "".join(
        f'<item oor:path="{path}"><prop oor:name="{name}" oor:op="fuse">'
        f"<value>{value}</value></prop></item>"
        for path, name, value in settings
    )
    return (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<oor:items xmlns:oor="http://openoffice.org/2001/registry"'
        ' xmlns:xs="http://www.w3.org/2001/XMLSchema"'
        ' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">'
        f"{items}</oor:items>"
    )


def convert(
    source: str | os.PathLike,
    to: str,
    outdir: str | os.PathLike | None = None,
    timeout: int = 120,
    settings: list[Setting] | None = None,
) -> Path:
    """Convert `source` to the format `to` ("pdf", "docx", "xlsx", ...).

    Returns the file LibreOffice wrote: the source's name with the new
    ending, in `outdir` (the source's folder when none is given). Raises
    LibreOfficeError with LibreOffice's own words when it writes nothing.
    """
    program = shutil.which("soffice")
    if program is None:
        raise LibreOfficeError("LibreOffice (soffice) is not installed on this agent computer")

    src = Path(source).absolute()
    if not src.is_file():
        raise LibreOfficeError(f"{src} does not exist")
    target = Path(outdir).absolute() if outdir else src.parent
    target.mkdir(parents=True, exist_ok=True)
    written = target / f"{src.stem}.{to.split(':', 1)[0]}"
    # LibreOffice names its output after the input. Converting a file to its
    # own format in its own folder would overwrite it half-way through.
    if written == src:
        raise LibreOfficeError("converting a file onto itself: pass another outdir")

    profile = Path(tempfile.mkdtemp(prefix="agent-os-office-"))
    try:
        if settings:
            user = profile / "user"
            user.mkdir(parents=True)
            (user / "registrymodifications.xcu").write_text(_settings_file(settings), encoding="utf-8")

        environment = dict(os.environ)
        # Draw without a screen. A container has none.
        environment["SAL_USE_VCLPLUGIN"] = "svp"
        environment.setdefault("LANG", "C.UTF-8")
        command = [
            program,
            f"-env:UserInstallation={profile.as_uri()}",
            "--headless",
            "--norestore",
            "--nolockcheck",
            "--convert-to",
            to,
            "--outdir",
            str(target),
            str(src),
        ]
        before = written.stat().st_mtime_ns if written.exists() else None
        try:
            done = subprocess.run(command, capture_output=True, text=True, timeout=timeout, env=environment)
        except subprocess.TimeoutExpired:
            raise LibreOfficeError(f"LibreOffice did not finish within {timeout}s") from None

        fresh = written.exists() and written.stat().st_mtime_ns != before
        if not fresh:
            lines = (done.stderr or done.stdout or "").splitlines()
            # LibreOffice notes on every start that it found no Java. It needs none here.
            said = "\n".join(line for line in lines if line.strip() and "javaldx" not in line)
            raise LibreOfficeError(said or "LibreOffice wrote no file")
        return written
    finally:
        shutil.rmtree(profile, ignore_errors=True)
