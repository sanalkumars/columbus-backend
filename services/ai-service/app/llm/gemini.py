import asyncio
import math
import random
from collections.abc import AsyncIterator, Iterator, Sequence
from functools import lru_cache

import httpx
import structlog
from google import genai
from google.genai import errors as genai_errors
from google.genai import types

from app.core.config import get_settings
from app.llm.base import EmbeddingProvider, LLMProvider
from app.llm.errors import (
    LLMConfigError,
    LLMError,
    LLMRateLimited,
    LLMRequestError,
    LLMUnavailable,
)
from app.llm.types import ChatMessage, Done, StreamEvent, TextDelta

log = structlog.get_logger()

_TIMEOUT_MS = 60_000
_MAX_ATTEMPTS = 3
_MAX_BATCH_ITEMS = 50
_MAX_BATCH_TOKENS = 12_000  # estimated; Google's documented limit is higher


@lru_cache
def gemini_client() -> genai.Client:
    key = get_settings().gemini_api_key
    if key is None or not key.get_secret_value().strip():
        raise LLMConfigError("GEMINI_API_KEY is not set")
    return genai.Client(
        api_key=key.get_secret_value(),
        http_options=types.HttpOptions(timeout=_TIMEOUT_MS),
    )


def _map_error(exc: Exception) -> LLMError:
    """Turns SDK and network errors into our own. The details go to the log, not to the caller."""
    if isinstance(exc, LLMError):
        return exc
    if isinstance(exc, genai_errors.APIError):
        code = getattr(exc, "code", None)
        log.warning("gemini_api_error", code=code, detail=str(exc)[:300])
        if code == 429:
            return LLMRateLimited("The AI service is busy. Please try again shortly.")
        if isinstance(code, int) and code >= 500:
            return LLMUnavailable("The AI service is temporarily unavailable.")
        return LLMRequestError("The AI service rejected the request.")
    if isinstance(exc, (httpx.TransportError, TimeoutError, OSError)):
        log.warning("gemini_network_error", error=type(exc).__name__)
        return LLMUnavailable("The AI service is temporarily unavailable.")
    log.error("gemini_unexpected_error", error=type(exc).__name__)
    return LLMError("Unexpected error from the AI service.")


def _retryable(err: LLMError) -> bool:
    return isinstance(err, (LLMRateLimited, LLMUnavailable))


async def _backoff(attempt: int) -> None:
    await asyncio.sleep(min(8.0, 0.5 * 2**attempt) + random.uniform(0, 0.25))


def _chunk_text(chunk: types.GenerateContentResponse) -> str:
    if not chunk.candidates:
        return ""
    content = chunk.candidates[0].content
    if content is None or not content.parts:
        return ""
    return "".join(p.text for p in content.parts if p.text and not getattr(p, "thought", False))


def _finish_reason(chunk: types.GenerateContentResponse) -> str | None:
    if not chunk.candidates or chunk.candidates[0].finish_reason is None:
        return None
    reason = chunk.candidates[0].finish_reason
    return getattr(reason, "name", str(reason))


