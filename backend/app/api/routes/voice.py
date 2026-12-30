"""Optional Deepgram Nova-3 STT (batch + live WebSocket) and Aura-2 TTS (cached + coalesced streaming)."""

from __future__ import annotations

import asyncio
import http.client
import json
import logging
import os
import queue
import re
import ssl
import threading
import urllib.error
import urllib.parse
import urllib.request
from collections import OrderedDict
from typing import Literal

from fastapi import (
    APIRouter,
    HTTPException,
    Query,
    Request,
    Response,
    WebSocket,
    WebSocketDisconnect,
)
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.core.config import settings

router = APIRouter(prefix="/voice", tags=["voice"])
logger = logging.getLogger(__name__)

MAX_AUDIO_BYTES = 10 * 1024 * 1024
MAX_CACHE_ENTRIES = 64
MAX_CACHE_BYTES = 2 * 1024 * 1024

DEEPGRAM_HOST = "api.deepgram.com"
DEEPGRAM_LISTEN_URL = f"https://{DEEPGRAM_HOST}/v1/listen"
DEEPGRAM_LISTEN_WS_URL = f"wss://{DEEPGRAM_HOST}/v1/listen"
DEEPGRAM_SPEAK_PATH = "/v1/speak"
DEEPGRAM_SPEAK_URL = f"https://{DEEPGRAM_HOST}{DEEPGRAM_SPEAK_PATH}"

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


class _InFlightTTS:
    def __init__(self) -> None:
        self.buf = bytearray()
        self.cacheable = True
        self.subscribers: list[tuple[asyncio.AbstractEventLoop, asyncio.Queue[bytes | Exception | None]]] = []
        self.done = False
        self.error: Exception | None = None


_speak_conn_pool: queue.LifoQueue[http.client.HTTPSConnection] = queue.LifoQueue(maxsize=4)
_tts_lock = threading.Lock()
_tts_cache: OrderedDict[tuple[str, str], bytes] = OrderedDict()
_inflight_tts: dict[tuple[str, str], _InFlightTTS] = {}


def _get_api_key() -> str:
    if "DEEPGRAM_API_KEY" in os.environ:
        return os.environ["DEEPGRAM_API_KEY"].strip()
    return (settings.DEEPGRAM_API_KEY or "").strip()


def _get_language() -> str:
    if "DEEPGRAM_LANGUAGE" in os.environ:
        return os.environ["DEEPGRAM_LANGUAGE"].strip() or "en-IN"
    return (settings.DEEPGRAM_LANGUAGE or "en-IN").strip() or "en-IN"


def _ssl_context() -> ssl.SSLContext:
    try:
        import certifi  # type: ignore

        return ssl.create_default_context(cafile=certifi.where())
    except ImportError:
        return ssl.create_default_context()


def _cache_get(voice_model: str, spoken_text: str) -> bytes | None:
    key = (voice_model, spoken_text)
    with _tts_lock:
        data = _tts_cache.get(key)
        if data is not None:
            _tts_cache.move_to_end(key)
        return data


def _cache_put_locked(key: tuple[str, str], data: bytes) -> None:
    if not data or len(data) > MAX_CACHE_BYTES:
        return
    _tts_cache[key] = data
    _tts_cache.move_to_end(key)
    while len(_tts_cache) > MAX_CACHE_ENTRIES:
        _tts_cache.popitem(last=False)


def _cache_put(voice_model: str, spoken_text: str, data: bytes) -> None:
    if not data or len(data) > MAX_CACHE_BYTES:
        return
    with _tts_lock:
        _cache_put_locked((voice_model, spoken_text), data)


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


def build_deepgram_ws_url(scenario: str, language: str, sample_rate: int) -> str:
    params: list[tuple[str, str]] = [
        ("model", "nova-3"),
        ("language", language),
        ("encoding", "linear16"),
        ("sample_rate", str(sample_rate)),
        ("channels", "1"),
        ("interim_results", "true"),
        ("smart_format", "true"),
        ("punctuate", "true"),
        ("endpointing", "500"),
    ]
    for term in SCENARIO_KEYTERMS.get(scenario, []):
        params.append(("keyterm", term))
    return f"{DEEPGRAM_LISTEN_WS_URL}?{urllib.parse.urlencode(params, doseq=True)}"


