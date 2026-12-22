from abc import ABC, abstractmethod
from collections.abc import AsyncIterator, Sequence

from app.llm.types import ChatMessage, StreamEvent


class LLMProvider(ABC):
    name: str
    model: str

    @abstractmethod
    def stream_chat(
        self,
        *,
        system: str,
        messages: Sequence[ChatMessage],
        max_output_tokens: int | None = None,
    ) -> AsyncIterator[StreamEvent]:
        """Yields TextDelta events, then one Done. Raises LLMError subclasses only."""


class EmbeddingProvider(ABC):
    name: str
    model: str
    dimension: int

    @property
    def space_id(self) -> str:
        """Identifies the vector space. Vectors are only comparable inside the same space."""
        return f"{self.name}:{self.model}:{self.dimension}"

    @abstractmethod
    async def embed_documents(self, texts: Sequence[str]) -> list[list[float]]:
        """One vector per text, in the same order. Used when ingesting documents."""

    @abstractmethod
    async def embed_query(self, text: str) -> list[float]:
        """One vector for a search question. Providers may embed queries differently."""