import asyncio
import json
import re
import struct
from pathlib import Path
from typing import Optional
from urllib.parse import parse_qs, urlparse

import edge_tts
from fastapi import APIRouter, Body, HTTPException, Query, Request
from fastapi.responses import FileResponse, RedirectResponse, Response
from src.config.settings import settings

router = APIRouter(prefix="/listening", tags=["listening"])

REPO_ROOT = Path(__file__).resolve().parents[3]
API_ROOT = Path(__file__).resolve().parents[2]
DATA_PATH = (
    API_ROOT / "data" / "listening_questions.json"
    if (API_ROOT / "data" / "listening_questions.json").exists()
    else REPO_ROOT / "data_pipeline" / "json" / "listening_questions.json"
)
_DEFAULT_CACHE_DIR = API_ROOT / ".cache" / "listening"
try:
    _DEFAULT_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    CACHE_DIR = _DEFAULT_CACHE_DIR
except OSError:
    CACHE_DIR = Path("/tmp/otakufy_listening_cache")
DEMO_BANK_PATH = API_ROOT / "data" / "demo_bank.json"

import json as _json
from fastapi import Depends
from src.config.security import RateLimiter, get_optional_verified_user, verify_csrf_token
from src.services.data_loader import BoundedBytesCache, dumps_json_bytes, read_data_json

VALID_LISTENING_LEVELS = {"N5", "N4", "N3", "N2", "N1", "RANDOM", "GLOBAL", "ALL"}
VALID_LISTENING_QTYPES = {
    "task_comprehension",
    "key_point",
    "outline",
    "utterance",
    "quick_response",
    "integrated",
    "random",
    "all",
}

_DEMO_BANK: Optional[dict] = None
_ALLOWED_DEMO_LISTENING_IDS: Optional[set] = None
_GUEST_QUESTIONS_BYTES_CACHE = BoundedBytesCache(maxsize=128)
PUBLIC_LISTENING_CACHE_HEADERS = {
    "Cache-Control": "public, s-maxage=300, stale-while-revalidate=86400",
    "CDN-Cache-Control": "public, s-maxage=300, stale-while-revalidate=86400",
    "Vary": "Authorization",
}


def _load_demo_bank() -> tuple[dict, set]:
    global _DEMO_BANK, _ALLOWED_DEMO_LISTENING_IDS
    if _DEMO_BANK is None:
        data = read_data_json("demo_bank.json")
        if data is not None:
            _DEMO_BANK = data
        else:
            _DEMO_BANK = {"demo_limit": 30, "practice": {}, "demo_exams": {}, "allowed_demo_listening_ids": []}
        _ALLOWED_DEMO_LISTENING_IDS = set(str(x) for x in (_DEMO_BANK.get("allowed_demo_listening_ids") or []))
    return _DEMO_BANK, _ALLOWED_DEMO_LISTENING_IDS or set()


def _filter_demo_questions(level: Optional[str], question_type: Optional[str]) -> list:
    demo_bank, _ = _load_demo_bank()
    practice = demo_bank.get("practice") or {}
    if level:
        items = list(practice.get(f"listening_{level.upper()}", []))
    else:
        items = []
        for lvl in ("N5", "N4", "N3", "N2", "N1"):
            items.extend(practice.get(f"listening_{lvl}", []))
    if question_type and question_type.lower() not in ("random", "all"):
        qtype = question_type.lower()
        items = [q for q in items if q.get("question_type") == qtype]
    return items[:30]

_QUESTIONS_CACHE: Optional[list[dict]] = None
_QUESTIONS_BY_ID: Optional[dict[str, dict]] = None

VOICE_MAP = {
    "Narrator": "ja-JP-NanamiNeural",
    "Question": "ja-JP-NanamiNeural",
    "F": "ja-JP-NanamiNeural",
    "M": "ja-JP-KeitaNeural",
}


def _load_questions() -> list[dict]:
    global _QUESTIONS_CACHE, _QUESTIONS_BY_ID
    if _QUESTIONS_CACHE is None:
        rows = read_data_json("listening_questions.json")
        if rows is None:
            _QUESTIONS_CACHE = []
            _QUESTIONS_BY_ID = {}
        else:
            _QUESTIONS_CACHE = rows
            _QUESTIONS_BY_ID = {q["id"]: q for q in _QUESTIONS_CACHE}
    return _QUESTIONS_CACHE


