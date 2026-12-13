#!/usr/bin/env python3
"""Build a 全銀フォーマット 総合振込 (Zengin general-transfer) file.

Usage:
  python3 skills/zengin/scripts/build_zengin.py \
      --rows rows.csv --originator originator.json --out outputs/zengin.txt

Inputs:
  --rows        CSV or JSON list of ENRICHED transfer rows. Required fields per row:
                  bank_code, branch_code, account_type, account_number,
                  recipient_kana, amount
                Optional: bank_name, branch_name (filled from the bundled dataset
                by code when absent), payee_name (for the report only).
  --originator  JSON consignor/header config (see references/zengin-format.md):
                  type_code (default "21"), consignor_code, consignor_name,
                  transfer_date (MMDD), bank_code, branch_code, account_type,
                  account_number, optional bank_name / branch_name.

Outputs (next to --out):
  <out>              the fixed-length file, CP932, CRLF-delimited 120-byte records
  <out>.preview.txt  a UTF-8, human-readable dump of every record + a summary
  <out>.rejected.csv a report of every row that was NOT included, with the reason

DISCIPLINE: never invent or "correct" a digit. A row with a missing/illegible
required field (or a name with characters outside the 全銀 set, or an unknown
bank/branch code) is REJECTED and reported — it is never guessed into the file.
The trailer's record count and total are computed from the accepted rows only.

Standard library only (no pip). `cp932` is built into Python.
"""

import argparse
import csv
import json
import os
import sys

from zengin_common import (
    bank_kana_by_code,
    branch_kana_by_code,
    disallowed_chars,
    to_hankaku_kana,
)

# 預金種目 (account type) code map.
ACCOUNT_TYPE_CODE = {
    "普通": "1", "1": "1",
    "当座": "2", "2": "2",
    "貯蓄": "4", "4": "4",
    "その他": "9", "9": "9",
}

REQUIRED_ROW_FIELDS = (
    "bank_code", "branch_code", "account_type", "account_number",
    "recipient_kana", "amount",
)


class RowError(Exception):
    pass


def field_num(value, width, name):
    s = str(value).strip()
    if not s.isdigit():
        raise RowError(f"{name} must be digits, got {value!r}")
    if len(s) > width:
        raise RowError(f"{name} is longer than {width} digits: {value!r}")
    return s.zfill(width)


def field_text(value, width):
    """Half-width-kana text field: convert, validate the character set, then
    left-justify and space-pad (or truncate) to `width` bytes."""
    s = to_hankaku_kana(value)
    bad = disallowed_chars(s)
    if bad:
        raise RowError(f"name has characters not allowed in a 全銀 field: {''.join(bad)}")
    if len(s) > width:
        s = s[:width]
    return s.ljust(width)


def normalize_account_type(value):
    s = str(value).strip()
    if s not in ACCOUNT_TYPE_CODE:
        raise RowError(f"unknown account_type {value!r} (expected 普通/当座 or 1/2)")
    return ACCOUNT_TYPE_CODE[s]


def is_illegible(value):
    return value is None or str(value).strip() == "" or "[illegible]" in str(value)


def build_header(cfg, bank_kana, branch_kana):
    bc = field_num(cfg.get("bank_code", ""), 4, "originator bank_code")
    brc = field_num(cfg.get("branch_code", ""), 3, "originator branch_code")
    bank_name = cfg.get("bank_name") or bank_kana.get(bc, "")
    branch_name = cfg.get("branch_name") or branch_kana.get((bc, brc), "")
    rec = (
        "1"
        + (cfg.get("type_code") or "21").zfill(2)[:2]
        + "0"  # コード区分: 0 = JIS
        + field_num(cfg.get("consignor_code", "0"), 10, "consignor_code")
        + field_text(cfg.get("consignor_name", ""), 40)
        + field_num(cfg.get("transfer_date", ""), 4, "transfer_date(MMDD)")
        + bc
        + field_text(bank_name, 15)
        + brc
        + field_text(branch_name, 15)
        + normalize_account_type(cfg.get("account_type", ""))
        + field_num(cfg.get("account_number", "0"), 7, "originator account_number")
        + " " * 17
    )
    _assert_len(rec, "header")
    return rec


