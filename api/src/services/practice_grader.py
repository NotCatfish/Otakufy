from __future__ import annotations

import base64
import os
import re
from typing import Any, Optional

from src.services.data_loader import dumps_json_bytes, loads_json_bytes

_STRIPPED_CARD_FIELDS = {
    "correct_answer",
    "answer",
    "readings",
    "meanings",
    "senses",
    "example_ja",
    "example_ro",
    "example_en",
    "dialogue",
    "explanation",
}

_LEVEL_XP_MAP = {"N4": 11, "N3": 13, "N2": 16, "N1": 20}
_QUESTION_XP_MAP = {"N5": 1, "N4": 2, "N3": 3, "N2": 4, "N1": 5, "Hiragana": 1, "Katakana": 1, "Kana": 1}


def calculate_question_xp(card: dict, category: str, fallback_level: Optional[str] = None) -> int:
    """Return whole-integer XP per correct question (Kana/N5=1, N4=2, N3=3, N2=4, N1=5)."""
    cat = (category or "").strip().lower()
    if cat == "kana":
        return 1
    lvl = str((card or {}).get("jlpt_level") or fallback_level or "N5").strip()
    return int(_QUESTION_XP_MAP.get(lvl, _QUESTION_XP_MAP.get(lvl.upper(), 1)))
_IGNORED_ENGLISH_WORDS = {"to", "a", "an", "the", "some", "something", "someone"}
_PUNCT_RE = re.compile(r"[.,;:!?/\\\-_()\[\]{}|~～]")
_WS_RE = re.compile(r"\s+")

_ROMAJI_MAP = {
    "ltsu": "っ", "xtsu": "っ",
    "kya": "きゃ", "kyu": "きゅ", "kyo": "きょ",
    "sha": "しゃ", "shi": "し", "shu": "しゅ", "sho": "しょ", "sya": "しゃ", "syu": "しゅ", "syo": "しょ",
    "cha": "ちゃ", "chi": "ち", "chu": "ちゅ", "cho": "ちょ", "tya": "ちゃ", "tyu": "ちゅ", "tyo": "ちょ",
    "nya": "にゃ", "nyu": "にゅ", "nyo": "にょ",
    "hya": "ひゃ", "hyu": "ひゅ", "hyo": "ひょ",
    "mya": "みゃ", "myu": "みゅ", "myo": "みょ",
    "rya": "りゃ", "ryu": "りゅ", "ryo": "りょ",
    "gya": "ぎゃ", "gyu": "ぎゅ", "gyo": "ぎょ",
    "jya": "じゃ", "jyu": "じゅ", "jyo": "じょ", "zya": "じゃ", "zyu": "じゅ", "zyo": "じょ",
    "bya": "びゃ", "byu": "びゅ", "byo": "びょ",
    "pya": "ぴゃ", "pyu": "ぴゅ", "pyo": "ぴょ",
    "tsu": "つ", "dzu": "づ",
    "ja": "じゃ", "ji": "じ", "ju": "じゅ", "jo": "じょ",
    "fa": "ふぁ", "fi": "ふぃ", "fu": "ふ", "fe": "ふぇ", "fo": "ふぉ", "fyu": "ふゅ",
    "wi": "うぃ", "we": "うぇ",
    "va": "ゔぁ", "vi": "ゔぃ", "vu": "ゔ", "ve": "ゔぇ", "vo": "ゔぉ",
    "she": "しぇ", "je": "じぇ", "che": "ちぇ",
    "thi": "てぃ", "dhi": "でぃ", "twu": "とぅ", "dwu": "どぅ", "thu": "てゅ", "dhu": "でゅ",
    "tsa": "つぁ", "tsi": "つぃ", "tse": "つぇ", "tso": "つぉ",
    "kwa": "くぁ", "kwi": "くぃ", "kwe": "くぇ", "kwo": "くぉ", "gwa": "ぐぁ",
    "ka": "か", "ki": "き", "ku": "く", "ke": "け", "ko": "こ",
    "sa": "さ", "si": "し", "su": "す", "se": "せ", "so": "そ",
    "ta": "た", "ti": "ち", "tu": "つ", "te": "て", "to": "と",
    "na": "な", "ni": "に", "nu": "ぬ", "ne": "ね", "no": "の",
    "ha": "は", "hi": "ひ", "hu": "ふ", "he": "へ", "ho": "ほ",
    "ma": "ま", "mi": "み", "mu": "む", "me": "め", "mo": "も",
    "ya": "や", "yu": "ゆ", "yo": "よ",
    "ra": "ら", "ri": "り", "ru": "る", "re": "れ", "ro": "ろ",
    "wa": "わ", "wi": "ゐ", "we": "ゑ", "wo": "を",
    "ga": "が", "gi": "ぎ", "gu": "ぐ", "ge": "げ", "go": "ご",
    "za": "ざ", "zi": "じ", "zu": "ず", "ze": "ぜ", "zo": "ぞ",
    "da": "だ", "di": "ぢ", "du": "づ", "de": "で", "do": "ど",
    "ba": "ば", "bi": "び", "bu": "ぶ", "be": "べ", "bo": "ぼ",
    "pa": "ぱ", "pi": "ぴ", "pu": "ぷ", "pe": "ぺ", "po": "ぽ",
    "la": "ぁ", "li": "ぃ", "lu": "ぅ", "le": "ぇ", "lo": "ぉ",
    "xa": "ぁ", "xi": "ぃ", "xu": "ぅ", "xe": "ぇ", "xo": "ぉ",
    "a": "あ", "i": "い", "u": "う", "e": "え", "o": "お",
    "-": "ー",
}


