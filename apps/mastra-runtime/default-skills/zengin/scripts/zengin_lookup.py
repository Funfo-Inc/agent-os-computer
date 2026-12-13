#!/usr/bin/env python3
"""Look up 金融機関コード / 支店コード from the bundled zengin-code dataset.

Usage:
  python3 skills/zengin/scripts/zengin_lookup.py --bank "みずほ銀行"
  python3 skills/zengin/scripts/zengin_lookup.py --bank "みずほ" --branch "新宿"
  python3 skills/zengin/scripts/zengin_lookup.py --bank-code 0001 --branch "東京営業部"

Prints JSON. Matching is fuzzy (institution suffixes and whitespace are ignored,
hiragana is folded to katakana), so it returns RANKED CANDIDATES — never a guess.
When several candidates tie, the agent must confirm with the source document
rather than assume the first. Standard library only.
"""

import argparse
import json
import sys

from zengin_common import (
    load_banks,
    load_branches,
    normalize_name_key,
)


def _rank(query, entries, name_fields):
    """Return entries scored against `query` by normalized-key match."""
    qkey = normalize_name_key(query)
    if not qkey:
        return []
    scored = []
    for e in entries:
        keys = [normalize_name_key(e[f]) for f in name_fields if e.get(f)]
        best = 0
        for k in keys:
            if not k:
                continue
            if k == qkey:
                best = max(best, 3)
            elif k.startswith(qkey) or qkey.startswith(k):
                best = max(best, 2)
            elif qkey in k or k in qkey:
                best = max(best, 1)
        if best:
            scored.append((best, e))
    scored.sort(key=lambda x: (-x[0], x[1].get("code", "")))
    return [e for _, e in scored]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--bank", help="Bank name (kanji/kana/hira)")
    ap.add_argument("--bank-code", help="Known 4-digit bank code")
    ap.add_argument("--branch", help="Branch name (kanji/kana/hira)")
    ap.add_argument("--limit", type=int, default=5)
    args = ap.parse_args()

    banks = load_banks()
    result = {"bank_candidates": [], "branch_candidates": []}

    bank_codes = []
    if args.bank_code:
        match = next((b for b in banks if b["code"] == args.bank_code.zfill(4)), None)
        if match:
            result["bank_candidates"] = [match]
            bank_codes = [match["code"]]
    elif args.bank:
        ranked = _rank(args.bank, banks, ["name", "kana"])[: args.limit]
        result["bank_candidates"] = ranked
        bank_codes = [b["code"] for b in ranked]

    if args.branch and bank_codes:
        branches = load_branches()
        # Only consider branches of the candidate bank(s) — the top one unless a
        # code was given explicitly.
        scope = bank_codes if args.bank_code else bank_codes[:1]
        pool = [b for b in branches if b["bank_code"] in scope]
        ranked = _rank(args.branch, pool, ["name", "kana"])[: args.limit]
        result["branch_candidates"] = ranked

    json.dump(result, sys.stdout, ensure_ascii=False, indent=2)
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()
