import uuid
from collections.abc import Collection

from sqlalchemy import Select, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.access import Classification
from app.db.models import Document, DocumentStatus


class DocumentRepository:
    """Every read requires the organization and the readable classifications, so none can be forgotten."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    def add(self, document: Document) -> None:
        self._session.add(document)

    @staticmethod
    def _visible(
        org_id: uuid.UUID, readable: Collection[Classification], ready_only: bool
    ) -> Select[tuple[Document]]:
        stmt = select(Document).where(
            Document.organization_id == org_id,
            Document.classification.in_(list(readable)),
        )
        if ready_only:
            stmt = stmt.where(Document.status == DocumentStatus.READY)
        return stmt

    async def get(
        self,
        *,
        org_id: uuid.UUID,
        document_id: uuid.UUID,
        readable: Collection[Classification],
        ready_only: bool,
    ) -> Document | None:
        stmt = self._visible(org_id, readable, ready_only).where(Document.id == document_id)
        return (await self._session.execute(stmt)).scalar_one_or_none()

    async def list(
        self,
        *,
        org_id: uuid.UUID,
        readable: Collection[Classification],
        ready_only: bool,
        limit: int,
        offset: int,
    ) -> list[Document]:
        stmt = (
            self._visible(org_id, readable, ready_only)
            .order_by(Document.created_at.desc(), Document.id)
            .limit(limit)
            .offset(offset)
        )
        return list((await self._session.execute(stmt)).scalars())