def _filter_questions(level: Optional[str], question_type: Optional[str]) -> list[dict]:
    items = _load_questions()
    if level and level.upper() not in ("RANDOM", "GLOBAL", "ALL"):
        lvl = level.upper()
        items = [q for q in items if q.get("jlpt_level") == lvl]
    if question_type and question_type.lower() not in ("random", "all"):
        qtype = question_type.lower()
        items = [q for q in items if q.get("question_type") == qtype]
    return items


def _validate_listening_filters(level: Optional[str], question_type: Optional[str]) -> tuple[Optional[str], Optional[str]]:
    norm_level = level.strip().upper() if level and level.strip() else None
    if norm_level is not None and norm_level not in VALID_LISTENING_LEVELS:
        raise HTTPException(status_code=400, detail="Unsupported listening level")
    norm_qtype = question_type.strip().lower() if question_type and question_type.strip() else None
    if norm_qtype is not None and norm_qtype not in VALID_LISTENING_QTYPES:
        raise HTTPException(status_code=400, detail="Unsupported listening question_type")
    return norm_level, norm_qtype


@router.get("/count")
async def get_listening_count(
    response: Response,
    level: Optional[str] = Query(default=None),
    question_type: Optional[str] = Query(default=None),
    user_id: Optional[str] = Depends(get_optional_verified_user),
):
    norm_level, norm_qtype = _validate_listening_filters(level, question_type)
    response.headers["Vary"] = "Authorization"
    if user_id is None:
        response.headers["Cache-Control"] = "public, s-maxage=300, stale-while-revalidate=86400"
        return {"count": len(_filter_demo_questions(norm_level, norm_qtype))}
    response.headers["Cache-Control"] = "private, no-store"
    return {"count": len(_filter_questions(norm_level, norm_qtype))}


@router.get("/questions")
async def get_listening_questions(
    response: Response,
    level: Optional[str] = Query(default=None),
    question_type: Optional[str] = Query(default=None),
    user_id: Optional[str] = Depends(get_optional_verified_user),
):
    norm_level, norm_qtype = _validate_listening_filters(level, question_type)
    if user_id is None:
        key = (norm_level, norm_qtype)
        cached = _GUEST_QUESTIONS_BYTES_CACHE.get(key)
        if cached is None:
            cached = dumps_json_bytes(_filter_demo_questions(norm_level, norm_qtype))
            _GUEST_QUESTIONS_BYTES_CACHE.set(key, cached)
        return Response(content=cached, media_type="application/json", headers=PUBLIC_LISTENING_CACHE_HEADERS)
    response.headers["Vary"] = "Authorization"
    response.headers["Cache-Control"] = "private, no-store"
    return _filter_questions(norm_level, norm_qtype)


_TTS_SEM = asyncio.Semaphore(4)
AUDIO_CACHE_HEADERS = {"Cache-Control": "public, max-age=31536000, immutable"}


def _audio_response(file_path: Path) -> FileResponse:
    return FileResponse(file_path, media_type="audio/mpeg", headers=AUDIO_CACHE_HEADERS)


async def _synthesize_text(text: str, voice: str) -> bytes:
    last_err = None
    for attempt in range(2):
        try:
            async with _TTS_SEM:
                communicate = edge_tts.Communicate(text, voice)

                async def _collect() -> bytes:
                    chunks = []
                    async for chunk in communicate.stream():
                        if chunk["type"] == "audio":
                            chunks.append(chunk["data"])
                    return b"".join(chunks)

                audio_bytes = await asyncio.wait_for(_collect(), timeout=45.0)
                if audio_bytes:
                    return audio_bytes
        except Exception as exc:
            last_err = exc
            await asyncio.sleep(0.4 * (attempt + 1))
    if last_err:
        raise last_err
    return b""