def strip_practice_card_answers(card: dict) -> dict:
    """Return a shallow copy of a practice card with answer/reveal fields removed."""
    return {k: v for k, v in card.items() if k not in _STRIPPED_CARD_FIELDS}


def romaji_to_kana(text: str) -> str:
    """Convert lowercase ASCII romaji to hiragana matching wanakana.toKana behavior."""
    s = (text or "").lower()
    out: list[str] = []
    i = 0
    n = len(s)
    while i < n:
        ch = s[i]
        # Non-ASCII or punctuation passes through unchanged
        if not ("a" <= ch <= "z" or ch in ("-", "'")):
            out.append(ch)
            i += 1
            continue

        # Handle 'n' / 'nn' / "n'"
        if ch == "n":
            if i + 1 < n and s[i + 1] in ("n", "'"):
                out.append("ん")
                i += 2
                continue
            if i + 1 >= n or (s[i + 1] not in "aeiouy" and "a" <= s[i + 1] <= "z"):
                out.append("ん")
                i += 1
                continue
            if i + 1 < n and not ("a" <= s[i + 1] <= "z"):
                out.append("ん")
                i += 1
                continue

        # Handle double consonant sokuon (kk, ss, tt, pp, etc., excluding nn)
        if i + 1 < n and ch == s[i + 1] and ch in "bcdfghjklmpqrstvwxyz":
            out.append("っ")
            i += 1
            continue

        matched = False
        for length in (4, 3, 2, 1):
            chunk = s[i : i + length]
            kana = _ROMAJI_MAP.get(chunk)
            if kana is not None:
                out.append(kana)
                i += length
                matched = True
                break
        if not matched:
            out.append(ch)
            i += 1
    return "".join(out)


def damerau_levenshtein(a: str, b: str) -> int:
    al, bl = len(a), len(b)
    if al == 0:
        return bl
    if bl == 0:
        return al
    prev_prev = list(range(bl + 1))
    prev = list(range(bl + 1))
    curr = [0] * (bl + 1)
    for i in range(1, al + 1):
        curr[0] = i
        ai = a[i - 1]
        ai_prev = a[i - 2] if i > 1 else ""
        for j in range(1, bl + 1):
            bj = b[j - 1]
            cost = 0 if ai == bj else 1
            val = min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost)
            if i > 1 and j > 1 and ai == b[j - 2] and ai_prev == bj:
                val = min(val, prev_prev[j - 2] + cost)
            curr[j] = val
        prev_prev, prev, curr = prev, curr, prev_prev
    return prev[bl]