def _acquire_speak_conn() -> http.client.HTTPSConnection:
    try:
        return _speak_conn_pool.get_nowait()
    except queue.Empty:
        return http.client.HTTPSConnection(DEEPGRAM_HOST, timeout=30, context=_ssl_context())


def _release_speak_conn(conn: http.client.HTTPSConnection, reusable: bool) -> None:
    if reusable:
        try:
            _speak_conn_pool.put_nowait(conn)
            return
        except queue.Full:
            pass
    try:
        conn.close()
    except Exception:
        pass


def _open_deepgram_speak_stream(
    spoken_text: str, voice_model: str, api_key: str
) -> tuple[http.client.HTTPSConnection, http.client.HTTPResponse]:
    params = urllib.parse.urlencode({"model": voice_model, "encoding": "mp3"})
    path = f"{DEEPGRAM_SPEAK_PATH}?{params}"
    body = json.dumps({"text": spoken_text}).encode("utf-8")
    headers = {
        "Authorization": f"Token {api_key}",
        "Content-Type": "application/json",
        "Connection": "keep-alive",
    }

    last_exc: Exception | None = None
    for attempt in range(2):
        conn = _acquire_speak_conn() if attempt == 0 else http.client.HTTPSConnection(
            DEEPGRAM_HOST, timeout=30, context=_ssl_context()
        )
        try:
            conn.request("POST", path, body=body, headers=headers)
            resp = conn.getresponse()
        except (http.client.HTTPException, OSError) as exc:
            _release_speak_conn(conn, reusable=False)
            last_exc = exc
            continue

        if resp.status != 200:
            detail = resp.read().decode("utf-8", errors="replace")[:200]
            _release_speak_conn(conn, reusable=False)
            raise RuntimeError(f"Deepgram TTS error ({resp.status}): {detail}")
        return conn, resp

    raise RuntimeError(f"Voice synthesis connection failed: {last_exc}")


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
    conn, resp = _open_deepgram_speak_stream(spoken_text, voice_model, api_key)
    completed = False
    try:
        audio = resp.read()
        completed = True
        return audio
    finally:
        _release_speak_conn(conn, reusable=completed and not resp.will_close)


def _notify_subscribers(
    subs: list[tuple[asyncio.AbstractEventLoop, asyncio.Queue[bytes | Exception | None]]],
    item: bytes | Exception | None,
) -> None:
    for sub_loop, sub_q in subs:
        try:
            sub_loop.call_soon_threadsafe(sub_q.put_nowait, item)
        except RuntimeError:
            pass


def _run_tts_reader(
    key: tuple[str, str],
    flight: _InFlightTTS,
    spoken_text: str,
    voice_model: str,
    api_key: str,
) -> None:
    conn = None
    resp = None
    completed = False
    try:
        conn, resp = _open_deepgram_speak_stream(spoken_text, voice_model, api_key)
        read_fn = getattr(resp, "read1", None) or resp.read
        while True:
            chunk = read_fn(4096)
            if not chunk:
                completed = True
                break
            with _tts_lock:
                if flight.cacheable and len(flight.buf) + len(chunk) <= MAX_CACHE_BYTES:
                    flight.buf.extend(chunk)
                else:
                    flight.cacheable = False
                subs = list(flight.subscribers)
            _notify_subscribers(subs, chunk)

        with _tts_lock:
            if completed and flight.cacheable and flight.buf:
                _cache_put_locked(key, bytes(flight.buf))
            _inflight_tts.pop(key, None)
            flight.done = True
            subs = list(flight.subscribers)
            flight.subscribers.clear()
        _notify_subscribers(subs, None)
    except Exception as exc:
        logger.warning("TTS stream reader failed: %s", exc)
        with _tts_lock:
            flight.error = exc
            _inflight_tts.pop(key, None)
            flight.done = True
            subs = list(flight.subscribers)
            flight.subscribers.clear()
        _notify_subscribers(subs, exc)
    finally:
        if conn is not None:
            _release_speak_conn(
                conn,
                reusable=completed and not getattr(resp, "will_close", True),
            )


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
        "streaming": True,
    }


