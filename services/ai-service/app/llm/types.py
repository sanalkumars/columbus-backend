from dataclasses import dataclass
from typing import Literal


@dataclass(frozen=True, slots=True)
class ChatMessage:
    role: Literal["user", "assistant"]
    content: str


@dataclass(frozen=True, slots=True)
class TextDelta:
    """A piece of the answer, sent to the browser as it arrives."""

    text: str


@dataclass(frozen=True, slots=True)
class Done:
    """Always the last event of a successful stream."""

    tokens_in: int | None
    tokens_out: int | None
    finish_reason: str | None


# round F adds a ToolCall event here; nothing else changes
StreamEvent = TextDelta | Done