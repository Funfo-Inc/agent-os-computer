"""Shared helpers for the Zengin skill scripts: dataset loading, name
normalization, and zenkaku->hankaku katakana conversion.

Python standard library only (no pip). Used by `zengin_lookup.py` and
`build_zengin.py`, which live in the same directory (so a plain `import
zengin_common` works when run as `python3 skills/zengin/scripts/<script>.py`).
"""

import csv
import os
import re

DATA_DIR = os.path.join(os.path.dirname(__file__), "..", "references", "zengin-code")

# --- zenkaku (full-width) katakana -> hankaku (half-width) katakana ----------
# The 全銀 format requires half-width katakana for all name fields. NFKC would go
# the WRONG way (half->full), so we map explicitly. Voiced/semi-voiced kana
# decompose into base + ﾞ / base + ﾟ.

_KANA_BASE = {
    "ア": "ｱ", "イ": "ｲ", "ウ": "ｳ", "エ": "ｴ", "オ": "ｵ",
    "カ": "ｶ", "キ": "ｷ", "ク": "ｸ", "ケ": "ｹ", "コ": "ｺ",
    "サ": "ｻ", "シ": "ｼ", "ス": "ｽ", "セ": "ｾ", "ソ": "ｿ",
    "タ": "ﾀ", "チ": "ﾁ", "ツ": "ﾂ", "テ": "ﾃ", "ト": "ﾄ",
    "ナ": "ﾅ", "ニ": "ﾆ", "ヌ": "ﾇ", "ネ": "ﾈ", "ノ": "ﾉ",
    "ハ": "ﾊ", "ヒ": "ﾋ", "フ": "ﾌ", "ヘ": "ﾍ", "ホ": "ﾎ",
    "マ": "ﾏ", "ミ": "ﾐ", "ム": "ﾑ", "メ": "ﾒ", "モ": "ﾓ",
    "ヤ": "ﾔ", "ユ": "ﾕ", "ヨ": "ﾖ",
    "ラ": "ﾗ", "リ": "ﾘ", "ル": "ﾙ", "レ": "ﾚ", "ロ": "ﾛ",
    "ワ": "ﾜ", "ヰ": "ｲ", "ヱ": "ｴ", "ヲ": "ｦ", "ン": "ﾝ",
    "ァ": "ｧ", "ィ": "ｨ", "ゥ": "ｩ", "ェ": "ｪ", "ォ": "ｫ",
    "ッ": "ｯ", "ャ": "ｬ", "ュ": "ｭ", "ョ": "ｮ",
    "ー": "ｰ", "・": "･", "、": "､", "。": "｡", "「": "｢", "」": "｣",
    "　": " ",
}
_KANA_VOICED = {
    "ガ": "ｶ", "ギ": "ｷ", "グ": "ｸ", "ゲ": "ｹ", "ゴ": "ｺ",
    "ザ": "ｻ", "ジ": "ｼ", "ズ": "ｽ", "ゼ": "ｾ", "ゾ": "ｿ",
    "ダ": "ﾀ", "ヂ": "ﾁ", "ヅ": "ﾂ", "デ": "ﾃ", "ド": "ﾄ",
    "バ": "ﾊ", "ビ": "ﾋ", "ブ": "ﾌ", "ベ": "ﾍ", "ボ": "ﾎ",
    "ヴ": "ｳ",
}
_KANA_SEMI = {"パ": "ﾊ", "ピ": "ﾋ", "プ": "ﾌ", "ペ": "ﾍ", "ポ": "ﾎ"}


# Dash-like characters all mean the prolonged-sound mark (長音 ｰ) in a katakana
# name. OCR and operators use these interchangeably; folding them to the
# half-width ｰ avoids false rejections without changing a digit or identity.
_DASHES = "ー‐‑‒–—―−－ー"


def _normalize_dashes(s):
    return "".join("ｰ" if ch in _DASHES else ch for ch in s)


def _hira_to_kata(s):
    out = []
    for ch in s:
        o = ord(ch)
        if 0x3041 <= o <= 0x3096:  # hiragana -> katakana
            out.append(chr(o + 0x60))
        else:
            out.append(ch)
    return "".join(out)


def to_hankaku_kana(s):
    """Convert a name to half-width katakana for a 全銀 name field.

    Hiragana -> katakana -> half-width kana; full-width ASCII letters/digits ->
    half-width and uppercased; full-width space -> half-width. Characters with no
    mapping are passed through (the caller validates the allowed-character set).
    """
    if s is None:
        return ""
    s = _normalize_dashes(str(s))
    s = _hira_to_kata(s)
    out = []
    for ch in s:
        if ch in _KANA_BASE:
            out.append(_KANA_BASE[ch])
        elif ch in _KANA_VOICED:
            out.append(_KANA_VOICED[ch] + "ﾞ")
        elif ch in _KANA_SEMI:
            out.append(_KANA_SEMI[ch] + "ﾟ")
        elif "Ａ" <= ch <= "Ｚ":  # full-width upper
            out.append(chr(ord(ch) - 0xFEE0))
        elif "ａ" <= ch <= "ｚ":  # full-width lower -> upper
            out.append(chr(ord(ch) - 0xFEE0).upper())
        elif "０" <= ch <= "９":  # full-width digit
            out.append(chr(ord(ch) - 0xFEE0))
        elif "a" <= ch <= "z":
            out.append(ch.upper())
        else:
            out.append(ch)
    return "".join(out)


# Allowed characters in a 全銀 name field: half-width katakana (incl. ﾞﾟ),
# digits, uppercase ASCII, space, and a small punctuation set.
_ALLOWED_NAME = set(
    "ｦｧｨｩｪｫｬｭｮｯｰｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝﾞﾟ"
    "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ "
    "()｢｣.-/,"
)


def disallowed_chars(s):
    """Return the sorted set of characters in `s` not allowed in a name field."""
    return sorted({ch for ch in s if ch not in _ALLOWED_NAME})


def normalize_name_key(s):
    """A loose key for matching bank/branch names: drop the common legal-entity
    and institution suffixes/whitespace so 'みずほ銀行' ~ 'みずほ'."""
    if s is None:
        return ""
    s = str(s)
    s = _hira_to_kata(s)
    for token in ("銀行", "信用金庫", "信用組合", "信金", "農業協同組合", "農協",
                  "労働金庫", "労金", "株式会社", "（株）", "(株)", "ｶﾌﾞｼｷｶﾞｲｼﾔ"):
        s = s.replace(token, "")
    s = re.sub(r"\s+", "", s)
    return s.strip()


def _read_csv(name):
    # Plain (uncompressed) UTF-8 CSV. The dataset is intentionally NOT gzipped:
    # the skill-publish pipeline mis-classifies a `.gz` as a text file and
    # utf-8-round-trips it, which destroys the binary gzip bytes. A plain CSV is
    # already valid UTF-8, so it survives publish + materialization intact.
    path = os.path.join(DATA_DIR, name)
    with open(path, "rt", encoding="utf-8", newline="") as fh:
        return list(csv.DictReader(fh))


def load_banks():
    """List of {code, name, kana}."""
    return _read_csv("banks.csv")


def load_branches():
    """List of {bank_code, code, name, kana}."""
    return _read_csv("branches.csv")


def bank_kana_by_code():
    return {b["code"]: b["kana"] for b in load_banks()}


def branch_kana_by_code():
    return {(b["bank_code"], b["code"]): b["kana"] for b in load_branches()}
