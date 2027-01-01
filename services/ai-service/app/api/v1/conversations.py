import uuid
from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, Response, status
from pydantic import BaseModel, ConfigDict

from app.core.security import CurrentUserDep
from app.db.models import MessageRole
from app.db.repositories.conversations import ConversationRepository
from app.db.session import SessionDep

router = APIRouter(prefix="/v1/conversations", tags=["conversations"])


class ConversationView(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    title: str | None
    created_at: datetime
    updated_at: datetime


class SourceView(BaseModel):
    index: int
    document_id: uuid.UUID
    filename: str
    chunk_index: int
    cited: bool


class MessageView(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    role: MessageRole
    content: str
    sources: list[SourceView]
    created_at: datetime


class ConversationDetail(ConversationView):
    messages: list[MessageView]


@router.get("", response_model=list[ConversationView])
async def list_conversations(
    user: CurrentUserDep,
    session: SessionDep,
    limit: Annotated[int, Query(ge=1, le=100)] = 30,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[ConversationView]:
    rows = await ConversationRepository(session).list(
        org_id=user.org_uuid, user_id=user.user_uuid, limit=limit, offset=offset
    )
    return [ConversationView.model_validate(r) for r in rows]


@router.get("/{conversation_id}", response_model=ConversationDetail)
async def get_conversation(
    conversation_id: uuid.UUID, user: CurrentUserDep, session: SessionDep
) -> ConversationDetail:
    repo = ConversationRepository(session)
    conversation = await repo.get(
        org_id=user.org_uuid, user_id=user.user_uuid, conversation_id=conversation_id
    )
    if conversation is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Conversation not found")
    messages = await repo.messages(org_id=user.org_uuid, conversation_id=conversation_id)
    return ConversationDetail(
        id=conversation.id,
        title=conversation.title,
        created_at=conversation.created_at,
        updated_at=conversation.updated_at,
        messages=[MessageView.model_validate(m) for m in messages],
    )


@router.delete("/{conversation_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_conversation(
    conversation_id: uuid.UUID, user: CurrentUserDep, session: SessionDep
) -> Response:
    deleted = await ConversationRepository(session).delete(
        org_id=user.org_uuid, user_id=user.user_uuid, conversation_id=conversation_id
    )
    if not deleted:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Conversation not found")
    await session.commit()  # the messages go with it (database cascade)
    return Response(status_code=status.HTTP_204_NO_CONTENT)