def build_data(row, bank_kana, branch_kana):
    """Build one データレコード, or raise RowError with a rejection reason."""
    for f in REQUIRED_ROW_FIELDS:
        if is_illegible(row.get(f)):
            raise RowError(f"missing or illegible {f}")

    bc = field_num(row["bank_code"], 4, "bank_code")
    brc = field_num(row["branch_code"], 3, "branch_code")
    if bc not in bank_kana:
        raise RowError(f"bank_code {bc} not found in the zengin-code dataset")
    if (bc, brc) not in branch_kana:
        raise RowError(f"branch_code {bc}-{brc} not found in the zengin-code dataset")

    amount = str(row["amount"]).strip().replace(",", "")
    if not amount.isdigit() or int(amount) <= 0:
        raise RowError(f"amount must be a positive integer, got {row['amount']!r}")

    bank_name = row.get("bank_name") or bank_kana.get(bc, "")
    branch_name = row.get("branch_name") or branch_kana.get((bc, brc), "")

    rec = (
        "2"
        + bc
        + field_text(bank_name, 15)
        + brc
        + field_text(branch_name, 15)
        + "0000"  # 手形交換所番号 (unused)
        + normalize_account_type(row["account_type"])
        + field_num(row["account_number"], 7, "account_number")
        + field_text(row["recipient_kana"], 30)
        + field_num(amount, 10, "amount")
        + "0"  # 新規コード
        + " " * 10  # 顧客コード1
        + " " * 10  # 顧客コード2
        + "7"  # 振込区分: 7 = 電信振込 (telegraphic; standard for 総合振込). 8 = 文書振込.
        + " "  # 識別表示
        + " " * 7  # ダミー
    )
    _assert_len(rec, "data")
    return rec, int(amount)


def build_trailer(count, total):
    rec = "8" + field_num(count, 6, "count") + field_num(total, 12, "total") + " " * 101
    _assert_len(rec, "trailer")
    return rec


def build_end():
    rec = "9" + " " * 119
    _assert_len(rec, "end")
    return rec


def _assert_len(rec, what):
    # Records use only single-byte CP932 chars (half-width kana, ASCII, space),
    # so character length == byte length. Guard it explicitly.
    if len(rec) != 120:
        raise RowError(f"{what} record is {len(rec)} chars, expected 120")
    if len(rec.encode("cp932")) != 120:
        raise RowError(f"{what} record is not 120 bytes in CP932")


def load_rows(path):
    if path.lower().endswith(".json"):
        with open(path, encoding="utf-8") as fh:
            data = json.load(fh)
        if not isinstance(data, list):
            raise SystemExit("--rows JSON must be a list of row objects")
        return [{k: ("" if v is None else v) for k, v in r.items()} for r in data]
    with open(path, encoding="utf-8", newline="") as fh:
        return list(csv.DictReader(fh))


def _norm(value):
    return str(value or "").strip()


def _account_key(row):
    """Identity of the destination account + amount. Two rows with the same key
    are the SAME payment — a duplicate scan or a repeated page, never two
    transfers."""
    return (
        _norm(row.get("bank_code")),
        _norm(row.get("branch_code")),
        _norm(row.get("account_type")),
        _norm(row.get("account_number")),
        _norm(row.get("amount")).replace(",", ""),
    )


def _invoice_key(row):
    """Identity of the INVOICE itself (independent of how its account OCR'd).
    Strongest signal first: `invoice_number`, else payee + issue_date, else payee
    + item_description (the 名目/摘要 — what the charge is for). Two same-amount
    payments to one payee that describe DIFFERENT things keep different keys and
    are NOT merged; two with the same description collapse. Returns None when
    there is nothing identifying — such a row can only be de-duped by
    `_account_key`."""
    payee = _norm(row.get("payee_name")) or _norm(row.get("recipient_kana"))
    number = _norm(row.get("invoice_number"))
    issue = _norm(row.get("issue_date"))
    desc = _norm(row.get("item_description"))
    amount = _norm(row.get("amount")).replace(",", "")
    if number and payee:
        return ("num", payee, number, amount)
    if number:
        return ("num", number, amount)
    if payee and issue:
        return ("pi", payee, issue, amount)
    if payee and desc:
        return ("pd", payee, desc, amount)
    return None


