"""
Work out every formula in a workbook and say which cells came out as errors.

    python3 skills/xlsx/scripts/recalc.py book.xlsx
    python3 skills/xlsx/scripts/recalc.py book.xlsx --check-only
    python3 skills/xlsx/scripts/recalc.py book.xlsx --timeout 300

openpyxl writes a formula's text and no result. Until something calculates
the workbook, a reader that does not calculate (a phone's preview, a chat
app's viewer, Excel's Protected View, `pandas`) shows those cells empty, and
nobody knows whether a formula is broken.

This opens the workbook in LibreOffice, which calculates everything, and:

1. saves the calculated copy over the original, so the results travel with
   the file (skip this with --check-only, which leaves the file untouched);
2. reads every cell and reports each one whose result is an error.

It prints one JSON object and exits 0 when no formula is in error:

    {"status": "clean", "file": "/abs/book.xlsx", "formulas": 42, "saved": true}

    {"status": "formula_errors", "file": "/abs/book.xlsx", "formulas": 42,
     "saved": true, "error_count": 3, "by_kind": {"#DIV/0!": 2, "#REF!": 1},
     "errors": [{"cell": "Summary!B7", "error": "#DIV/0!", "formula": "=B5/B6"}]}

    {"status": "failed", "file": "/abs/book.xlsx", "error": "..."}

`errors` lists at most 50 cells; `error_count` and `by_kind` count them all.

LibreOffice starts slowly the first time: give `execute_command` a timeout
of at least 120 seconds.
"""

from __future__ import annotations

import json
import os
import shutil
import sys
import tempfile
from pathlib import Path

from office.libreoffice import RECALCULATE, LibreOfficeError, convert

# What a spreadsheet shows in a cell whose formula could not be worked out.
ERROR_VALUES = ("#DIV/0!", "#REF!", "#VALUE!", "#NAME?", "#N/A", "#NUM!", "#NULL!")
LISTED = 50
# Formats LibreOffice can save back in. Anything else (.xls, .ods, .csv) is
# only checked: saving it back as another kind of file is the caller's choice.
SAVE_AS = {".xlsx": "xlsx", ".xlsm": "xlsm"}


def inspect(calculated: Path) -> dict:
    """Count the formulas of a calculated workbook and collect its error cells."""
    from openpyxl import load_workbook

    # The same file read twice: once for what each formula says, once for
    # what it came to.
    formulas = load_workbook(calculated, data_only=False, read_only=True)
    results = load_workbook(calculated, data_only=True, read_only=True)
    count = 0
    errors: list[dict] = []
    by_kind: dict[str, int] = {}
    try:
        for name in formulas.sheetnames:
            texts = formulas[name].iter_rows()
            values = results[name].iter_rows()
            for text_row, value_row in zip(texts, values):
                for text_cell, value_cell in zip(text_row, value_row):
                    text = text_cell.value
                    if not (isinstance(text, str) and text.startswith("=")):
                        continue
                    count += 1
                    value = value_cell.value
                    if isinstance(value, str) and value in ERROR_VALUES:
                        by_kind[value] = by_kind.get(value, 0) + 1
                        if len(errors) < LISTED:
                            errors.append(
                                {"cell": f"{name}!{text_cell.coordinate}", "error": value, "formula": text}
                            )
    finally:
        formulas.close()
        results.close()
    return {"formulas": count, "errors": errors, "by_kind": by_kind}


def recalculate(filename: str, check_only: bool = False, timeout: int = 120) -> dict:
    source = Path(filename).absolute()
    report: dict = {"file": str(source)}
    if not source.is_file():
        return {"status": "failed", **report, "error": f"{filename} does not exist"}

    ending = source.suffix.lower()
    scratch = Path(tempfile.mkdtemp(prefix="agent-os-recalc-"))
    try:
        try:
            calculated = convert(source, SAVE_AS.get(ending, "xlsx"), outdir=scratch, timeout=timeout, settings=RECALCULATE)
        except LibreOfficeError as problem:
            return {"status": "failed", **report, "error": str(problem)}

        try:
            found = inspect(calculated)
        except Exception as problem:  # a file openpyxl cannot read is a failed check, not a crash
            return {"status": "failed", **report, "error": f"could not read the calculated workbook: {problem}"}

        saved = False
        if not check_only and ending in SAVE_AS:
            # Beside the original first, then swapped in: a reader never
            # finds half a workbook.
            beside = source.with_name(f".{source.name}.{os.getpid()}.part")
            shutil.copyfile(calculated, beside)
            os.replace(beside, source)
            saved = True

        report.update(formulas=found["formulas"], saved=saved)
        total = sum(found["by_kind"].values())
        if total == 0:
            return {"status": "clean", **report}
        return {
            "status": "formula_errors",
            **report,
            "error_count": total,
            "by_kind": found["by_kind"],
            "errors": found["errors"],
        }
    finally:
        shutil.rmtree(scratch, ignore_errors=True)


def main(arguments: list[str]) -> int:
    check_only = "--check-only" in arguments
    timeout = 120
    files = []
    index = 0
    while index < len(arguments):
        argument = arguments[index]
        if argument == "--timeout" and index + 1 < len(arguments):
            timeout = int(arguments[index + 1])
            index += 1
        elif not argument.startswith("--"):
            files.append(argument)
        index += 1
    if len(files) != 1:
        print(json.dumps({"status": "failed", "error": "usage: recalc.py <workbook> [--check-only] [--timeout seconds]"}))
        return 2
    report = recalculate(files[0], check_only=check_only, timeout=timeout)
    print(json.dumps(report, indent=2, ensure_ascii=False))
    return 0 if report["status"] == "clean" else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