def _is_typo_token_match(user_tok: str, target_tok: str) -> bool:
    if user_tok == target_tok:
        return True
    max_len = max(len(user_tok), len(target_tok))
    if max_len <= 3:
        return False
    max_allowed = 1 if max_len <= 6 else 2
    if abs(len(user_tok) - len(target_tok)) > max_allowed:
        return False
    return damerau_levenshtein(user_tok, target_tok) <= max_allowed


def _normalize_phrase(raw: str) -> str:
    cleaned = _PUNCT_RE.sub(" ", str(raw or ""))
    return _WS_RE.sub(" ", cleaned).strip().lower()


def validate_kanji_field(user_input: str, correct_list: list[str], is_reading: bool = False) -> bool:
    """Mirror web/src/features/practice/utils/validationUtils.js validateField semantics."""
    normalized_input = _normalize_phrase(user_input)
    if not normalized_input:
        return False

    if is_reading:
        normalized_input = romaji_to_kana(normalized_input)

    valid_answers: list[str] = []
    for ans in correct_list or []:
        for part in str(ans).split(","):
            norm = _normalize_phrase(part)
            if norm:
                valid_answers.append(norm)

    if normalized_input in valid_answers:
        return True

    user_tokens = [t for t in normalized_input.split(" ") if t and t not in _IGNORED_ENGLISH_WORDS]
    if not user_tokens:
        return False

    for valid_ans in valid_answers:
        ans_tokens = [t for t in valid_ans.split(" ") if t and t not in _IGNORED_ENGLISH_WORDS]
        if len(user_tokens) == len(ans_tokens) and all(t in ans_tokens for t in user_tokens):
            return True
        if not is_reading and len(user_tokens) == len(ans_tokens):
            if all(any(_is_typo_token_match(u_tok, a_tok) for a_tok in ans_tokens) for u_tok in user_tokens):
                return True
    return False


