from fastapi.testclient import TestClient

from app.api.routes import voice as voice_route
from app.main import app


def test_format_text_for_speech_handles_inr_and_preserves_commas():
    assert (
        voice_route.format_text_for_speech("Offer: ₹12,50,000, delivery 30 days, Net-45, 18 LPA.")
        == "Offer: 12 lakh 50 thousand rupees, delivery 30 days, Net 45 days, 18 lakh per year."
    )
    assert voice_route.format_text_for_speech("₹10.5L, warranty 24m") == "10.5 lakh rupees, warranty 24m"
    assert voice_route.format_text_for_speech("₹1,25,00,000") == "1 crore 25 lakh rupees"


def test_voice_status_and_503_when_unconfigured(monkeypatch):
    monkeypatch.delenv("DEEPGRAM_API_KEY", raising=False)
    monkeypatch.setattr(voice_route.settings, "DEEPGRAM_API_KEY", None)
    client = TestClient(app)

    res = client.get("/api/v1/voice/status")
    assert res.status_code == 200
    assert res.json()["enabled"] is False

    assert client.post("/api/v1/voice/transcribe", content=b"123").status_code == 503
    assert client.post("/api/v1/voice/speak", json={"text": "Hello"}).status_code == 503


def test_voice_transcribe_and_speak_mocked(monkeypatch):
    monkeypatch.setenv("DEEPGRAM_API_KEY", "test-key")
    captured = {}

    def fake_listen(audio_bytes, content_type, scenario, api_key, language):
        captured["listen"] = (len(audio_bytes), content_type, scenario, language)
        return "Can you do 10.5 lakh with 25 days delivery?"

    def fake_speak(spoken_text, voice_model, api_key):
        captured["speak"] = (spoken_text, voice_model)
        return b"FAKE_MP3"

    monkeypatch.setattr(voice_route, "_call_deepgram_listen", fake_listen)
    monkeypatch.setattr(voice_route, "_call_deepgram_speak", fake_speak)
    client = TestClient(app)

    assert client.get("/api/v1/voice/status").json()["enabled"] is True

    t_res = client.post(
        "/api/v1/voice/transcribe?scenario=vendor",
        content=b"\x00\x01\x02",
        headers={"Content-Type": "audio/mp4;codecs=mp4a.40.2"},
    )
    assert t_res.status_code == 200
    assert t_res.json()["transcript"] == "Can you do 10.5 lakh with 25 days delivery?"
    assert captured["listen"][1] == "audio/mp4"

    s_res = client.post(
        "/api/v1/voice/speak",
        json={"text": "We propose ₹11,00,000, Net-30.", "speaker_id": "vendor"},
    )
    assert s_res.status_code == 200
    assert s_res.headers["content-type"].startswith("audio/mpeg")
    assert s_res.content == b"FAKE_MP3"
    assert captured["speak"] == ("We propose 11 lakh rupees, Net 30 days.", "aura-2-orpheus-en")


def test_build_deepgram_ws_url_includes_live_streaming_params():
    url = voice_route.build_deepgram_ws_url("vendor", "en-IN", 48000)
    assert url.startswith("wss://api.deepgram.com/v1/listen?")
    assert "model=nova-3" in url
    assert "interim_results=true" in url
    assert "encoding=linear16" in url
    assert "sample_rate=48000" in url
    assert "keyterm=lakh" in url


def test_stream_speech_streams_chunks_and_hits_cache(monkeypatch):
    monkeypatch.setenv("DEEPGRAM_API_KEY", "test-key")
    voice_route._tts_cache.clear()
    calls = []

    class FakeResp:
        will_close = True

        def __init__(self):
            self._chunks = [b"MP3A", b"MP3B", b""]

        def read1(self, _n=4096):
            return self._chunks.pop(0)

    class FakeConn:
        def close(self):
            pass

    def fake_open(spoken_text, voice_model, api_key):
        calls.append((spoken_text, voice_model))
        return FakeConn(), FakeResp()

    monkeypatch.setattr(voice_route, "_open_deepgram_speak_stream", fake_open)
    client = TestClient(app)

    r1 = client.get(
        "/api/v1/voice/speak/stream",
        params={"text": "Offer ₹9,80,000, Net-30.", "speaker_id": "vendor"},
    )
    assert r1.status_code == 200
    assert r1.content == b"MP3AMP3B"
    assert r1.headers.get("x-voice-cache") == "MISS"
    assert len(calls) == 1

    r2 = client.get(
        "/api/v1/voice/speak/stream",
        params={"text": "Offer ₹9,80,000, Net-30.", "speaker_id": "vendor"},
    )
    assert r2.status_code == 200
    assert r2.content == b"MP3AMP3B"
    assert r2.headers.get("x-voice-cache") == "HIT"
    assert len(calls) == 1


def test_stream_speech_coalesces_concurrent_requests(monkeypatch):
    import threading

    monkeypatch.setenv("DEEPGRAM_API_KEY", "test-key")
    voice_route._tts_cache.clear()
    voice_route._inflight_tts.clear()

    gate = threading.Event()
    entered = threading.Event()
    calls = []

    class SlowFakeResp:
        will_close = True

        def __init__(self):
            self._idx = 0

        def read1(self, _n=4096):
            self._idx += 1
            if self._idx == 1:
                entered.set()
                return b"FIRST"
            if self._idx == 2:
                gate.wait(timeout=3)
                return b"SECOND"
            return b""

    class FakeConn:
        def close(self):
            pass

    def fake_open(spoken_text, voice_model, api_key):
        calls.append((spoken_text, voice_model))
        return FakeConn(), SlowFakeResp()

    monkeypatch.setattr(voice_route, "_open_deepgram_speak_stream", fake_open)
    client = TestClient(app)

    results = {}

    def fetch(label):
        r = client.get(
            "/api/v1/voice/speak/stream",
            params={"text": "Coalesce ₹10,00,000 test.", "speaker_id": "finance"},
        )
        results[label] = (r.status_code, r.content, r.headers.get("x-voice-cache"))

    t1 = threading.Thread(target=fetch, args=("first",))
    t1.start()
    assert entered.wait(timeout=3)

    t2 = threading.Thread(target=fetch, args=("second",))
    t2.start()
    threading.Event().wait(0.1)
    gate.set()

    t1.join(timeout=5)
    t2.join(timeout=5)

    assert len(calls) == 1
    assert results["first"] == (200, b"FIRSTSECOND", "MISS")
    assert results["second"] == (200, b"FIRSTSECOND", "COALESCED")
