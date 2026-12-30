"""Optional Deepgram Nova-3 STT + Aura-2 TTS proxy endpoints."""

from __future__ import annotations

import asyncio
import json
import os
import re
import ssl
import urllib.error
import urllib.parse
import urllib.request
from typing import Literal

from fastapi import APIRouter, HTTPException, Query, Request, Response
from pydantic import BaseModel, Field

router = APIRouter(prefix="/voice", tags=["voice"])

MAX_AUDIO_BYTES = 10 * 1024 * 1024
DEEPGRAM_LISTEN_URL = "https://api.deepgram.com/v1/listen"
DEEPGRAM_SPEAK_URL = "https://api.deepgram.com/v1/speak"

ROLE_VOICES: dict[str, str] = {
    "vendor": "aura-2-orpheus-en",
    "supplier": "aura-2-orpheus-en",
    "recruiter": "aura-2-orpheus-en",
    "buyer": "aura-2-thalia-en",
    "candidate": "aura-2-thalia-en",
    "finance": "aura-2-athena-en",
    "manager": "aura-2-athena-en",
    "eng": "aura-2-apollo-en",
    "engineering": "aura-2-apollo-en",
    "mkt": "aura-2-helena-en",
    "marketing": "aura-2-helena-en",
    "ops": "aura-2-draco-en",
    "operations": "aura-2-draco-en",
    "mediator": "aura-2-draco-en",
    "orchestrator": "aura-2-draco-en",
}
DEFAULT_VOICE = "aura-2-thalia-en"

SCENARIO_KEYTERMS: dict[str, list[str]] = {
    "vendor": ["lakh", "crore", "INR", "rupees", "delivery", "warranty", "payment", "Net-30", "Net-45", "Net-60"],
    "job": ["LPA", "lakh", "salary", "joining bonus", "remote", "weeks", "notice"],
    "budget": ["lakh", "crore", "engineering", "marketing", "operations", "allocation"],
}

_INR_PATTERN = re.compile(
    r"₹\s*(\d(?:[\d,]*\d)?(?:\.\d+)?)\s*(lakh|lakhs|crore|crores|cr|L)?(?![A-Za-z])"
)
_LPA_PATTERN = re.compile(r"\b(\d+(?:\.\d+)?)\s*LPA\b", re.IGNORECASE)
_NET_PATTERN = re.compile(r"\bNet-(\d+)\b", re.IGNORECASE)


def _get_api_key() -> str:
    return os.getenv("DEEPGRAM_API_KEY", "").strip()


def _get_language() -> str:
    return os.getenv("DEEPGRAM_LANGUAGE", "en-IN").strip() or "en-IN"


def _ssl_context() -> ssl.SSLContext:
    try:
        import certifi  # type: ignore

        return ssl.create_default_context(cafile=certifi.where())
    except ImportError:
        return ssl.create_default_context()


def _indian_number_to_words(value: int) -> str:
    if value < 1000:
        return str(value)
    parts: list[str] = []
    crores, rem = divmod(value, 10_000_000)
    lakhs, rem = divmod(rem, 100_000)
    thousands, rest = divmod(rem, 1_000)
    if crores:
        parts.append(f"{crores} crore")
    if lakhs:
        parts.append(f"{lakhs} lakh")
    if thousands:
        parts.append(f"{thousands} thousand")
    if rest:
        parts.append(str(rest))
    return " ".join(parts)


def format_text_for_speech(text: str) -> str:
    """Expand INR amounts and negotiation shorthand so TTS reads them naturally."""

    def replace_inr(match: re.Match[str]) -> str:
        raw_num = match.group(1).replace(",", "")
        suffix = (match.group(2) or "").lower()
        if suffix in ("lakh", "lakhs", "l"):
            return f"{raw_num} lakh rupees"
        if suffix in ("crore", "crores", "cr"):
            return f"{raw_num} crore rupees"
        if "." in raw_num:
            return f"{raw_num} rupees"
        try:
            return f"{_indian_number_to_words(int(raw_num))} rupees"
        except ValueError:
            return f"{raw_num} rupees"

    out = _INR_PATTERN.sub(replace_inr, text)
    out = _LPA_PATTERN.sub(r"\1 lakh per year", out)
    out = _NET_PATTERN.sub(r"Net \1 days", out)
    return re.sub(r"\s+", " ", out).strip()


