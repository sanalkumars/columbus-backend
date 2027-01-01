import uuid
from typing import Any

from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.db.models import Conversation, Message, MessageRole


class ConversationRepository:
    """A conversation belongs to one user. Every query is scoped by organization and user."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def create(self, *, org_id: uuid.UUID, user_id: uuid.UUID, title: str) -> Conversation:
        conversation = Conversation(organization_id=org_id, user_id=user_id, title=title)
        self._session.add(conversation)
        await self._session.flush()
        return conversation

    async def get(
        self, *, org_id: uuid.UUID, user_id: uuid.UUID, conversation_id: uuid.UUID
    ) -> Conversation | None:
        stmt = select(Conversation).where(
            Conversation.id == conversation_id,
            Conversation.organization_id == org_id,
            Conversation.user_id == user_id,
        )
        return (await self._session.execute(stmt)).scalar_one_or_none()

    async def list(
        self, *, org_id: uuid.UUID, user_id: uuid.UUID, limit: int, offset: int
    ) -> list[Conversation]:
        stmt = (
            select(Conversation)
            .where(Conversation.organization_id == org_id, Conversation.user_id == user_id)
            .order_by(Conversation.updated_at.desc(), Conversation.id)
            .limit(limit)
            .offset(offset)
        )
        return list((await self._session.execute(stmt)).scalars())

    async def delete(
        self, *, org_id: uuid.UUID, user_id: uuid.UUID, conversation_id: uuid.UUID
    ) -> bool:
        stmt = (
            delete(Conversation)
            .where(
                Conversation.id == conversation_id,
                Conversation.organization_id == org_id,
                Conversation.user_id == user_id,
            )
            .returning(Conversation.id)
        )
        return (await self._session.execute(stmt)).scalar_one_or_none() is not None

    async def add_message(
        self,
        *,
        org_id: uuid.UUID,
        conversation_id: uuid.UUID,
        role: MessageRole,
        content: str,
        sources: list[dict[str, Any]] | None = None,
        tokens_in: int | None = None,
        tokens_out: int | None = None,
        latency_ms: int | None = None,
    ) -> Message:
        message = Message(
            organization_id=org_id,
            conversation_id=conversation_id,
            role=role,
            content=content,
            sources=sources or [],
            tokens_in=tokens_in,
            tokens_out=tokens_out,
            latency_ms=latency_ms,
        )
        self._session.add(message)
        await self._session.flush()
        return message

    async def touch(self, *, org_id: uuid.UUID, conversation_id: uuid.UUID) -> None:
        await self._session.execute(
            update(Conversation)
            .where(Conversation.id == conversation_id, Conversation.organization_id == org_id)
            .values(updated_at=func.now())
        )

    async def recent_messages(
        self, *, org_id: uuid.UUID, conversation_id: uuid.UUID, limit: int
    ) -> list[Message]:
        """The last `limit` messages, oldest first."""
        if limit <= 0:
            return []
        stmt = (
            select(Message)
            .where(Message.organization_id == org_id, Message.conversation_id == conversation_id)
            .order_by(Message.created_at.desc(), Message.id.desc())
            .limit(limit)
        )
        rows = list((await self._session.execute(stmt)).scalars())
        rows.reverse()
        return rows

    async def messages(
        self, *, org_id: uuid.UUID, conversation_id: uuid.UUID, limit: int = 500
    ) -> list[Message]:
        stmt = (
            select(Message)
            .where(Message.organization_id == org_id, Message.conversation_id == conversation_id)
            .order_by(Message.created_at, Message.id)
            .limit(limit)
        )
        return list((await self._session.execute(stmt)).scalars())