async def synthesize_question_audio(question: dict) -> bytes:
    """Synthesize all dialogue and option turns for a single listening question into MP3 bytes."""
    turns = list(question.get("dialogue") or [])
    tasks = []
    if question.get("hide_options_until_reveal"):
        prompt_speaker = "F"
        for turn in turns:
            txt = (turn.get("text") or "").strip()
            if not txt or re.match(r"^1[\.\、\s]", txt):
                continue
            spk = turn.get("speaker", "Narrator")
            if spk in ("F", "M"):
                prompt_speaker = spk
            tasks.append(_synthesize_text(txt, VOICE_MAP.get(spk, "ja-JP-NanamiNeural")))

        reply_voice = VOICE_MAP["M"] if prompt_speaker == "F" else VOICE_MAP["F"]
        for idx, opt in enumerate(question.get("options") or [], start=1):
            spoken_opt = f"{idx}。 {opt}"
            tasks.append(_synthesize_text(spoken_opt, reply_voice))
    else:
        for turn in turns:
            txt = (turn.get("text") or "").strip()
            if not txt:
                continue
            spk = turn.get("speaker", "Narrator")
            tasks.append(_synthesize_text(txt, VOICE_MAP.get(spk, "ja-JP-NanamiNeural")))

    audio_parts = await asyncio.gather(*tasks) if tasks else []
    return b"".join(audio_parts)


async def _sign_storage_audio_url(object_path: str) -> Optional[str]:
    cdn_base = (settings.listening_audio_cdn_url or "").strip().rstrip("/")
    if not cdn_base:
        return None
    sb_url = (settings.next_public_supabase_url or "").strip().rstrip("/")
    srk = (settings.supabase_service_role_key or "").strip()
    if "/storage/v1/object/public/listening-audio" in cdn_base and sb_url and srk:
        from src.config.security import _get_http_client

        client = _get_http_client()
        sign_resp = await client.post(
            f"{sb_url}/storage/v1/object/sign/listening-audio/{object_path}",
            headers={"apikey": srk, "Authorization": f"Bearer {srk}"},
            json={"expiresIn": 300},
        )
        if sign_resp.status_code == 200:
            signed_path = (sign_resp.json() or {}).get("signedURL") or ""
            if signed_path:
                return signed_path if signed_path.startswith("http") else f"{sb_url}/storage/v1{signed_path}"
    return f"{cdn_base}/{object_path}"


@router.get("/audio/{question_id}")
async def get_listening_audio(
    question_id: str,
    user_id: Optional[str] = Depends(get_optional_verified_user),
):
    if user_id is None:
        _, allowed_ids = _load_demo_bank()
        if str(question_id) not in allowed_ids:
            raise HTTPException(status_code=401, detail="Sign in to access full listening audio.")
    _load_questions()
    question = (_QUESTIONS_BY_ID or {}).get(question_id)
    if not question:
        raise HTTPException(status_code=404, detail="Listening question not found")

    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    cache_file = CACHE_DIR / f"{question_id}.mp3"

    if (settings.listening_audio_cdn_url or "").strip() and not cache_file.exists():
        signed_url = await _sign_storage_audio_url(f"{question_id}.mp3")
        if signed_url:
            is_signed = "/storage/v1/object/sign/" in signed_url
            headers = {"Cache-Control": "private, max-age=180"} if is_signed else AUDIO_CACHE_HEADERS
            return RedirectResponse(url=signed_url, status_code=307, headers=headers)

    if not cache_file.exists() or cache_file.stat().st_size == 0:
        combined = await synthesize_question_audio(question)
        if not combined:
            raise HTTPException(status_code=500, detail="Failed to synthesize listening audio")

        tmp_file = CACHE_DIR / f"{question_id}.tmp.mp3"
        tmp_file.write_bytes(combined)
        tmp_file.replace(cache_file)

    return _audio_response(cache_file)


MONDAI_ANNOUNCEMENTS = {
    "task_comprehension": "問題{n}。問題{n}では、まず質問を聞いてください。それから話を聞いて、問題用紙の1から4の中から、最もよいものを一つ選んでください。",
    "key_point": "問題{n}。問題{n}では、まず質問を聞いてください。そのあと、問題用紙を見てください。読む時間があります。それから話を聞いて、問題用紙の1から4の中から、最もよいものを一つ選んでください。",
    "outline": "問題{n}。問題{n}では、問題用紙に何も印刷されていません。この問題は、全体としてどんな内容かを聞く問題です。話の前に質問はありません。まず話を聞いてください。それから、質問とせんたくしを聞いて、1から4の中から、最もよいものを一つ選んでください。では、始めます。",
    "utterance": "問題{n}。場面の音声を聞いて、何と言いますか。1から3の中から、最もよいものを一つ選んでください。では、始めます。",
    "quick_response": "問題{n}。問題{n}では、問題用紙に何も印刷されていません。まず文を聞いてください。それから、それに対する返事を聞いて、1から3の中から、最もよいものを一つ選んでください。では、始めます。",
    "integrated": "問題{n}。問題{n}では、長めの話を聞きます。この問題には練習はありません。問題用紙にメモをとってもかまいません。では、始めます。",
}