def dedup_rows(rows):
    """Drop duplicate payments. A row is a duplicate when it repeats either the
    same destination account + amount (`_account_key`) OR the same invoice
    identity + amount (`_invoice_key`) — the latter catches the SAME invoice
    scanned twice even when the two scans OCR'd the account slightly
    differently. Returns (unique_rows, dropped) — `dropped` lists each removed
    row and the 1-based index of the row it duplicates, for the report."""
    seen_account = {}
    seen_invoice = {}
    unique = []
    dropped = []
    for i, row in enumerate(rows):
        akey = _account_key(row)
        ikey = _invoice_key(row)
        if akey in seen_account:
            dropped.append({
                "index": i + 1,
                "payee_name": row.get("payee_name", ""),
                "reason": f"duplicate of row {seen_account[akey]} (same account + amount) — not a second payment",
            })
            continue
        if ikey is not None and ikey in seen_invoice:
            dropped.append({
                "index": i + 1,
                "payee_name": row.get("payee_name", ""),
                "reason": f"duplicate of row {seen_invoice[ikey]} (same invoice + amount) — same invoice scanned twice, not a second payment",
            })
            continue
        seen_account[akey] = i + 1
        if ikey is not None:
            seen_invoice[ikey] = i + 1
        unique.append(row)
    return unique, dropped


def alternative_account_warnings(rows):
    """Flag a payee paid the SAME amount to DIFFERENT accounts — almost always
    alternative accounts on one invoice mistaken for several payments. We warn
    (the operator/skill must pick one) rather than guess which to drop."""
    from collections import defaultdict

    by_payee = defaultdict(list)
    for row in rows:
        name = _norm(row.get("payee_name")) or _norm(row.get("recipient_kana"))
        if not name:
            continue
        amount = _norm(row.get("amount")).replace(",", "")
        account = (
            _norm(row.get("bank_code")),
            _norm(row.get("branch_code")),
            _norm(row.get("account_number")),
        )
        by_payee[name].append((amount, account))

    warnings = []
    for name, entries in by_payee.items():
        accounts = {acct for _, acct in entries}
        amounts = {amt for amt, _ in entries}
        if len(entries) > 1 and len(accounts) > 1 and len(amounts) == 1:
            warnings.append(
                f"{name}: paid {len(entries)}× the same amount to {len(accounts)} different accounts "
                "— likely ALTERNATIVE accounts on one invoice (pay ONE), not separate transfers"
            )
    return warnings


