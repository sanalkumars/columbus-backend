import uuid
from collections.abc import Collection
from datetime import UTC, datetime, timedelta

from sqlalchemy import Select, and_, delete, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.access import Classification
from app.db.models import Document, DocumentStatus

STALE_AFTER = timedelta(minutes=15)  # a queued or processing document older than this is stuck


def _stale_cutoff() -> datetime:
    return datetime.now(UTC) - STALE_AFTER


class DocumentRepository:
    """Every query requires the organization, so none can forget it."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    def add(self, document: Document) -> None:
        self._session.add(document)

    # ---- reads (role-aware) -----------------------------------------------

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

    async def exists(self, *, org_id: uuid.UUID, document_id: uuid.UUID) -> bool:
        stmt = select(Document.id).where(
            Document.id == document_id, Document.organization_id == org_id
        )
        return (await self._session.execute(stmt)).first() is not None

    # ---- staff actions (atomic) -------------------------------------------

    async def delete_if_idle(self, *, org_id: uuid.UUID, document_id: uuid.UUID) -> str | None:
        """Deletes the row (chunks go with it) and returns its storage key. None if missing or busy."""
        stmt = (
            delete(Document)
            .where(
                Document.id == document_id,
                Document.organization_id == org_id,
                or_(
                    Document.status != DocumentStatus.PROCESSING,
                    Document.updated_at < _stale_cutoff(),
                ),
            )
            .returning(Document.storage_key)
        )
        return (await self._session.execute(stmt)).scalar_one_or_none()

    async def set_classification_if_ready(
        self, *, org_id: uuid.UUID, document_id: uuid.UUID, classification: Classification
    ) -> Document | None:
        stmt = (
            update(Document)
            .where(
                Document.id == document_id,
                Document.organization_id == org_id,
                Document.status == DocumentStatus.READY,
            )
            .values(classification=classification)
            .returning(Document)
        )
        return (await self._session.execute(stmt)).scalar_one_or_none()

    async def requeue(self, *, org_id: uuid.UUID, document_id: uuid.UUID) -> Document | None:
        """Ready or failed documents can be reprocessed. So can queued or processing ones that got stuck."""
        stmt = (
            update(Document)
            .where(
                Document.id == document_id,
                Document.organization_id == org_id,
                or_(
                    Document.status.in_([DocumentStatus.READY, DocumentStatus.FAILED]),
                    and_(
                        Document.status.in_([DocumentStatus.QUEUED, DocumentStatus.PROCESSING]),
                        Document.updated_at < _stale_cutoff(),
                    ),
                ),
            )
            .values(status=DocumentStatus.QUEUED, error=None)
            .returning(Document)
        )
        return (await self._session.execute(stmt)).scalar_one_or_none()

    # ---- worker transitions -----------------------------------------------

    async def claim_for_processing(
        self, *, org_id: uuid.UUID, document_id: uuid.UUID
    ) -> Document | None:
        stmt = (
            update(Document)
            .where(
                Document.id == document_id,
                Document.organization_id == org_id,
                Document.status.in_([DocumentStatus.QUEUED, DocumentStatus.PROCESSING]),
            )
            .values(status=DocumentStatus.PROCESSING, error=None)
            .returning(Document)
        )
        return (await self._session.execute(stmt)).scalar_one_or_none()

    async def mark_ready(
        self, *, org_id: uuid.UUID, document_id: uuid.UUID, embedding_model: str, chunk_count: int
    ) -> None:
        await self._session.execute(
            update(Document)
            .where(Document.id == document_id, Document.organization_id == org_id)
            .values(
                status=DocumentStatus.READY,
                embedding_model=embedding_model,
                chunk_count=chunk_count,
                error=None,
            )
        )

    async def mark_failed(self, *, org_id: uuid.UUID, document_id: uuid.UUID, message: str) -> None:
        await self._session.execute(
            update(Document)
            .where(Document.id == document_id, Document.organization_id == org_id)
            .values(status=DocumentStatus.FAILED, error=message[:500])
        )