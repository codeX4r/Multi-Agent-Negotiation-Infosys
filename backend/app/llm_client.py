"""Unified LLM client layer for the Negotiation Arena backend.

Delegates provider implementations (Gemini, Claude, OpenAI, Ollama, and
ScriptedClient for tests) to ``llm_wording_engine.llm_client`` so keys,
retries, model selection, and error handling live in one place.
"""

from __future__ import annotations

from typing import Optional

from llm_wording_engine.llm_client import (
    KEY_ENV,
    PROVIDERS,
    ClaudeClient,
    GeminiClient,
    LLMClient,
    LLMError,
    OllamaClient,
    OpenAIClient,
    ScriptedClient,
    load_dotenv,
    make_client,
    set_logger,
)


def build_llm_client(
    provider: str = "auto",
    model: Optional[str] = None,
    temperature: float = 0.7,
) -> Optional[LLMClient]:
    """Return an active LLMClient for the requested provider, or None for offline mode."""
    return make_client(provider=provider, model=model, temperature=temperature)


__all__ = [
    "ClaudeClient",
    "GeminiClient",
    "KEY_ENV",
    "LLMClient",
    "LLMError",
    "OllamaClient",
    "OpenAIClient",
    "PROVIDERS",
    "ScriptedClient",
    "build_llm_client",
    "load_dotenv",
    "make_client",
    "set_logger",
]