class GeminiLLM(LLMProvider):
    name = "gemini"

    def __init__(self, model: str) -> None:
        self.model = model

    async def stream_chat(
        self,
        *,
        system: str,
        messages: Sequence[ChatMessage],
        max_output_tokens: int | None = None,
    ) -> AsyncIterator[StreamEvent]:
        if not messages:
            raise ValueError("messages must not be empty")

        contents = [
            types.Content(
                role="model" if m.role == "assistant" else "user",
                parts=[types.Part(text=m.content)],
            )
            for m in messages
        ]
        # temperature, top_p and top_k are deprecated on the newest models, so we do not send them
        config = types.GenerateContentConfig(
            system_instruction=system,
            max_output_tokens=max_output_tokens,
        )

        for attempt in range(_MAX_ATTEMPTS):
            started = False
            try:
                stream = await gemini_client().aio.models.generate_content_stream(
                    model=self.model, contents=contents, config=config
                )
                tokens_in: int | None = None
                tokens_out: int | None = None
                finish: str | None = None
                async for chunk in stream:
                    text = _chunk_text(chunk)
                    if text:
                        started = True
                        yield TextDelta(text)
                    usage = chunk.usage_metadata
                    if usage is not None:
                        tokens_in = usage.prompt_token_count or tokens_in
                        out = (usage.candidates_token_count or 0) + (
                            getattr(usage, "thoughts_token_count", None) or 0
                        )
                        tokens_out = out or tokens_out
                    finish = _finish_reason(chunk) or finish
                yield Done(tokens_in=tokens_in, tokens_out=tokens_out, finish_reason=finish)
                return
            except Exception as exc:  # noqa: BLE001 (GeneratorExit and cancellation are not caught)
                err = _map_error(exc)
                # once text has reached the user, retrying would repeat it
                if started or not _retryable(err) or attempt == _MAX_ATTEMPTS - 1:
                    raise err from exc
                log.warning("gemini_stream_retry", attempt=attempt + 1)
                await _backoff(attempt)


def _normalize(vector: list[float]) -> list[float]:
    norm = math.sqrt(sum(x * x for x in vector))
    return [x / norm for x in vector] if norm else vector


def _batches(texts: Sequence[str]) -> Iterator[list[str]]:
    batch: list[str] = []
    tokens = 0
    for text in texts:
        estimate = len(text) // 3 + 1  # rough, and on the safe side
        if batch and (len(batch) >= _MAX_BATCH_ITEMS or tokens + estimate > _MAX_BATCH_TOKENS):
            yield batch
            batch, tokens = [], 0
        batch.append(text)
        tokens += estimate
    if batch:
        yield batch


class GeminiEmbeddings(EmbeddingProvider):
    name = "gemini"

    def __init__(self, model: str, dimension: int) -> None:
        if not 128 <= dimension <= 3072:
            raise LLMConfigError("EMBEDDING_DIM must be between 128 and 3072 for Gemini")
        self.model = model
        self.dimension = dimension

    async def embed_documents(self, texts: Sequence[str]) -> list[list[float]]:
        return await self._embed(texts, "RETRIEVAL_DOCUMENT")

    async def embed_query(self, text: str) -> list[float]:
        return (await self._embed([text], "RETRIEVAL_QUERY"))[0]

    async def _embed(self, texts: Sequence[str], task_type: str) -> list[list[float]]:
        if not texts:
            return []
        if any(not t.strip() for t in texts):
            raise ValueError("Cannot embed empty text")
        vectors: list[list[float]] = []
        for batch in _batches(texts):
            vectors.extend(await self._embed_batch(batch, task_type))
        return vectors

    async def _embed_batch(self, batch: list[str], task_type: str) -> list[list[float]]:
        config = types.EmbedContentConfig(task_type=task_type, output_dimensionality=self.dimension)
        result = None
        for attempt in range(_MAX_ATTEMPTS):
            try:
                result = await gemini_client().aio.models.embed_content(
                    model=self.model, contents=batch, config=config
                )
                break
            except Exception as exc:  # noqa: BLE001
                err = _map_error(exc)
                if not _retryable(err) or attempt == _MAX_ATTEMPTS - 1:
                    raise err from exc
                log.warning("gemini_embed_retry", attempt=attempt + 1)
                await _backoff(attempt)

        vectors = [list(e.values or []) for e in (result.embeddings or [])] if result else []
        if len(vectors) != len(batch):
            raise LLMError("The embedding service returned an unexpected result.")
        for vector in vectors:
            if len(vector) != self.dimension:
                raise LLMError("The embedding service returned vectors of an unexpected size.")
        # only the full 3072-dimension vectors come pre-normalized
        return vectors if self.dimension == 3072 else [_normalize(v) for v in vectors]