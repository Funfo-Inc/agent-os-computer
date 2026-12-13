#!/usr/bin/env python3
"""Parse a previous 全銀フォーマット 総合振込 file into payee-master rows.

Usage:
  python3 skills/zengin/scripts/parse_zengin.py --file last-month.txt --out master-seed.csv

A previously-sent 全銀 file is the BEST bootstrap for the payee master: every data
record already carries, in fixed positions, the bank/branch codes, bank/branch
kana names, account type/number, and — crucially — the recipient name in
half-width katakana (the one field OCR can't read reliably). This reads those
records back out (the exact reverse of `build_zengin.py`) so `data_table`
can upsert them into the master. No OCR, no guessing.

The bank file carries no kanji company name (請求元), so `payee_key` is seeded
from the recipient kana and `payee_name` is left blank — fill it in from invoices
on the first matched run. CP932 in, UTF-8 CSV out. Standard library only.
"""

import argparse
import csv
import sys

# Reverse of build_zengin.py's 預金種目 map.
ACCOUNT_TYPE_LABEL = {"1": "普通", "2": "当座", "4": "貯蓄", "9": "その他"}

# Data-record field slices (0-indexed), matching references/zengin-format.md.
DATA = {
    "bank_code": (1, 5),
    "bank_name": (5, 20),
    "branch_code": (20, 23),
    "branch_name": (23, 38),
    "account_type": (42, 43),
    "account_number": (43, 50),
    "recipient_kana": (50, 80),
}

MASTER_COLUMNS = [
    "payee_key", "payee_name", "bank_code", "bank_name", "branch_code",
    "branch_name", "account_type", "account_number", "recipient_kana",
]


def records_from_file(path):
    """Decode CP932 and split into fixed 120-char records (tolerating any
    CRLF/LF record separators)."""
    with open(path, "rb") as fh:
        text = fh.read().decode("cp932")
    text = text.replace("\r", "").replace("\n", "")
    return [text[i:i + 120] for i in range(0, len(text), 120)]


def field(rec, name):
    a, b = DATA[name]
    return rec[a:b].strip()


def parse(path):
    rows = []
    for rec in records_from_file(path):
        if not rec or rec[0] != "2":  # data records only
            continue
        acct_code = field(rec, "account_type")
        acct_num = field(rec, "account_number").lstrip("0") or "0"
        kana = field(rec, "recipient_kana")
        rows.append({
            "payee_key": kana,
            "payee_name": "",
            "bank_code": field(rec, "bank_code"),
            "bank_name": field(rec, "bank_name"),
            "branch_code": field(rec, "branch_code"),
            "branch_name": field(rec, "branch_name"),
            "account_type": ACCOUNT_TYPE_LABEL.get(acct_code, acct_code),
            "account_number": acct_num,
            "recipient_kana": kana,
        })
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--file", required=True, help="Previous 全銀 file (CP932)")
    ap.add_argument("--out", default="zengin/master-seed.csv")
    args = ap.parse_args()

    rows = parse(args.file)
    with open(args.out, "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=MASTER_COLUMNS)
        w.writeheader()
        w.writerows(rows)

    summary = {"file": args.file, "out": args.out, "payees": len(rows)}
    json_out = __import__("json")
    json_out.dump(summary, sys.stdout, ensure_ascii=False, indent=2)
    sys.stdout.write("\n")
    if not rows:
        sys.stderr.write(
            "\n⚠ No data records found. Is this a 総合振込 全銀 file (CP932, "
            "120-byte records)?\n"
        )


if __name__ == "__main__":
    main()
