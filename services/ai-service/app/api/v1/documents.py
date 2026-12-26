import uuid
from datetime import datetime
from typing import Annotated

import structlog
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, UploadFile, status
from pydantic import BaseModel

from app.core.access import UPLOADER_ROLES, Classification, allowed_classifications, can_upload
from app.core.config import get_settings
from app.core.security import CurrentUser, CurrentUserDep, require_roles
from app.db.models import Document, DocumentStatus
from app.db.repositories.documents import DocumentRepository
from app.db.session import SessionDep
from app.documents.validation import validate_upload
from app.storage import s3

log = structlog.get_logger()
router = APIRouter(prefix="/v1/documents", tags=["documents"])


class DocumentView(BaseModel):
    id: uuid.UUID
    filename: str
    content_type: str
    size_bytes: int
    classification: Classification
    status: DocumentStatus
    created_at: datetime
    uploaded_by: uuid.UUID | None  # shown to uploader roles only
    error: str | None  # shown to uploader roles only


def to_view(doc: Document, user: CurrentUser) -> DocumentView:
    staff = can_upload(user.role)
    return DocumentView(
        id=doc.id,
        filename=doc.filename,
        content_type=doc.content_type,
        size_bytes=doc.size_bytes,
        classification=doc.classification,
        status=doc.status,
        created_at=doc.created_at,
        uploaded_by=doc.uploaded_by if staff else None,
        error=doc.error if staff else None,
    )


@router.post("", response_model=DocumentView, status_code=status.HTTP_201_CREATED)
async def upload_document(
    user: Annotated[CurrentUser, Depends(require_roles(*UPLOADER_ROLES))],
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
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Could not store the file. Please try again.") from None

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