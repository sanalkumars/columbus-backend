from functools import lru_cache

from app.core.config import get_settings
from app.llm.base import EmbeddingProvider, LLMProvider
from app.llm.errors import LLMConfigError
from app.llm.gemini import GeminiEmbeddings, GeminiLLM, gemini_client


@lru_cache
def get_llm_provider() -> LLMProvider:
    settings = get_settings()
    if settings.llm_provider == "gemini":
        return GeminiLLM(model=settings.gemini_chat_model)
    # anthropic and bedrock arrive right after round E
    raise LLMConfigError(f"LLM provider '{settings.llm_provider}' is not implemented yet")


@lru_cache
def get_embedding_provider() -> EmbeddingProvider:
    settings = get_settings()
    if settings.embedding_provider == "gemini":
        return GeminiEmbeddings(model=settings.gemini_embed_model, dimension=settings.embedding_dim)
    raise LLMConfigError(f"Embedding provider '{settings.embedding_provider}' is not implemented yet")


def check_providers() -> None:
    """Called at startup, so a missing key stops the service immediately and loudly."""
    settings = get_settings()
    get_llm_provider()
    get_embedding_provider()
    if "gemini" in (settings.llm_provider, settings.embedding_provider):
        gemini_client()