REI_SCRIPTS = {
    "task_comprehension": [
        ("Narrator", "例。問題用紙を見てください。男の人が会社に電話をしています。男の人はこれからどうしますか。"),
        ("M", "もしもし、鈴木ですが、今日の会議の資料、少し変更がありまして。"),
        ("F", "あ、今、担当者が席を外しているので、メールで送っておいていただけますか。"),
        ("M", "分かりました。すぐ送ります。"),
        ("Narrator", "男の人はこれからどうしますか。1、すぐ電話する。2、明日また来る。3、メールを送る。4、そのまま待つ。正しい答えは3です。では、始めます。"),
    ],
    "key_point": [
        ("Narrator", "例。問題用紙を見てください。女の人はどうしてこの店を選びましたか。"),
        ("F", "あ、このレストラン、駅からはちょっと遠いけど、すごく安くておいしそう。"),
        ("M", "へえ、友達におすすめされたの？"),
        ("F", "ううん、ネットで見たんだ。予算にぴったりだったから、ここに決めたの。"),
        ("Narrator", "女の人はどうしてこの店を選びましたか。正しい答えは2です。では、始めます。"),
    ],
}


announcement_rate_limiter = RateLimiter(
    seconds=2,
    detail="Announcement rate limit exceeded. Please wait.",
    scope="announcement",
)


@router.get("/announcement")
async def get_listening_announcement(
    request: Request,
    kind: str = Query(...),
    qtype: Optional[str] = Query(default=None),
    mondai_num: Optional[int] = Query(default=1),
    num: Optional[int] = Query(default=1),
):
    import os

    ann_dir = CACHE_DIR / "announcements"
    ann_dir.mkdir(parents=True, exist_ok=True)

    is_rei = False
    script = None
    if kind == "exam_start":
        cache_key = "exam_start"
        text = "これから、聴解試験を始めます。"
    elif kind == "exam_end":
        cache_key = "exam_end"
        text = "これで、聴解試験を終わります。"
    elif kind == "mondai_intro":
        n = max(1, min(10, mondai_num or 1))
        qt = (qtype or "task_comprehension").lower()
        if qt not in MONDAI_ANNOUNCEMENTS:
            raise HTTPException(status_code=400, detail="Invalid question type")
        template = MONDAI_ANNOUNCEMENTS[qt]
        cache_key = f"mondai_{n}_{qt}"
        text = template.format(n=n)
    elif kind == "rei":
        is_rei = True
        qt = (qtype or "task_comprehension").lower()
        script = REI_SCRIPTS.get(qt)
        if not script:
            raise HTTPException(status_code=404, detail="No rei example for this question type")
        cache_key = f"rei_{qt}"
        text = ""
    elif kind == "qnum":
        q_idx = max(1, min(100, num or 1))
        cache_key = f"qnum_{q_idx}"
        text = f"{q_idx}番。"
    else:
        raise HTTPException(status_code=400, detail="Invalid announcement kind")

    cache_file = ann_dir / f"{cache_key}.mp3"
    if not cache_file.resolve().is_relative_to(ann_dir.resolve()):
        raise HTTPException(status_code=400, detail="Invalid announcement path")

    if (settings.listening_audio_cdn_url or "").strip() and not cache_file.exists():
        signed_url = await _sign_storage_audio_url(f"announcements/{cache_key}.mp3")
        if signed_url:
            return RedirectResponse(
                url=signed_url,
                status_code=307,
                headers={"Cache-Control": "private, max-age=180"},
            )

    if not cache_file.exists() or cache_file.stat().st_size == 0:
        is_prod = bool(os.getenv("VERCEL") or os.getenv("ENV", "").lower() == "production")
        if is_prod:
            raise HTTPException(status_code=503, detail="Pre-generated announcement audio unavailable")
        await announcement_rate_limiter.enforce(request)
        if is_rei and script is not None:
            tasks = [_synthesize_text(line, VOICE_MAP.get(spk, VOICE_MAP["Narrator"])) for spk, line in script]
            parts = await asyncio.gather(*tasks)
            audio_bytes = b"".join(parts)
            if not audio_bytes:
                raise HTTPException(status_code=500, detail="Failed to synthesize rei")
        else:
            audio_bytes = await _synthesize_text(text, VOICE_MAP["Narrator"])
            if not audio_bytes:
                raise HTTPException(status_code=500, detail="Failed to synthesize announcement")
        tmp_file = ann_dir / f"{cache_key}.tmp.mp3"
        tmp_file.write_bytes(audio_bytes)
        tmp_file.replace(cache_file)

    return _audio_response(cache_file)


