"""Model providers behind one interface: complete(system, user) -> text.

Supported: Gemini, Claude (Anthropic), OpenAI, Ollama (local).
Standard library only. Keys come from environment variables or a .env file:
  GEMINI_API_KEY, ANTHROPIC_API_KEY, OPENAI_API_KEY, OLLAMA_HOST (optional)
"""
from __future__ import annotations

import contextvars
import json
import logging
import os
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path
from typing import Callable, List, Optional, Union

logger = logging.getLogger(__name__)

_CALL_CONTEXT: contextvars.ContextVar[Optional[dict]] = contextvars.ContextVar(
    "llm_call_context", default=None
)
_TELEMETRY_LOCK = threading.Lock()
_GEMINI_CALL_COUNT = 0
_GEMINI_TOTAL_INPUT_TOKENS = 0
_GEMINI_TOTAL_OUTPUT_TOKENS = 0


def set_call_context(ctx: dict):
    return _CALL_CONTEXT.set(ctx)


def reset_call_context(token) -> None:
    _CALL_CONTEXT.reset(token)


def get_gemini_telemetry() -> dict:
    with _TELEMETRY_LOCK:
        return {
            "calls": _GEMINI_CALL_COUNT,
            "input_tokens": _GEMINI_TOTAL_INPUT_TOKENS,
            "output_tokens": _GEMINI_TOTAL_OUTPUT_TOKENS,
            "total_tokens": _GEMINI_TOTAL_INPUT_TOKENS + _GEMINI_TOTAL_OUTPUT_TOKENS,
        }


def _ts() -> str:
    return datetime.now().strftime("%H:%M:%S")



class LLMError(RuntimeError):
    pass


class _RetryableRateLimit(LLMError):
    """A rate limit that has been waited out and may be retried once."""


_LOG = None


def set_logger(fn) -> None:
    """Register a function that receives progress lines (retries, waits). The demo prints them."""
    global _LOG
    _LOG = fn


def _log(msg: str) -> None:
    logger.warning("[GEMINI RETRY] %s", msg)
    if _LOG:
        _LOG(msg)


def load_dotenv(path: Optional[str] = None) -> None:
    """Minimal .env reader (KEY=VALUE lines). Existing environment values win."""
    candidates = (
        [Path(path)]
        if path
        else [
            Path(__file__).resolve().parent / ".env",
            Path(__file__).resolve().parent.parent / ".env",
            Path.cwd() / ".env",
        ]
    )
    for p in candidates:
        if p.is_file():
            for line in p.read_text(encoding="utf-8").splitlines():
                line = line.strip()
                if not line or line.startswith("#") or "=" not in line:
                    continue
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


