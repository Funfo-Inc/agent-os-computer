#!/usr/bin/env python3
"""Deterministic daily-sales reconciliation check.

Compares a store's submitted per-channel totals (A cash / B card / C qr)
against the POS system's totals (D) and prints a JSON report. Pure stdlib.

Usage:
    python3 reconcile.py check.json
    cat check.json | python3 reconcile.py

Input JSON:
{
  "date": "2026-07-04",            # required, YYYY-MM-DD
  "store_id": "main",              # optional
  "submitted": {                    # amounts read from the store's documents
    "cash": 52300,                  # A — remittance slip; null/absent = not submitted
    "card": 148200,                 # B — daily settlement slip (or processor API)
    "qr": 21150                     # C — payment-app screenshot (PayPay etc.)
  },
  "pos": {                          # D — POS totals (funfo_pos_daily_sales or manual)
    "cash": 52300, "card": 148200, "qr": 20150
  },
  "tolerance": 0                    # optional, max abs per-channel delta (default 0)
}

Output JSON (stdout):
{
  "date": ..., "store_id": ...,
  "channels": {
    "cash": {"submitted": 52300, "pos": 52300, "delta": 0, "ok": true},
    ...
  },
  "issues": ["qr: submitted 21150, POS 20150, delta +1000 exceeds tolerance 0"],
  "totals": {"submitted": 221650, "pos": 220650, "delta": 1000},
  "matched": false
}

A channel missing on both sides is skipped. A channel present on one side
only is a mismatch (issue) — the store submitted a channel the POS doesn't
show, or the POS has sales the store didn't submit.
"""

import json
import sys

CHANNELS = ("cash", "card", "qr")


def to_amount(value, label):
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"{label} must be a number or null, got {value!r}")
    if isinstance(value, float) and not value.is_integer():
        # Yen amounts are integral; a fractional value is almost always a
        # misread — refuse instead of rounding silently.
        raise ValueError(f"{label} must be an integral amount, got {value!r}")
    return int(value)


def main():
    if len(sys.argv) > 1:
        with open(sys.argv[1], "r", encoding="utf-8") as fh:
            data = json.load(fh)
    else:
        data = json.load(sys.stdin)

    date = data.get("date")
    if not isinstance(date, str) or not date:
        raise ValueError("'date' is required (YYYY-MM-DD)")
    submitted = data.get("submitted") or {}
    pos = data.get("pos") or {}
    tolerance = to_amount(data.get("tolerance", 0), "tolerance") or 0
    if tolerance < 0:
        raise ValueError("'tolerance' must be >= 0")

    channels = {}
    issues = []
    total_submitted = 0
    total_pos = 0
    matched = True

    for name in CHANNELS:
        sub = to_amount(submitted.get(name), f"submitted.{name}")
        ref = to_amount(pos.get(name), f"pos.{name}")
        if sub is None and ref is None:
            continue
        entry = {"submitted": sub, "pos": ref, "delta": None, "ok": False}
        if sub is None:
            issues.append(
                f"{name}: POS shows {ref} but the store did not submit this channel"
            )
            total_pos += ref
        elif ref is None:
            issues.append(
                f"{name}: store submitted {sub} but the POS has no data for this channel"
            )
            total_submitted += sub
        else:
            delta = sub - ref
            entry["delta"] = delta
            entry["ok"] = abs(delta) <= tolerance
            total_submitted += sub
            total_pos += ref
            if not entry["ok"]:
                issues.append(
                    f"{name}: submitted {sub}, POS {ref}, delta {delta:+d} exceeds tolerance {tolerance}"
                )
        matched = matched and entry["ok"]
        channels[name] = entry

    if not channels:
        raise ValueError("no channel has data on either side — nothing to reconcile")

    report = {
        "date": date,
        "store_id": data.get("store_id"),
        "tolerance": tolerance,
        "channels": channels,
        "issues": issues,
        "totals": {
            "submitted": total_submitted,
            "pos": total_pos,
            "delta": total_submitted - total_pos,
        },
        "matched": matched,
    }
    json.dump(report, sys.stdout, ensure_ascii=False, indent=2)
    print()


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, json.JSONDecodeError) as exc:
        json.dump({"error": str(exc)}, sys.stdout, ensure_ascii=False)
        print()
        sys.exit(1)
