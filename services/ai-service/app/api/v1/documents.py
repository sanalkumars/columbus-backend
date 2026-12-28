import uuid
from datetime import datetime
from typing import Annotated

import structlog
from fastapi import (
    APIRouter, Depends, File, Form, HTTPException, Query, Response, UploadFile, status,
)
from pydantic import BaseModel

from app.core.access import UPLOADER_ROLES, Classification, allowed_classifications, can_upload
from app.core.config import get_settings
from app.core.security import CurrentUser, CurrentUserDep, require_roles
from app.db.models import Document, DocumentStatus
from app.db.repositories.documents import DocumentRepository
from app.db.session import SessionDep
from app.documents.validation import validate_upload
from app.storage import s3
from app.workers import dispatch

log = structlog.get_logger()
router = APIRouter(prefix="/v1/documents", tags=["documents"])

Staff = Annotated[CurrentUser, Depends(require_roles(*UPLOADER_ROLES))]


class DocumentView(BaseModel):
    id: uuid.UUID
    filename: str
    content_type: str
    size_bytes: int
    classification: Classification
    status: DocumentStatus
    chunk_count: int | None
    created_at: datetime
    uploaded_by: uuid.UUID | None  # shown to uploader roles only
    error: str | None  # shown to uploader roles only


class ReclassifyRequest(BaseModel):
    classification: Classification


def to_view(doc: Document, user: CurrentUser) -> DocumentView:
    staff = can_upload(user.role)
    return DocumentView(
        id=doc.id,
        filename=doc.filename,
        content_type=doc.content_type,
        size_bytes=doc.size_bytes,
        classification=doc.classification,
        status=doc.status,
        chunk_count=doc.chunk_count,
        created_at=doc.created_at,
        uploaded_by=doc.uploaded_by if staff else None,
        error=doc.error if staff else None,
    )


async def _missing_or_busy(
    repo: DocumentRepository, user: CurrentUser, document_id: uuid.UUID, busy_message: str
) -> HTTPException:
    if await repo.exists(org_id=user.org_uuid, document_id=document_id):
        return HTTPException(status.HTTP_409_CONFLICT, busy_message)
    return HTTPException(status.HTTP_404_NOT_FOUND, "Document not found")


async def _enqueue_ingest(session, document: Document) -> None:
    try:
        await dispatch.enqueue("documents.ingest", str(document.id), str(document.organization_id))
    except Exception:
        log.exception("enqueue_failed", document_id=str(document.id))
        await DocumentRepository(session).mark_failed(
            org_id=document.organization_id,
            document_id=document.id,
            message="Processing could not be started. Use reprocess to try again.",
        )
        await session.commit()
        await session.refresh(document)


@router.post("", response_model=DocumentView, status_code=status.HTTP_201_CREATED)
async def upload_document(
    user: Staff,
    session: SessionDep,
    file: Annotated[UploadFile, File()],
    classification: Annotated[Classification, Form()],
) -> DocumentView:
    """Admin, manager and HR only. The uploader chooses the classification."""
    checked = await validate_upload(file, max_bytes=get_settings().max_upload_mb * 1024 * 1024)

    document_id = uuid.uuid4()
    key = s3.document_key(user.org_uuid, document_id, checked.extension)

    # the file goes to S3 first, so a database row never points at a missing object
    try:
        await s3.upload_fileobj(file.file, key, checked.content_type)
    except s3.StorageError:
        raise HTTPException(
            status.HTTP_502_BAD_GATEWAY, "Could not store the file. Please try again."
        ) from None

    document = Document(
        id=document_id,
        organization_id=user.org_uuid,
        uploaded_by=user.user_uuid,
        filename=checked.filename,
        storage_key=key,
        content_type=checked.content_type,
        size_bytes=checked.size,
        classification=classification,
        status=DocumentStatus.QUEUED,
    )
    try:
        DocumentRepository(session).add(document)
        await session.commit()
        await session.refresh(document)  # loads the server-generated timestamps
    except Exception:
        try:
            await s3.delete_object(key)  # do not leave an orphan file behind
        except s3.StorageError:
            pass
        raise

    log.info(
        "document_uploaded",
        document_id=str(document_id),
        org_id=user.org_id,
        classification=classification.value,
        size_bytes=checked.size,
    )
    await _enqueue_ingest(session, document)
    return to_view(document, user)


@router.get("", response_model=list[DocumentView])
async def list_documents(
    user: CurrentUserDep,
    session: SessionDep,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[DocumentView]:
    """Uploader roles see every status. Employees see only ready documents they may read."""
    docs = await DocumentRepository(session).list(
        org_id=user.org_uuid,
        readable=allowed_classifications(user.role),
        ready_only=not can_upload(user.role),
        limit=limit,
        offset=offset,
    )
    return [to_view(d, user) for d in docs]


@router.get("/{document_id}", response_model=DocumentView)
async def get_document(
    document_id: uuid.UUID, user: CurrentUserDep, session: SessionDep
) -> DocumentView:
    doc = await DocumentRepository(session).get(
        org_id=user.org_uuid,
        document_id=document_id,
        readable=allowed_classifications(user.role),
        ready_only=not can_upload(user.role),
    )
    if doc is None:
        # the same answer whether it does not exist or you may not see it
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Document not found")
    return to_view(doc, user)


@router.patch("/{document_id}", response_model=DocumentView)
async def reclassify_document(
    document_id: uuid.UUID, body: ReclassifyRequest, user: Staff, session: SessionDep
) -> DocumentView:
    """Postgres changes first, which takes effect at once. The vectors catch up in the background."""
    repo = DocumentRepository(session)
    doc = await repo.set_classification_if_ready(
        org_id=user.org_uuid, document_id=document_id, classification=body.classification
    )
    if doc is None:
        raise await _missing_or_busy(
            repo, user, document_id, "Only documents that finished processing can be reclassified."
        )
    await session.commit()
    try:
        await dispatch.enqueue("documents.sync_classification", str(document_id), user.org_id)
    except Exception:
        log.exception("sync_enqueue_failed", document_id=str(document_id))
    return to_view(doc, user)


@router.post(
    "/{document_id}/reprocess", response_model=DocumentView, status_code=status.HTTP_202_ACCEPTED
)
async def reprocess_document(
    document_id: uuid.UUID, user: Staff, session: SessionDep
) -> DocumentView:
    """Runs the ingestion again: for failed documents, stuck ones, or after changing the embedding model."""
    repo = DocumentRepository(session)
    doc = await repo.requeue(org_id=user.org_uuid, document_id=document_id)
    if doc is None:
        raise await _missing_or_busy(
            repo, user, document_id, "The document is already queued or being processed."
        )
    await session.commit()
    await _enqueue_ingest(session, doc)
    return to_view(doc, user)


@router.delete("/{document_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_document(document_id: uuid.UUID, user: Staff, session: SessionDep) -> Response:
    repo = DocumentRepository(session)
    storage_key = await repo.delete_if_idle(org_id=user.org_uuid, document_id=document_id)
    if storage_key is None:
        raise await _missing_or_busy(
            repo, user, document_id, "The document is being processed. Try again in a moment."
        )
    await session.commit()  # the row and its chunks are gone: nothing can be retrieved any more
    try:
        await dispatch.enqueue("documents.purge", storage_key, str(document_id), user.org_id)
    except Exception:
        log.exception("purge_enqueue_failed", document_id=str(document_id), storage_key=storage_key)
    return Response(status_code=status.HTTP_204_NO_CONTENT)