class _RequestPacer:
    """Spread requests out so a per-minute quota is never exceeded.

    Allows a short burst, then one request at a steady pace. In any 60 seconds it
    lets through at most ``per_minute`` requests.
    """

    BURST = 4

    def __init__(self, per_minute: int, clock=time.monotonic, sleep=time.sleep):
        self.per_minute = per_minute
        self.burst = max(1, min(self.BURST, per_minute // 3))
        self.interval = 60.0 / max(1, per_minute - self.burst)
        self._clock, self._sleep = clock, sleep
        self._tokens = float(self.burst)
        self._updated = clock()
        self._lock = threading.Lock()

    def wait(self) -> float:
        """Block until a request may be sent; return the seconds waited."""
        with self._lock:
            now = self._clock()
            self._tokens = min(
                float(self.burst), self._tokens + (now - self._updated) / self.interval
            )
            self._updated = now
            self._tokens -= 1
            delay = max(0.0, -self._tokens * self.interval)
        if delay > 0:
            self._sleep(delay)
        return delay


_GEMINI_HOST = "generativelanguage.googleapis.com"
_RATE_LIMIT_WAIT_SECONDS = 20
_pacer: Optional[_RequestPacer] = None
_pacer_lock = threading.Lock()


def _pace(url: str) -> None:
    """Respect the Gemini free-tier limit. Set GEMINI_RPM=0 for a paid key."""
    global _pacer
    if _GEMINI_HOST not in url:
        return
    try:
        per_minute = int(os.environ.get("GEMINI_RPM", "") or 14)
    except ValueError:
        per_minute = 14
    if per_minute <= 0:
        return
    with _pacer_lock:
        if _pacer is None or _pacer.per_minute != per_minute:
            _pacer = _RequestPacer(per_minute)
        pacer = _pacer
    waited = pacer.wait()
    if waited:
        logger.info("[GEMINI PACING] Waited %.1fs to stay within %d requests/minute", waited, per_minute)


def _wait_out_rate_limit(url: str, code: int, attempt: int, attempts: int) -> bool:
    """Callers that forbid retries still get one after a Gemini rate limit."""
    if code != 429 or _GEMINI_HOST not in url or attempts > 1 or attempt > 1:
        return False
    logger.warning("[GEMINI RATE LIMIT] Waiting %ss before one retry", _RATE_LIMIT_WAIT_SECONDS)
    time.sleep(_RATE_LIMIT_WAIT_SECONDS)
    return True


def _post(url: str, body: dict, headers: dict, timeout: int = 45, attempts: int = 3) -> dict:
    call_context = _CALL_CONTEXT.get() or {}
    request_timeout = call_context.get("request_timeout_seconds")
    if isinstance(request_timeout, (int, float)) and request_timeout > 0:
        timeout = min(timeout, request_timeout)
    transport_attempts = call_context.get("transport_attempts")
    if isinstance(transport_attempts, int) and transport_attempts > 0:
        attempts = min(attempts, transport_attempts)
    data = json.dumps(body).encode("utf-8")
    last = None
    for attempt in range(1, max(attempts, 2) + 1):
        if attempt > attempts and not isinstance(last, _RetryableRateLimit):
            break
        _pace(url)
        req = urllib.request.Request(url, data=data, method="POST",
                                     headers={"Content-Type": "application/json", **headers})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            detail = e.read().decode("utf-8", "replace")[:400]
            last = LLMError(f"HTTP {e.code}: {detail}")
            if _wait_out_rate_limit(url, e.code, attempt, attempts):
                last = _RetryableRateLimit(str(last))
                continue
            if e.code in (429, 500, 502, 503, 529) and attempt < attempts:   # rate limit / overloaded
                wait = 15 * attempt if e.code == 429 else 3 * attempt
                _log(f"HTTP {e.code} ({'rate limit' if e.code == 429 else 'server busy'}), retry {attempt}/{attempts - 1} in {wait}s")
                time.sleep(wait)
                continue
            raise last
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            last = LLMError(f"network error or timeout after {timeout}s: {e}")
            if attempt < attempts:
                _log(f"no reply within {timeout}s ({e.__class__.__name__}), retry {attempt}/{attempts - 1}")
                time.sleep(2)
    raise last or LLMError("request failed")


def _open_stream(url: str, body: dict, headers: dict, timeout: int = 45, attempts: int = 3):
    call_context = _CALL_CONTEXT.get() or {}
    request_timeout = call_context.get("request_timeout_seconds")
    if isinstance(request_timeout, (int, float)) and request_timeout > 0:
        timeout = min(timeout, request_timeout)
    transport_attempts = call_context.get("transport_attempts")
    if isinstance(transport_attempts, int) and transport_attempts > 0:
        attempts = min(attempts, transport_attempts)
    data = json.dumps(body).encode("utf-8")
    last = None
    for attempt in range(1, max(attempts, 2) + 1):
        if attempt > attempts and not isinstance(last, _RetryableRateLimit):
            break
        _pace(url)
        req = urllib.request.Request(
            url,
            data=data,
            method="POST",
            headers={"Content-Type": "application/json", **headers},
        )
        try:
            return urllib.request.urlopen(req, timeout=timeout)
        except urllib.error.HTTPError as exc:
            detail = exc.read().decode("utf-8", "replace")[:400]
            last = LLMError(f"HTTP {exc.code}: {detail}")
            if _wait_out_rate_limit(url, exc.code, attempt, attempts):
                last = _RetryableRateLimit(str(last))
                continue
            if exc.code in (429, 500, 502, 503, 529) and attempt < attempts:
                wait = 15 * attempt if exc.code == 429 else 3 * attempt
                _log(f"HTTP {exc.code} while streaming, retry {attempt}/{attempts - 1} in {wait}s")
                time.sleep(wait)
                continue
            raise last
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            last = LLMError(f"network error or timeout after {timeout}s: {exc}")
            if attempt < attempts:
                _log(f"stream interrupted ({exc.__class__.__name__}), retry {attempt}/{attempts - 1}")
                time.sleep(2)
    raise last or LLMError("stream request failed")


def _sse_json_events(response):
    for raw_line in response:
        line = raw_line.decode("utf-8", "replace").strip()
        if not line.startswith("data:"):
            continue
        data = line[5:].strip()
        if data and data != "[DONE]":
            yield json.loads(data)


def _get(url: str, headers: Optional[dict] = None, timeout: int = 30) -> dict:
    req = urllib.request.Request(url, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        raise LLMError(f"HTTP {e.code}: {e.read().decode('utf-8', 'replace')[:300]}")
    except urllib.error.URLError as e:
        raise LLMError(f"network error: {e}")


from dataclasses import dataclass

@dataclass
class LLMResponse:
    """Response from an LLM call including the text and token usage."""
    text: str
    input_tokens: int = 0
    output_tokens: int = 0
    finish_reason: Optional[str] = None


class LLMClient:
    provider = "base"

    def __init__(self, model: Optional[str] = None, temperature: float = 0.7):
        self.model = model or ""
        self.temperature = temperature

    def complete(self, system: str, user: str) -> LLMResponse:  # pragma: no cover - interface
        raise NotImplementedError

    def complete_streaming(
        self,
        system: str,
        user: str,
        on_text: Callable[[str], None],
    ) -> LLMResponse:
        response = self.complete(system, user)
        on_text(response.text if isinstance(response, LLMResponse) else response)
        return response if isinstance(response, LLMResponse) else LLMResponse(text=response)


class GeminiClient(LLMClient):
    provider = "gemini"
    BASE = "https://generativelanguage.googleapis.com/v1beta"

    def __init__(self, model=None, temperature=0.7, api_key=None):
        super().__init__(model, temperature)
        self.key = api_key or os.environ.get("GEMINI_API_KEY") or os.environ.get("GOOGLE_API_KEY")
        if not self.key:
            raise LLMError("GEMINI_API_KEY is not set")
        self.model = (
            model
            or os.environ.get("GEMINI_MODEL")
            or "gemini-flash-lite-latest"
        )

    def _pick_model(self) -> str:
        """Choose a fast, current text model from the account's model list.

        Short negotiation lines do not need a heavy model, and free-tier limits favour
        light ones, so the order is: the 'flash-lite-latest' alias (always points at a
        current model), then the newest numbered flash-lite, then the newest flash.
        """
        import re
        try:
            data = _get(f"{self.BASE}/models?pageSize=200&key={self.key}")
        except LLMError:
            return "gemini-flash-lite-latest"
        names = []
        for m in data.get("models", []):
            name = m.get("name", "").replace("models/", "")
            if "generateContent" not in m.get("supportedGenerationMethods", []):
                continue
            if "gemini" not in name or "flash" not in name:
                continue
            if any(x in name for x in ("image", "tts", "live", "audio", "exp", "preview", "thinking", "transcribe", "omni")):
                continue
            names.append(name)
        if "gemini-flash-lite-latest" in names:
            return "gemini-flash-lite-latest"

        def ver(n):
            v = re.findall(r"gemini-(\d+(?:\.\d+)?)", n)
            return float(v[0]) if v else 0.0
        lite = [n for n in names if "lite" in n and ver(n) > 0]
        if lite:
            return max(lite, key=ver)
        flash = [n for n in names if ver(n) > 0]
        if flash:
            return max(flash, key=ver)
        return names[0] if names else "gemini-flash-lite-latest"

    def _thinking_config(self):
        """Ask for minimal 'thinking': a short negotiation line does not need long deliberation."""
        import re
        v = re.findall(r"gemini-(\d+)", self.model)
        major = int(v[0]) if v else 0
        if major >= 3:
            return {"thinkingLevel": "low"}
        if major == 2 and "2.5" in self.model:
            return {"thinkingBudget": 0}
        return None

    def complete(self, system, user):
        global _GEMINI_CALL_COUNT, _GEMINI_TOTAL_INPUT_TOKENS, _GEMINI_TOTAL_OUTPUT_TOKENS
        with _TELEMETRY_LOCK:
            _GEMINI_CALL_COUNT += 1
            call_no = _GEMINI_CALL_COUNT

        ctx = _CALL_CONTEXT.get() or {}
        ctx_parts = []
        if ctx.get("scenario"):
            ctx_parts.append(f"Scenario: {ctx['scenario']}")
        if ctx.get("round"):
            ctx_parts.append(f"Round: {ctx['round']}")
        if ctx.get("agent"):
            ctx_parts.append(f"Agent: {ctx['agent']}")
        if ctx.get("attempt"):
            ctx_parts.append(f"Attempt: {ctx['attempt']}")
        ctx_str = " | ".join(ctx_parts) if ctx_parts else "Context: direct"

        logger.info(
            "[GEMINI CALL #%d] Model=%s %s",
            call_no,
            self.model,
            ctx_str,
        )
        t0 = time.perf_counter()

        body = {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": [{"text": user}]}],
            "generationConfig": {
                "temperature": self.temperature,
                "responseMimeType": "application/json",
                "maxOutputTokens": 2048,
            },
        }
        tc = None if getattr(self, "_no_thinking_cfg", False) else self._thinking_config()
        if tc:
            body["generationConfig"]["thinkingConfig"] = tc
        url = f"{self.BASE}/models/{self.model}:generateContent"
        try:
            r = _post(url, body, {"x-goog-api-key": self.key})
        except LLMError as e:
            if tc and "HTTP 400" in str(e):
                # this model does not accept the thinking setting: remember and retry without it
                self._no_thinking_cfg = True
                _log("model rejected the thinking setting, retrying without it")
                body["generationConfig"].pop("thinkingConfig", None)
                try:
                    r = _post(url, body, {"x-goog-api-key": self.key})
                except LLMError as retry_err:
                    elapsed = time.perf_counter() - t0
                    logger.warning(
                        "[GEMINI ERR #%d] Elapsed=%.2fs Error=%s",
                        call_no,
                        elapsed,
                        retry_err,
                    )
                    raise
            else:
                elapsed = time.perf_counter() - t0
                logger.warning(
                    "[GEMINI ERR #%d] Elapsed=%.2fs Error=%s",
                    call_no,
                    elapsed,
                    e,
                )
                raise
        try:
            parts = r["candidates"][0]["content"]["parts"]
            text = "".join(p.get("text", "") for p in parts if not p.get("thought"))

            # Extract token usage from Gemini response
            usage = r.get("usageMetadata", {})
            input_tokens = usage.get("promptTokenCount", 0)
            output_tokens = usage.get("candidatesTokenCount", 0)
            elapsed = time.perf_counter() - t0

            with _TELEMETRY_LOCK:
                _GEMINI_TOTAL_INPUT_TOKENS += int(input_tokens or 0)
                _GEMINI_TOTAL_OUTPUT_TOKENS += int(output_tokens or 0)
                cum_calls = _GEMINI_CALL_COUNT
                cum_tokens = _GEMINI_TOTAL_INPUT_TOKENS + _GEMINI_TOTAL_OUTPUT_TOKENS

            logger.info(
                "[GEMINI OK #%d] Elapsed=%.2fs Tokens=in:%s,out:%s,total:%s ServerTotal=%d_calls/%d_tokens",
                call_no,
                elapsed,
                input_tokens,
                output_tokens,
                input_tokens + output_tokens,
                cum_calls,
                cum_tokens,
            )

            return LLMResponse(
                text=text,
                input_tokens=input_tokens,
                output_tokens=output_tokens,
                finish_reason=r["candidates"][0].get("finishReason"),
            )
        except (KeyError, IndexError):
            raise LLMError(f"unexpected Gemini response: {json.dumps(r)[:300]}")

    def complete_streaming(self, system, user, on_text):
        global _GEMINI_CALL_COUNT, _GEMINI_TOTAL_INPUT_TOKENS, _GEMINI_TOTAL_OUTPUT_TOKENS
        with _TELEMETRY_LOCK:
            _GEMINI_CALL_COUNT += 1
            call_no = _GEMINI_CALL_COUNT
        ctx = _CALL_CONTEXT.get() or {}
        logger.info(
            "[GEMINI STREAM START #%d] Model=%s Scenario=%s Round=%s Agent=%s Attempt=%s",
            call_no,
            self.model,
            ctx.get("scenario", ""),
            ctx.get("round", ""),
            ctx.get("agent", ""),
            ctx.get("attempt", ""),
        )
        started = time.perf_counter()
        body = {
            "systemInstruction": {"parts": [{"text": system}]},
            "contents": [{"role": "user", "parts": [{"text": user}]}],
            "generationConfig": {
                "temperature": self.temperature,
                "responseMimeType": "application/json",
                "maxOutputTokens": 2048,
            },
        }
        thinking_config = None if getattr(self, "_no_thinking_cfg", False) else self._thinking_config()
        if thinking_config:
            body["generationConfig"]["thinkingConfig"] = thinking_config
        url = f"{self.BASE}/models/{self.model}:streamGenerateContent?alt=sse"
        text_parts = []
        usage = {}
        finish_reason = None
        try:
            with _open_stream(url, body, {"x-goog-api-key": self.key}) as response:
                for chunk in _sse_json_events(response):
                    candidate = chunk.get("candidates", [{}])[0]
                    finish_reason = candidate.get("finishReason", finish_reason)
                    for part in candidate.get("content", {}).get("parts", []):
                        text = part.get("text", "")
                        if text and not part.get("thought"):
                            text_parts.append(text)
                            on_text(text)
                    usage = chunk.get("usageMetadata", usage)
        except LLMError as exc:
            if thinking_config and "HTTP 400" in str(exc):
                self._no_thinking_cfg = True
                body["generationConfig"].pop("thinkingConfig", None)
                return self.complete_streaming(system, user, on_text)
            raise

        if not text_parts:
            raise LLMError("Gemini streaming response contained no generated text")
        input_tokens = int(usage.get("promptTokenCount", 0) or 0)
        output_tokens = int(usage.get("candidatesTokenCount", 0) or 0)
        with _TELEMETRY_LOCK:
            _GEMINI_TOTAL_INPUT_TOKENS += input_tokens
            _GEMINI_TOTAL_OUTPUT_TOKENS += output_tokens
        logger.info(
            "[GEMINI STREAM END #%d] Elapsed=%.2fs Tokens=in:%d,out:%d",
            call_no,
            time.perf_counter() - started,
            input_tokens,
            output_tokens,
        )
        return LLMResponse(
            "".join(text_parts), input_tokens, output_tokens, finish_reason
        )


class ClaudeClient(LLMClient):
    provider = "claude"

    def __init__(self, model=None, temperature=0.7, api_key=None):
        super().__init__(model or os.environ.get("CLAUDE_MODEL") or "claude-haiku-5-5", temperature)
        self.key = api_key or os.environ.get("ANTHROPIC_API_KEY")
        if not self.key:
            raise LLMError("ANTHROPIC_API_KEY is not set")

    def complete(self, system, user):
        r = _post("https://api.anthropic.com/v1/messages",
                  {"model": self.model, "max_tokens": 2048, "temperature": self.temperature, "system": system,
                   "messages": [{"role": "user", "content": user}]},
                  {"x-api-key": self.key, "anthropic-version": "2023-06-01"})
        try:
            text = "".join(b.get("text", "") for b in r["content"] if b.get("type") == "text")

            # Extract token usage from Anthropic response
            usage = r.get("usage", {})
            input_tokens = usage.get("input_tokens", 0)
            output_tokens = usage.get("output_tokens", 0)

            return LLMResponse(
                text=text,
                input_tokens=input_tokens,
                output_tokens=output_tokens,
                finish_reason=r.get("stop_reason"),
            )
        except (KeyError, TypeError):
            raise LLMError(f"unexpected Claude response: {json.dumps(r)[:300]}")

    def complete_streaming(self, system, user, on_text):
        body = {
            "model": self.model,
            "max_tokens": 2048,
            "temperature": self.temperature,
            "system": system,
            "messages": [{"role": "user", "content": user}],
            "stream": True,
        }
        text_parts = []
        input_tokens = output_tokens = 0
        finish_reason = None
        with _open_stream(
            "https://api.anthropic.com/v1/messages",
            body,
            {"x-api-key": self.key, "anthropic-version": "2023-06-01"},
        ) as response:
            for event in _sse_json_events(response):
                event_type = event.get("type")
                if event_type == "message_start":
                    input_tokens = int(event.get("message", {}).get("usage", {}).get("input_tokens", 0) or 0)
                elif event_type == "content_block_delta":
                    text = event.get("delta", {}).get("text", "")
                    if text:
                        text_parts.append(text)
                        on_text(text)
                elif event_type == "message_delta":
                    output_tokens = int(event.get("usage", {}).get("output_tokens", 0) or 0)
                    finish_reason = event.get("delta", {}).get("stop_reason")
        if not text_parts:
            raise LLMError("Claude streaming response contained no generated text")
        return LLMResponse(
            "".join(text_parts), input_tokens, output_tokens, finish_reason
        )


class OpenAIClient(LLMClient):
    provider = "openai"

    def __init__(self, model=None, temperature=0.7, api_key=None):
        super().__init__(model or os.environ.get("OPENAI_MODEL") or "gpt-4o-mini", temperature)
        self.key = api_key or os.environ.get("OPENAI_API_KEY")
        if not self.key:
            raise LLMError("OPENAI_API_KEY is not set")

    def complete(self, system, user):
        r = _post("https://api.openai.com/v1/chat/completions",
                  {"model": self.model, "temperature": self.temperature,
                   "max_completion_tokens": 2048, "response_format": {"type": "json_object"},
                   "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}]},
                  {"Authorization": f"Bearer {self.key}"})
        try:
            choice = r["choices"][0]
            text = choice["message"]["content"]

            # Extract token usage from OpenAI response
            usage = r.get("usage", {})
            input_tokens = usage.get("prompt_tokens", 0)
            output_tokens = usage.get("completion_tokens", 0)

            return LLMResponse(
                text=text,
                input_tokens=input_tokens,
                output_tokens=output_tokens,
                finish_reason=choice.get("finish_reason"),
            )
        except (KeyError, IndexError):
            raise LLMError(f"unexpected OpenAI response: {json.dumps(r)[:300]}")

    def complete_streaming(self, system, user, on_text):
        body = {
            "model": self.model,
            "temperature": self.temperature,
            "max_completion_tokens": 2048,
            "response_format": {"type": "json_object"},
            "stream": True,
            "stream_options": {"include_usage": True},
            "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
        }
        text_parts = []
        usage = {}
        finish_reason = None
        with _open_stream(
            "https://api.openai.com/v1/chat/completions",
            body,
            {"Authorization": f"Bearer {self.key}"},
        ) as response:
            for event in _sse_json_events(response):
                usage = event.get("usage", usage) or usage
                for choice in event.get("choices", []):
                    finish_reason = choice.get("finish_reason", finish_reason)
                    text = choice.get("delta", {}).get("content", "")
                    if text:
                        text_parts.append(text)
                        on_text(text)
        if not text_parts:
            raise LLMError("OpenAI streaming response contained no generated text")
        return LLMResponse(
            "".join(text_parts),
            int(usage.get("prompt_tokens", 0) or 0),
            int(usage.get("completion_tokens", 0) or 0),
            finish_reason,
        )


class OllamaClient(LLMClient):
    provider = "ollama"

    def __init__(self, model=None, temperature=0.7, host=None):
        super().__init__(model or os.environ.get("OLLAMA_MODEL") or "llama3.2", temperature)
        self.host = (host or os.environ.get("OLLAMA_HOST") or "http://localhost:11434").rstrip("/")

    def complete(self, system, user):
        r = _post(f"{self.host}/api/chat",
                  {"model": self.model, "stream": False, "format": "json",
                   "options": {"temperature": self.temperature, "num_predict": 2048},
                   "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}]},
                  {}, timeout=180, attempts=2)
        try:
            text = r["message"]["content"]

            # Extract token usage from Ollama response
            # Ollama returns usage in prompt_eval_count and eval_count
            input_tokens = r.get("prompt_eval_count", 0)
            output_tokens = r.get("eval_count", 0)

            return LLMResponse(
                text=text,
                input_tokens=input_tokens,
                output_tokens=output_tokens,
                finish_reason=r.get("done_reason"),
            )
        except KeyError:
            raise LLMError(f"unexpected Ollama response: {json.dumps(r)[:300]}")

    def complete_streaming(self, system, user, on_text):
        text_parts = []
        input_tokens = output_tokens = 0
        finish_reason = None
        with _open_stream(
            f"{self.host}/api/chat",
            {
                "model": self.model,
                "stream": True,
                "format": "json",
                "options": {"temperature": self.temperature, "num_predict": 2048},
                "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}],
            },
            {},
            timeout=180,
            attempts=2,
        ) as response:
            for raw_line in response:
                if not raw_line.strip():
                    continue
                chunk = json.loads(raw_line.decode("utf-8"))
                text = chunk.get("message", {}).get("content", "")
                if text:
                    text_parts.append(text)
                    on_text(text)
                input_tokens = int(chunk.get("prompt_eval_count", input_tokens) or 0)
                output_tokens = int(chunk.get("eval_count", output_tokens) or 0)
                finish_reason = chunk.get("done_reason", finish_reason)
        if not text_parts:
            raise LLMError("Ollama streaming response contained no generated text")
        return LLMResponse(
            "".join(text_parts), input_tokens, output_tokens, finish_reason
        )


class ScriptedClient(LLMClient):
    """Returns pre-written replies in order. Used by the tests; not a model."""
    provider = "scripted"

    def __init__(self, replies: List[Union[str, LLMResponse]]):
        super().__init__("scripted")
        self.replies = list(replies)
        self.calls: List[tuple] = []

    def complete(self, system, user):
        self.calls.append((system, user))
        if not self.replies:
            raise LLMError("no scripted replies left")
        r = self.replies.pop(0)
        if isinstance(r, Exception):
            raise r
        if isinstance(r, LLMResponse):
            return r
        return LLMResponse(text=r)


PROVIDERS = {"gemini": GeminiClient, "claude": ClaudeClient, "openai": OpenAIClient, "ollama": OllamaClient}
KEY_ENV = {"gemini": ("GEMINI_API_KEY", "GOOGLE_API_KEY"), "claude": ("ANTHROPIC_API_KEY",), "openai": ("OPENAI_API_KEY",)}


def make_client(
    provider: str = "auto",
    model: Optional[str] = None,
    temperature: float = 0.7,
    api_key: Optional[str] = None,
    base_url: Optional[str] = None,
) -> Optional[LLMClient]:
    """Build a client. 'auto' picks the first provider with a key; 'offline' returns None."""
    load_dotenv()
    p = (provider or "auto").lower()
    if p == "offline":
        return None
    if p == "auto":
        for name, envs in KEY_ENV.items():
            if api_key or any(os.environ.get(e) for e in envs):
                if name == "ollama":
                    return PROVIDERS[name](model=model, temperature=temperature, host=base_url)
                return PROVIDERS[name](model=model, temperature=temperature, api_key=api_key)
        return None
    if p not in PROVIDERS:
        raise LLMError(f"unknown provider '{provider}', choose from {', '.join(PROVIDERS)} or offline")
    if p == "ollama":
        return PROVIDERS[p](model=model, temperature=temperature, host=base_url)
    return PROVIDERS[p](model=model, temperature=temperature, api_key=api_key)