def calculate_card_xp(card: dict, fallback_level: Optional[str] = None, is_partial: bool = False) -> int:
    jlpt = card.get("jlpt_level") or fallback_level or "N5"
    base_xp = _LEVEL_XP_MAP.get(jlpt, 10)
    return (base_xp // 2) if is_partial else base_xp


def _parse_json_field(val: Any, default: Any) -> Any:
    if val is None:
        return default
    if isinstance(val, str):
        try:
            return loads_json_bytes(val)
        except Exception:
            return default
    return val


def build_card_reveal(card: dict, category: str, sub_key: Optional[str] = None) -> dict:
    """Construct reveal payload matching what FlashcardView expects post-submission."""
    cat = (category or "").strip().lower()
    example = None
    if card.get("example_ja"):
        example = {
            "ja": card.get("example_ja"),
            "ro": card.get("example_ro"),
            "en": card.get("example_en"),
        }

    if cat == "listening":
        return {
            "answer": card.get("answer"),
            "dialogue": card.get("dialogue") or [],
            "explanation": card.get("explanation"),
        }
    if cat == "comprehension":
        sub_a = _parse_json_field(card.get("correct_answer"), {})
        ans = sub_a.get(sub_key) if isinstance(sub_a, dict) and sub_key else card.get("correct_answer")
        return {"answer": ans}
    if cat in ("vocabulary", "grammar"):
        return {
            "answer": card.get("correct_answer"),
            "example": example,
        }

    # kanji
    senses = _parse_json_field(card.get("senses"), [])
    return {
        "reading": card.get("readings") or [],
        "meaning": card.get("meanings") or [],
        "senses": senses if isinstance(senses, list) else [],
        "example": example,
    }


def _derive_kanji_xorshift_seed(item_id: str, salt: bytes) -> int:
    h = 0x811C9DC5
    prefix = f"otakufy-k:{item_id}:".encode("utf-8")
    for b in prefix + salt:
        h = ((h ^ b) * 0x01000193) & 0xFFFFFFFF
    return h or 0x6D2B79F5


def obfuscate_answer_blob(payload: dict, item_id: str) -> str:
    """Obfuscate a reveal/answer payload with a per-card random salt (light anti-cheat XOR)."""
    plain = dumps_json_bytes(payload)
    salt = os.urandom(8)
    x = _derive_kanji_xorshift_seed(str(item_id), salt)
    out = bytearray(len(plain))
    for i, b in enumerate(plain):
        x ^= (x << 13) & 0xFFFFFFFF
        x ^= (x >> 17) & 0xFFFFFFFF
        x ^= (x << 5) & 0xFFFFFFFF
        out[i] = b ^ (x & 0xFF)
    return base64.b64encode(salt + bytes(out)).decode("ascii")


def obfuscate_kanji_answer_blob(card: dict, item_id: str) -> str:
    """Obfuscate a Kanji/Kana card's reveal payload with a per-card random salt."""
    return obfuscate_answer_blob(build_card_reveal(card, "kanji"), str(item_id))


def build_guest_obfuscated_card(card: dict, category: str) -> dict:
    """Strip plaintext answers from a card and attach a salted obfuscated `_ab` blob for client grading."""
    cat = (category or card.get("_source") or "kanji").strip().lower()
    if cat == "all":
        cat = str(card.get("_source") or "kanji").strip().lower()
    stripped = strip_practice_card_answers(card)
    item_id = str(card.get("id") or "")
    if not item_id:
        return stripped
    if cat == "comprehension":
        sub_a = _parse_json_field(card.get("correct_answer"), {})
        blob_payload = {"answers": sub_a if isinstance(sub_a, dict) else {}}
    else:
        blob_payload = build_card_reveal(card, cat)
    stripped["_ab"] = obfuscate_answer_blob(blob_payload, item_id)
    return stripped


def grade_practice_card(
    card: dict,
    category: str,
    *,
    reading_input: str = "",
    meaning_input: str = "",
    selected_option: Optional[str] = None,
    skip_english: bool = False,
    sub_key: Optional[str] = None,
) -> tuple[str, bool, bool, dict]:
    """Grade user response against authoritative private card data.

    Returns (outcome, is_reading_correct, is_meaning_correct, reveal_payload).
    """
    cat = (category or "").strip().lower()
    reveal = build_card_reveal(card, cat, sub_key=sub_key)

    if cat in ("vocabulary", "grammar", "comprehension", "listening"):
        expected = reveal.get("answer")
        is_ok = selected_option is not None and expected is not None and str(selected_option) == str(expected)
        return ("correct" if is_ok else "incorrect"), False, False, reveal

    # Kanji / Kana reading (+ optional meaning for kanji)
    readings = reveal.get("reading") or []
    meanings = reveal.get("meaning") or []
    is_reading_ok = validate_kanji_field(reading_input, readings, is_reading=True) if reading_input.strip() else False
    if cat == "kana":
        outcome = "correct" if is_reading_ok else "incorrect"
        return outcome, is_reading_ok, False, reveal

    is_meaning_ok = validate_kanji_field(meaning_input, meanings, is_reading=False) if meaning_input.strip() else False

    if skip_english and not meaning_input.strip():
        is_card_ok = is_reading_ok
    else:
        is_card_ok = is_reading_ok and is_meaning_ok

    if is_card_ok:
        outcome = "correct"
    elif is_reading_ok or is_meaning_ok:
        outcome = "partial"
    else:
        outcome = "incorrect"
    return outcome, is_reading_ok, is_meaning_ok, reveal
