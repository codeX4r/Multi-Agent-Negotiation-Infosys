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