@router.post("/transcribe")
async def transcribe_audio(
    request: Request,
    scenario: Literal["vendor", "job", "budget"] = Query("vendor"),
) -> dict[str, str]:
    """Batch fallback: proxy a raw audio clip (webm/mp4/wav/ogg) to Deepgram Nova-3."""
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
    """Buffered TTS endpoint (kept for API/curl compatibility), backed by cache + keep-alive."""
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

    cached = _cache_get(voice_model, spoken_text)
    if cached is not None:
        return Response(
            content=cached,
            media_type="audio/mpeg",
            headers={"Cache-Control": "private, max-age=300", "X-Voice-Cache": "HIT"},
        )

    try:
        audio_bytes = await asyncio.to_thread(
            _call_deepgram_speak, spoken_text, voice_model, api_key
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

    _cache_put(voice_model, spoken_text, audio_bytes)
    return Response(
        content=audio_bytes,
        media_type="audio/mpeg",
        headers={"Cache-Control": "private, max-age=300", "X-Voice-Cache": "MISS"},
    )


@router.get("/speak/stream")
async def stream_speech(
    text: str = Query(..., min_length=1, max_length=2000),
    speaker_id: str | None = Query(None),
) -> Response:
    """Stream MP3 bytes from Deepgram Aura-2 with in-flight coalescing and LRU caching."""
    api_key = _get_api_key()
    if not api_key:
        raise HTTPException(
            status_code=503,
            detail="Voice playback is not configured (set DEEPGRAM_API_KEY in backend/.env).",
        )

    spoken_text = format_text_for_speech(text)
    if not spoken_text:
        raise HTTPException(status_code=400, detail="No speakable text provided.")

    speaker_key = (speaker_id or "").strip().lower()
    voice_model = ROLE_VOICES.get(speaker_key, DEFAULT_VOICE)
    key = (voice_model, spoken_text)
    loop = asyncio.get_running_loop()
    sub_q: asyncio.Queue[bytes | Exception | None] = asyncio.Queue()

    spawn_reader = False
    cache_state = "MISS"
    with _tts_lock:
        cached = _tts_cache.get(key)
        if cached is not None:
            _tts_cache.move_to_end(key)
            return Response(
                content=cached,
                media_type="audio/mpeg",
                headers={"Cache-Control": "private, max-age=300", "X-Voice-Cache": "HIT"},
            )

        existing = _inflight_tts.get(key)
        if existing is not None and existing.cacheable and not existing.done:
            flight = existing
            if flight.buf:
                sub_q.put_nowait(bytes(flight.buf))
            flight.subscribers.append((loop, sub_q))
            cache_state = "COALESCED"
        else:
            flight = _InFlightTTS()
            flight.subscribers.append((loop, sub_q))
            if existing is None:
                _inflight_tts[key] = flight
            spawn_reader = True

    if spawn_reader:
        threading.Thread(
            target=_run_tts_reader,
            args=(key, flight, spoken_text, voice_model, api_key),
            daemon=True,
        ).start()

    async def _body():
        try:
            while True:
                item = await sub_q.get()
                if item is None or isinstance(item, Exception):
                    break
                yield item
        finally:
            with _tts_lock:
                try:
                    flight.subscribers.remove((loop, sub_q))
                except ValueError:
                    pass

    return StreamingResponse(
        _body(),
        media_type="audio/mpeg",
        headers={
            "Cache-Control": "private, max-age=300",
            "X-Accel-Buffering": "no",
            "Accept-Ranges": "none",
            "X-Voice-Cache": cache_state,
        },
    )


@router.websocket("/stream")
async def stream_transcription(websocket: WebSocket) -> None:
    """Live WebSocket STT proxy: streams browser PCM to Deepgram Nova-3 and relays interim words."""
    await websocket.accept()

    api_key = _get_api_key()
    if not api_key:
        await websocket.send_json(
            {"type": "error", "message": "Voice input is not configured (set DEEPGRAM_API_KEY in backend/.env)."}
        )
        await websocket.close(code=1011)
        return

    raw_scenario = (websocket.query_params.get("scenario") or "vendor").strip().lower()
    scenario = raw_scenario if raw_scenario in ("vendor", "job", "budget") else "vendor"
    try:
        sample_rate = int(websocket.query_params.get("sample_rate") or "16000")
    except ValueError:
        sample_rate = 16000
    sample_rate = max(8000, min(48000, sample_rate))

    language = _get_language()
    dg_url = build_deepgram_ws_url(scenario, language, sample_rate)

    try:
        import websockets  # type: ignore

        major = int((getattr(websockets, "__version__", "0").split(".")[0]) or "0")
        header_kw = "additional_headers" if major >= 14 else "extra_headers"
        connect_fn = getattr(getattr(websockets, "asyncio", None), "client", None)
        ws_connect = connect_fn.connect if connect_fn is not None else websockets.connect
        connect_kwargs = {
            header_kw: {"Authorization": f"Token {api_key}"},
            "ssl": _ssl_context(),
            "open_timeout": 10,
            "close_timeout": 3,
            "max_size": 2 * 1024 * 1024,
        }
    except Exception as exc:
        await websocket.send_json({"type": "error", "message": f"WebSocket client unavailable: {exc}"})
        await websocket.close(code=1011)
        return

    try:
        async with ws_connect(dg_url, **connect_kwargs) as dg_ws:
            await websocket.send_json({"type": "ready", "model": "nova-3", "language": language})

            async def client_to_dg() -> None:
                try:
                    while True:
                        msg = await websocket.receive()
                        if msg.get("type") == "websocket.disconnect":
                            await dg_ws.send(json.dumps({"type": "CloseStream"}))
                            break
                        raw_bytes = msg.get("bytes")
                        if raw_bytes:
                            await dg_ws.send(raw_bytes)
                            continue
                        raw_text = msg.get("text")
                        if raw_text:
                            await dg_ws.send(raw_text)
                except WebSocketDisconnect:
                    try:
                        await dg_ws.send(json.dumps({"type": "CloseStream"}))
                    except Exception:
                        pass

            async def dg_to_client() -> None:
                try:
                    async for raw in dg_ws:
                        if not isinstance(raw, str):
                            continue
                        data = json.loads(raw)
                        msg_type = data.get("type")
                        if msg_type == "Results":
                            alts = (data.get("channel") or {}).get("alternatives") or []
                            transcript = str(alts[0].get("transcript") or "") if alts else ""
                            await websocket.send_json(
                                {
                                    "type": "transcript",
                                    "text": transcript,
                                    "is_final": bool(data.get("is_final")),
                                    "speech_final": bool(data.get("speech_final")),
                                }
                            )
                        elif msg_type == "Error":
                            await websocket.send_json(
                                {
                                    "type": "error",
                                    "message": str(data.get("description") or data.get("message") or "Deepgram error"),
                                }
                            )
                except Exception as exc:
                    logger.warning("Deepgram STT stream relay stopped: %s", exc)
                    try:
                        await websocket.send_json(
                            {"type": "error", "message": f"Deepgram stream interrupted: {exc}"}
                        )
                    except Exception:
                        pass

            sender = asyncio.create_task(client_to_dg())
            receiver = asyncio.create_task(dg_to_client())
            done, pending = await asyncio.wait({sender, receiver}, return_when=asyncio.FIRST_COMPLETED)
            if sender in done and receiver in pending:
                try:
                    await asyncio.wait_for(receiver, timeout=2.0)
                except asyncio.TimeoutError:
                    receiver.cancel()
            else:
                for task in pending:
                    task.cancel()
    except Exception as exc:
        try:
            await websocket.send_json({"type": "error", "message": f"Live voice connection failed: {exc}"})
        except Exception:
            pass
    finally:
        try:
            await websocket.close()
        except Exception:
            pass
