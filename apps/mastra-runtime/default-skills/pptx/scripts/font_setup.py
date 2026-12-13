"""Register bundled fonts for local rendering, or bundle them for a PPTX recipient.

python3 skills/pptx/scripts/font_setup.py
python3 skills/pptx/scripts/font_setup.py --bundle deck-fonts.zip
python3 skills/pptx/scripts/font_setup.py --bundle deck-fonts.zip --include-cjk
"""

import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import zipfile

FONTS = Path(__file__).resolve().parents[1] / "assets" / "fonts"


def install():
    if not shutil.which("fc-cache"):
        raise RuntimeError("fc-cache is unavailable; install assets/fonts/*.ttf using your operating system's font manager")
    target = Path(os.environ.get("XDG_DATA_HOME", str(Path.home() / ".local/share"))) / "fonts/agent-os-decks"
    target.mkdir(parents=True, exist_ok=True)
    for source in FONTS.iterdir():
        if source.is_file():
            shutil.copyfile(source, target / source.name)
    subprocess.run(["fc-cache", "-f", str(target)], check=True, capture_output=True)
    return target


def bundle(path, include_cjk=False):
    extra = []
    if include_cjk:
        # The installed collections contain JP, SC and TC faces; do not
        # duplicate these large font files in every installed skill.
        root = Path("/usr/share/fonts/opentype/noto")
        extra = [(root / name, "cjk/" + name) for name in
                 ("NotoSansCJK-Regular.ttc", "NotoSansCJK-Bold.ttc", "NotoSerifCJK-Regular.ttc")]
        extra.append((Path("/usr/share/doc/fonts-noto-cjk/copyright"), "cjk/LICENSE.txt"))
        missing = [str(source) for source, _ in extra if not source.is_file()]
        if missing:
            raise RuntimeError("CJK font bundle requires the agent computer's fonts-noto-cjk package: " + ", ".join(missing))
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as archive:
        for source in sorted(FONTS.iterdir()):
            if source.is_file():
                archive.write(source, source.name)
        for source, name in extra:
            archive.write(source, name)
    return Path(path)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", help="Write fonts and their licenses to this zip instead of installing")
    parser.add_argument("--include-cjk", action="store_true", help="Include the installed Noto CJK collections and their license (large bundle)")
    args = parser.parse_args()
    if args.include_cjk and not args.bundle:
        parser.error("--include-cjk requires --bundle")
    try:
        output = bundle(args.bundle, args.include_cjk) if args.bundle else install()
        print(json.dumps({"status": "success", "output": str(output)}))
    except (OSError, RuntimeError, subprocess.CalledProcessError) as error:
        parser.exit(1, f"{error}\n")