def consolidate_by_account(rows):
    """Merge every payment going to the SAME destination account into ONE
    transfer, summing the amounts. A 総合振込 run normally sends one transfer per
    account (one fee), so a payee billed on several invoices is paid once.

    Groups by the full destination account (bank/branch/type/number) — NOT by
    amount — so distinct invoices to one account combine, while a payee with two
    genuinely different accounts stays two transfers. Runs AFTER `dedup_rows`, so
    duplicate scans are already gone and never double-counted in the sum.

    Returns (consolidated_rows, merges); `merges` describes each multi-invoice
    consolidation (destination, constituent invoices + amounts, combined total)
    so the skill can show the user exactly what was merged before sending.
    Single-invoice accounts pass through unchanged."""
    from collections import OrderedDict

    groups = OrderedDict()
    for row in rows:
        key = (
            _norm(row.get("bank_code")),
            _norm(row.get("branch_code")),
            _norm(row.get("account_type")),
            _norm(row.get("account_number")),
        )
        groups.setdefault(key, []).append(row)

    consolidated = []
    merges = []
    for key, members in groups.items():
        if len(members) == 1:
            consolidated.append(members[0])
            continue
        # Sum the amounts. If any member's amount is non-numeric, leave the group
        # UNconsolidated so build_data rejects the bad row individually — never
        # bury a malformed amount inside a sum.
        amounts = [_norm(m.get("amount")).replace(",", "") for m in members]
        if not all(a.isdigit() for a in amounts):
            consolidated.extend(members)
            continue
        total = sum(int(a) for a in amounts)
        base = dict(members[0])  # template: its recipient_kana is the registered name
        base["amount"] = str(total)
        consolidated.append(base)
        merges.append({
            "recipient_kana": _norm(base.get("recipient_kana")),
            "payee_name": _norm(base.get("payee_name")) or _norm(base.get("recipient_kana")),
            "total": total,
            "members": [
                {
                    "payee_name": _norm(m.get("payee_name")),
                    "invoice_number": _norm(m.get("invoice_number")),
                    "issue_date": _norm(m.get("issue_date")),
                    "item_description": _norm(m.get("item_description")),
                    "amount": int(_norm(m.get("amount")).replace(",", "")),
                }
                for m in members
            ],
        })
    return consolidated, merges


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--rows", required=True)
    ap.add_argument("--originator", required=True)
    ap.add_argument("--out", default="outputs/zengin.txt")
    ap.add_argument("--line-ending", choices=["crlf", "lf", "none"], default="crlf")
    ap.add_argument(
        "--no-dedup",
        action="store_true",
        help="Keep exact-duplicate payments (same account + amount) instead of collapsing them.",
    )
    ap.add_argument(
        "--no-consolidate",
        action="store_true",
        help="Keep one transfer per invoice instead of merging all payments to the same account into one.",
    )
    args = ap.parse_args()

    with open(args.originator, encoding="utf-8") as fh:
        cfg = json.load(fh)
    rows = load_rows(args.rows)

    # Safety net (defense in depth — the skill should already have resolved these):
    # collapse exact-duplicate payments, and warn on a payee paid the same amount
    # to several accounts (alternative accounts mistaken for multiple transfers).
    deduped = []
    if not args.no_dedup:
        rows, deduped = dedup_rows(rows)
    # Warn on alternative accounts (same amount → different accounts) BEFORE
    # consolidating, while those rows are still separate.
    alt_warnings = alternative_account_warnings(rows)
    merges = []
    if not args.no_consolidate:
        rows, merges = consolidate_by_account(rows)

    bank_kana = bank_kana_by_code()
    branch_kana = branch_kana_by_code()

    try:
        header = build_header(cfg, bank_kana, branch_kana)
    except RowError as e:
        raise SystemExit(f"originator/header config error: {e}")

    data_records = []
    rejected = []
    total = 0
    for i, row in enumerate(rows):
        try:
            rec, amount = build_data(row, bank_kana, branch_kana)
            data_records.append(rec)
            total += amount
        except RowError as e:
            rejected.append({
                "index": i + 1,
                "payee_name": row.get("payee_name", ""),
                "reason": str(e),
            })

    trailer = build_trailer(len(data_records), total)
    end = build_end()
    records = [header] + data_records + [trailer, end]

    sep = {"crlf": "\r\n", "lf": "\n", "none": ""}[args.line_ending]
    body = sep.join(records)
    if sep:
        body += sep

    out_dir = os.path.dirname(args.out)
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)
    with open(args.out, "wb") as fh:
        fh.write(body.encode("cp932"))

    # Human-readable preview.
    preview_path = args.out + ".preview.txt"
    with open(preview_path, "w", encoding="utf-8") as fh:
        fh.write(f"Zengin 総合振込 file: {args.out}\n")
        fh.write(f"accepted transfers: {len(data_records)}\n")
        fh.write(f"total amount: ¥{total:,}\n")
        fh.write(f"duplicate payments collapsed: {len(deduped)}\n")
        fh.write(f"transfers consolidated (same account): {len(merges)}\n")
        fh.write(f"rejected rows: {len(rejected)}\n")
        if merges:
            fh.write("consolidated transfers (several invoices → one transfer per account — confirm with the user):\n")
            for m in merges:
                parts = " + ".join(
                    f"{x['invoice_number'] or x['item_description'] or x['issue_date'] or '—'} ¥{x['amount']:,}"
                    for x in m["members"]
                )
                label = m["payee_name"] or m["recipient_kana"]
                fh.write(f"  • {label}: {parts} → ¥{m['total']:,} ({len(m['members'])} invoices)\n")
        if alt_warnings:
            fh.write("alternative-account warnings (review — possible over-payment):\n")
            for w in alt_warnings:
                fh.write(f"  ⚠ {w}\n")
        fh.write("-" * 60 + "\n")
        for rec in records:
            fh.write(rec + "\n")

    # Rejected-rows report — both build rejections and collapsed duplicates, so
    # nothing silently disappears from the input.
    rejected_path = args.out + ".rejected.csv"
    with open(rejected_path, "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=["index", "payee_name", "reason"])
        w.writeheader()
        for r in rejected:
            w.writerow(r)
        for r in deduped:
            w.writerow(r)

    # Consolidation report — one line per constituent invoice, mapping it to the
    # combined transfer it was rolled into, so the merge is fully auditable and
    # the skill can show the user exactly what it merged.
    consolidated_path = args.out + ".consolidated.csv"
    if merges:
        with open(consolidated_path, "w", encoding="utf-8", newline="") as fh:
            w = csv.DictWriter(
                fh,
                fieldnames=[
                    "payee_name", "recipient_kana", "invoice_number", "issue_date",
                    "item_description", "amount", "combined_total", "invoices_in_transfer",
                ],
            )
            w.writeheader()
            for m in merges:
                for x in m["members"]:
                    w.writerow({
                        "payee_name": x["payee_name"] or m["payee_name"],
                        "recipient_kana": m["recipient_kana"],
                        "invoice_number": x["invoice_number"],
                        "issue_date": x["issue_date"],
                        "item_description": x["item_description"],
                        "amount": x["amount"],
                        "combined_total": m["total"],
                        "invoices_in_transfer": len(m["members"]),
                    })

    summary = {
        "out": args.out,
        "preview": preview_path,
        "rejected_report": rejected_path,
        "consolidated_report": consolidated_path if merges else None,
        "accepted": len(data_records),
        "rejected": len(rejected),
        "deduplicated": len(deduped),
        "consolidated": len(merges),
        "consolidations": [
            {
                "payee_name": m["payee_name"],
                "recipient_kana": m["recipient_kana"],
                "combined_total": m["total"],
                "invoices": len(m["members"]),
                "members": m["members"],
            }
            for m in merges
        ],
        "alternative_account_warnings": alt_warnings,
        "total_amount": total,
        "record_count": len(records),
    }
    json.dump(summary, sys.stdout, ensure_ascii=False, indent=2)
    sys.stdout.write("\n")
    if deduped:
        sys.stderr.write(
            f"\nℹ {len(deduped)} duplicate payment(s) collapsed (same account + amount) — see {rejected_path}.\n"
        )
    if merges:
        merged_invoices = sum(len(m["members"]) for m in merges)
        sys.stderr.write(
            f"\nℹ {merged_invoices} invoice(s) consolidated into {len(merges)} transfer(s) "
            f"(one per account) — CONFIRM the merge with the user before sending; see {consolidated_path}:\n"
        )
        for m in merges:
            label = m["payee_name"] or m["recipient_kana"]
            sys.stderr.write(f"  - {label}: {len(m['members'])} invoices → ¥{m['total']:,}\n")
    if alt_warnings:
        sys.stderr.write(
            f"\n⚠ {len(alt_warnings)} payee(s) paid the same amount to several accounts — "
            "likely alternative accounts (pay ONE). Review before sending:\n"
        )
        for w in alt_warnings:
            sys.stderr.write(f"  - {w}\n")
    if rejected:
        sys.stderr.write(
            f"\n⚠ {len(rejected)} row(s) rejected — see {rejected_path}. "
            "Fix the source (do not guess) and re-run to include them.\n"
        )


if __name__ == "__main__":
    main()
