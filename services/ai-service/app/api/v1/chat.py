import asyncio
import json
import time
import uuid
from collections.abc import AsyncIterator
from typing import Annotated, Any

import structlog
from fastapi import APIRouter, HTTPException, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, StringConstraints

from app.core.config import get_settings
from app.core.security import CurrentUser, CurrentUserDep
from app.db.models import MessageRole
from app.db.repositories.conversations import ConversationRepository
from app.db.session import get_sessionmaker
from app.llm.errors import LLMError
from app.llm.factory import get_llm_provider
from app.llm.types import ChatMessage, Done, TextDelta
from app.rag.prompts import (
    NO_CONTEXT_ANSWER,
    SYSTEM_PROMPT,
    build_history,
    build_user_turn,
    extract_citations,
    retrieval_query,
)
from app.rag.retriever import RetrievedChunk, retrieve
from app.vectorstore import VectorStoreError

log = structlog.get_logger()
router = APIRouter(prefix="/v1/chat", tags=["chat"])

MAX_MESSAGE_CHARS = 4000


class ChatRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    conversation_id: uuid.UUID | None = None  # omit to start a new conversation
    message: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_MESSAGE_CHARS)
    ]


def _sse(event: str, data: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def _title(question: str) -> str:
    flat = " ".join(question.split())
    return flat if len(flat) <= 60 else flat[:57].rstrip() + "..."


@router.post(
    "",
    response_class=StreamingResponse,
    responses={200: {"content": {"text/event-stream": {}}, "description": "Server-sent events"}},
)
async def chat(body: ChatRequest, user: CurrentUserDep) -> StreamingResponse:
    """Streams the answer as events: `meta`, many `delta`, then `done` (or `error`)."""
    started = time.perf_counter()
    settings = get_settings()
    org_id, user_id = user.org_uuid, user.user_uuid
    question = body.message

    # 1. conversation, history and the user's message, in one short transaction
    async with get_sessionmaker()() as session:
        repo = ConversationRepository(session)
        if body.conversation_id is None:
            conversation = await repo.create(org_id=org_id, user_id=user_id, title=_title(question))
            history_rows = []
        else:
            conversation = await repo.get(
                org_id=org_id, user_id=user_id, conversation_id=body.conversation_id
            )
            if conversation is None:
                raise HTTPException(status.HTTP_404_NOT_FOUND, "Conversation not found")
            history_rows = await repo.recent_messages(
                org_id=org_id,
                conversation_id=conversation.id,
                limit=settings.chat_history_messages,
            )
        await repo.add_message(
            org_id=org_id, conversation_id=conversation.id, role=MessageRole.USER, content=question
        )
        await repo.touch(org_id=org_id, conversation_id=conversation.id)
        await session.commit()
        conversation_id = conversation.id
    history = build_history([(m.role.value, m.content) for m in history_rows])

    # 2. retrieval, with no database transaction open
    try:
        chunks = await retrieve(
            user=user,
            query=retrieval_query(question, history),
            top_k=settings.chat_top_k,
            min_score=settings.chat_min_score,
            max_chars=settings.chat_context_chars,
        )
    except (LLMError, VectorStoreError) as exc:
        log.warning("chat_retrieval_failed", error=type(exc).__name__)
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "The assistant is temporarily unavailable. Please try again.",
        ) from None

    log.info(
        "chat_started",
        conversation_id=str(conversation_id),
        chunks=len(chunks),
        history_messages=len(history),
    )
    return StreamingResponse(
        _stream(
            user=user,
            conversation_id=conversation_id,
            question=question,
            history=history,
            chunks=chunks,
            started=started,
        ),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


async def _stream(
    *,
    user: CurrentUser,
    conversation_id: uuid.UUID,
    question: str,
    history: list[ChatMessage],
    chunks: list[RetrievedChunk],
    started: float,
) -> AsyncIterator[str]:
    settings = get_settings()
    sources = [
        {
            "index": i,
            "document_id": str(c.document_id),
            "filename": c.filename,
            "chunk_index": c.chunk_index,
        }
        for i, c in enumerate(chunks, start=1)
    ]
    yield _sse("meta", {"conversation_id": str(conversation_id), "sources": sources})

    parts: list[str] = []
    done: Done | None = None

    if not chunks:
        # nothing readable matched: no model call, and no hint that hidden documents exist
        log.info("chat_no_context")
        parts.append(NO_CONTEXT_ANSWER)
        yield _sse("delta", {"text": NO_CONTEXT_ANSWER})
        done = Done(tokens_in=None, tokens_out=None, finish_reason="NO_CONTEXT")
    else:
        messages = [*history, ChatMessage("user", build_user_turn(question, chunks))]
        try:
            async for event in get_llm_provider().stream_chat(
                system=SYSTEM_PROMPT,
                messages=messages,
                max_output_tokens=settings.chat_max_output_tokens,
            ):
                if isinstance(event, TextDelta):
                    parts.append(event.text)
                    yield _sse("delta", {"text": event.text})
                elif isinstance(event, Done):
                    done = event
        except LLMError as exc:
            log.warning("chat_generation_failed", error=type(exc).__name__)
            yield _sse("error", {"message": str(exc)})  # LLMError messages are safe to show
            return
        except asyncio.CancelledError:
            log.info("chat_client_disconnected", conversation_id=str(conversation_id))
            raise

    answer = "".join(parts).strip()
    if not answer:
        log.warning("chat_empty_answer", finish_reason=done.finish_reason if done else None)
        yield _sse(
            "error",
            {"message": "The assistant could not produce an answer. Please rephrase your question."},
        )
        return

    cited = extract_citations(answer, len(chunks))
    latency_ms = int((time.perf_counter() - started) * 1000)
    stored_sources = [{**s, "cited": s["index"] in cited} for s in sources]
    try:
        async with get_sessionmaker()() as session:
            repo = ConversationRepository(session)
            message = await repo.add_message(
                org_id=user.org_uuid,
                conversation_id=conversation_id,
                role=MessageRole.ASSISTANT,
                content=answer,
                sources=stored_sources,
                tokens_in=done.tokens_in if done else None,
                tokens_out=done.tokens_out if done else None,
                latency_ms=latency_ms,
            )
            await repo.touch(org_id=user.org_uuid, conversation_id=conversation_id)
            await session.commit()
            message_id = message.id
    except Exception:
        log.exception("chat_save_failed", conversation_id=str(conversation_id))
        yield _sse("error", {"message": "Your answer could not be saved. Please try again."})
        return

    log.info(
        "chat_finished",
        conversation_id=str(conversation_id),
        latency_ms=latency_ms,
        tokens_in=done.tokens_in if done else None,
        tokens_out=done.tokens_out if done else None,
        cited=cited,
    )
    yield _sse(
        "done",
        {
            "message_id": str(message_id),
            "cited": cited,
            "tokens_in": done.tokens_in if done else None,
            "tokens_out": done.tokens_out if done else None,
            "latency_ms": latency_ms,
            "finish_reason": done.finish_reason if done else None,
        },
    )