async def _extract_response_audio_bytes(resp) -> bytes:
    if isinstance(resp, RedirectResponse) or (not hasattr(resp, "path") and hasattr(resp, "headers")):
        location = resp.headers.get("location")
        if not location:
            return b""
        from src.config.security import _get_http_client

        client = _get_http_client()
        cdn_resp = await client.get(location)
        return cdn_resp.content if cdn_resp.status_code == 200 else b""
    return Path(resp.path).read_bytes()


_GUEST_BATCH_MAX_URLS = 15
batch_pack_rate_limiter = RateLimiter(seconds=5, detail="Please wait before packing another audio batch.", scope="batch-pack")


def _extract_audio_qid(raw_url: str) -> Optional[str]:
    if not isinstance(raw_url, str):
        return None
    path = urlparse(raw_url).path or ""
    if "/audio/" not in path:
        return None
    qid = path.rsplit("/audio/", 1)[-1].strip("/")
    return qid or None


async def _get_clip_bytes_from_url(raw_url: str, user_id: Optional[str] = None) -> bytes:
    parsed = urlparse(raw_url)
    path = parsed.path or ""
    qid = _extract_audio_qid(raw_url)
    if qid is not None:
        resp = await get_listening_audio(qid, user_id=user_id)
        return await _extract_response_audio_bytes(resp)
    if path.endswith("/announcement"):
        qs = parse_qs(parsed.query)
        kind = (qs.get("kind") or [""])[0]
        qtype = (qs.get("qtype") or [None])[0]
        mondai_num = int((qs.get("mondai_num") or [1])[0])
        num = int((qs.get("num") or [1])[0])
        resp = await get_listening_announcement(kind=kind, qtype=qtype, mondai_num=mondai_num, num=num)
        return await _extract_response_audio_bytes(resp)
    raise HTTPException(status_code=400, detail=f"Unsupported batch URL: {raw_url}")


_BATCH_SEM = asyncio.Semaphore(8)


async def _fetch_clip_safe(raw_url: str, user_id: Optional[str]) -> bytes:
    try:
        async with _BATCH_SEM:
            return await _get_clip_bytes_from_url(str(raw_url), user_id=user_id)
    except Exception:
        return b""


@router.post("/batch-pack")
async def get_listening_batch_pack(
    payload: dict = Body(...),
    user_id: Optional[str] = Depends(get_optional_verified_user),
    _: bool = Depends(verify_csrf_token),
    __: None = Depends(batch_pack_rate_limiter.enforce),
):
    urls = payload.get("urls") or []
    if not isinstance(urls, list) or len(urls) > 100:
        raise HTTPException(status_code=400, detail="Invalid urls list")
    if user_id is None:
        if len(urls) > _GUEST_BATCH_MAX_URLS:
            raise HTTPException(
                status_code=400,
                detail=f"Guest batch limit exceeded (max {_GUEST_BATCH_MAX_URLS} URLs). Sign in for larger packs.",
            )
        _, allowed_ids = _load_demo_bank()
        for url in urls:
            qid = _extract_audio_qid(url) if isinstance(url, str) else None
            if qid is not None and qid not in allowed_ids:
                raise HTTPException(status_code=401, detail="Sign in to access full listening audio.")
    clips = await asyncio.gather(*(_fetch_clip_safe(u, user_id) for u in urls))
    frames = [struct.pack(">I", len(clip)) + clip for clip in clips]
    return Response(content=b"".join(frames), media_type="application/octet-stream")