def _call_deepgram_listen(
    audio_bytes: bytes,
    content_type: str,
    scenario: str,
    api_key: str,
    language: str,
) -> str:
    params: list[tuple[str, str]] = [
        ("model", "nova-3"),
        ("language", language),
        ("smart_format", "true"),
    ]
    for term in SCENARIO_KEYTERMS.get(scenario, []):
        params.append(("keyterm", term))

    url = f"{DEEPGRAM_LISTEN_URL}?{urllib.parse.urlencode(params, doseq=True)}"
    req = urllib.request.Request(
        url,
        data=audio_bytes,
        headers={
            "Authorization": f"Token {api_key}",
            "Content-Type": content_type,
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30, context=_ssl_context()) as resp:
        payload = json.loads(resp.read().decode("utf-8"))

    channels = payload.get("results", {}).get("channels") or []
    if not channels:
        return ""
    alts = channels[0].get("alternatives") or []
    if not alts:
        return ""
    return str(alts[0].get("transcript") or "").strip()


def _call_deepgram_speak(spoken_text: str, voice_model: str, api_key: str) -> bytes:
    params = urllib.parse.urlencode({"model": voice_model, "encoding": "mp3"})
    url = f"{DEEPGRAM_SPEAK_URL}?{params}"
    body = json.dumps({"text": spoken_text}).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        headers={
            "Authorization": f"Token {api_key}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30, context=_ssl_context()) as resp:
        return resp.read()


class SpeakRequest(BaseModel):
    text: str = Field(min_length=1, max_length=2000)
    speaker_id: str | None = None


@router.get("/status")
def voice_status() -> dict[str, object]:
    """Expose whether voice is enabled without leaking any secret."""
    return {
        "enabled": bool(_get_api_key()),
        "stt_model": "nova-3",
        "tts_model": "aura-2",
        "language": _get_language(),
    }


@router.post("/transcribe")
async def transcribe_audio(
    request: Request,
    scenario: Literal["vendor", "job", "budget"] = Query("vendor"),
) -> dict[str, str]:
    """Proxy a raw audio clip (webm/mp4/wav/ogg) to Deepgram Nova-3."""
    api_key = _get_api_key()
    if not api_key:
        raise HTTPException(
            status_code=503,
            detail="Voice input is not configured (set DEEPGRAM_API_KEY in backend/.env).",
        )

    audio_bytes = await request.body()
    if not audio_bytes:
        raise HTTPException(status_code=400, detail="Empty audio recording.")
    if len(audio_bytes) > MAX_AUDIO_BYTES:
        raise HTTPException(status_code=413, detail="Audio clip exceeds 10 MB limit.")

    raw_ct = (request.headers.get("content-type") or "audio/webm").split(";")[0].strip().lower()
    content_type = raw_ct if raw_ct.startswith("audio/") or raw_ct == "video/webm" else "audio/webm"
    language = _get_language()

    try:
        transcript = await asyncio.to_thread(
            _call_deepgram_listen, audio_bytes, content_type, scenario, api_key, language
        )
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")[:200]
        raise HTTPException(status_code=502, detail=f"Deepgram STT error ({exc.code}): {detail}") from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Voice transcription failed: {exc}") from exc

    return {"transcript": transcript, "model": "nova-3", "language": language}


@router.post("/speak")
async def synthesize_speech(payload: SpeakRequest) -> Response:
    """Proxy public agent dialogue text to Deepgram Aura-2 and return MP3 audio."""
    api_key = _get_api_key()
    if not api_key:
        raise HTTPException(
            status_code=503,
            detail="Voice playback is not configured (set DEEPGRAM_API_KEY in backend/.env).",
        )

    spoken_text = format_text_for_speech(payload.text)
    if not spoken_text:
        raise HTTPException(status_code=400, detail="No speakable text provided.")

    speaker_key = (payload.speaker_id or "").strip().lower()
    voice_model = ROLE_VOICES.get(speaker_key, DEFAULT_VOICE)

    try:
        audio_bytes = await asyncio.to_thread(
            _call_deepgram_speak, spoken_text, voice_model, api_key
        )
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", errors="replace")[:200]
        raise HTTPException(status_code=502, detail=f"Deepgram TTS error ({exc.code}): {detail}") from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Voice synthesis failed: {exc}") from exc

    return Response(
        content=audio_bytes,
        media_type="audio/mpeg",
        headers={"Cache-Control": "no-store"},
    )
