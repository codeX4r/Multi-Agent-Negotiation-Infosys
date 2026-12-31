"""The Gemini client must stay inside a per-minute quota."""

import io
import urllib.error
from unittest.mock import patch

import llm_wording_engine.llm_client as client

URL = "https://generativelanguage.googleapis.com/v1beta/models/x:generateContent"


def test_pacer_never_exceeds_the_limit_in_any_minute():
    now = [0.0]
    pacer = client._RequestPacer(
        14, clock=lambda: now[0], sleep=lambda seconds: now.__setitem__(0, now[0] + seconds)
    )
    sent = []
    for _ in range(80):
        pacer.wait()
        sent.append(now[0])
        now[0] += 0.5
    assert sent[3] < 3
    assert max(sum(1 for t in sent if start <= t < start + 60) for start in sent) <= 14


def test_other_hosts_are_not_paced():
    with patch.object(client, "_RequestPacer", side_effect=AssertionError):
        client._pace("http://127.0.0.1:9/v1")


def test_rate_limited_request_is_retried_once_even_without_transport_retries():
    limited = urllib.error.HTTPError(URL, 429, "quota", {}, io.BytesIO(b"quota"))
    reply = io.BytesIO(b'{"ok": true}')
    token = client.set_call_context({"request_timeout_seconds": 5, "transport_attempts": 1})
    try:
        with (
            patch.object(client, "_pace"),
            patch.object(client.time, "sleep") as sleep,
            patch.object(client.urllib.request, "urlopen", side_effect=[limited, reply]) as send,
        ):
            assert client._post(URL, {}, {}) == {"ok": True}
    finally:
        client.reset_call_context(token)
    assert send.call_count == 2
    sleep.assert_called_once()
