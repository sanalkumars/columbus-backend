import asyncio
import uuid
from pathlib import PurePosixPath

import structlog
from sqlalchemy import delete, select

from app.core.config import get_settings
from app.db.models import Document, DocumentChunk, DocumentStatus
from app.db.repositories.documents import DocumentRepository
from app.db.session import get_sessionmaker
from app.documents.chunking import chunk_text
from app.documents.parsing import DocumentParseError, extract_text
from app.llm.errors import LLMConfigError, LLMError, LLMRequestError
from app.llm.factory import get_embedding_provider
from app.storage import s3
from app.vectorstore import (
    VectorRecord,
    VectorStoreError,
    VectorStorePermanent,
    get_vector_store,
    namespace_for,
    vector_id,
)

log = structlog.get_logger()


class IngestError(Exception):
    def __init__(self, user_message: str) -> None:
        super().__init__(user_message)
        self.user_message = user_message  # stored on the document and shown to staff


class PermanentIngestError(IngestError):
    """Retrying will not help."""


class TransientIngestError(IngestError):
    """Worth retrying later."""


async def ingest(document_id: uuid.UUID, org_id: uuid.UUID) -> None:
    async with get_sessionmaker()() as session:
        doc = await DocumentRepository(session).claim_for_processing(
            org_id=org_id, document_id=document_id
        )
        await session.commit()
    if doc is None:
        log.info("ingest_skipped")  # deleted, or already finished
        return

    try:
        await _process(doc)
    except DocumentParseError as exc:
        raise PermanentIngestError(str(exc)) from exc
    except s3.ObjectNotFound as exc:
        raise PermanentIngestError("The stored file could not be found.") from exc
    except (LLMRequestError, LLMConfigError, VectorStorePermanent) as exc:
        log.error("ingest_configuration_problem", error=type(exc).__name__)
        raise PermanentIngestError(
            "Processing failed because of a service problem. Please contact support."
        ) from exc
    except (LLMError, s3.StorageError, VectorStoreError) as exc:
        raise TransientIngestError("A temporary problem interrupted processing.") from exc


async def _process(doc: Document) -> None:
    max_bytes = get_settings().max_upload_mb * 1024 * 1024
    data = await s3.download_bytes(doc.storage_key, max_bytes)

    extension = PurePosixPath(doc.storage_key).suffix.lower()
    text = await asyncio.to_thread(extract_text, data, extension)  # CPU work, kept off the event loop
    chunks = await asyncio.to_thread(chunk_text, text)
    if not chunks:
        raise DocumentParseError("No readable text was found.")

    embedder = get_embedding_provider()
    vectors = await embedder.embed_documents(chunks)

    # replace the stored chunks, so a retry or a reprocess never leaves duplicates
    async with get_sessionmaker()() as session:
        await session.execute(
            delete(DocumentChunk).where(
                DocumentChunk.document_id == doc.id,
                DocumentChunk.organization_id == doc.organization_id,
            )
        )
        session.add_all(
            DocumentChunk(
                organization_id=doc.organization_id,
                document_id=doc.id,
                chunk_index=i,
                content=content,
            )
            for i, content in enumerate(chunks)
        )
        await session.commit()

    records = [
        VectorRecord(
            id=vector_id(doc.id, i),
            values=values,
            metadata={
                "document_id": str(doc.id),
                "chunk_index": i,
                "classification": doc.classification.value,
            },
        )
        for i, values in enumerate(vectors)
    ]
    store = get_vector_store()
    namespace = namespace_for(doc.organization_id)
    await store.upsert(namespace, records)
    # remove leftovers from an earlier run that produced more chunks
    await store.delete_document_vectors(namespace, doc.id, keep={r.id for r in records})

    async with get_sessionmaker()() as session:
        await DocumentRepository(session).mark_ready(
            org_id=doc.organization_id,
            document_id=doc.id,
            embedding_model=embedder.space_id,
            chunk_count=len(chunks),
        )
        await session.commit()
    log.info("ingest_done", chunks=len(chunks), space=embedder.space_id)


async def mark_failed(document_id: uuid.UUID, org_id: uuid.UUID, message: str) -> None:
    async with get_sessionmaker()() as session:
        await DocumentRepository(session).mark_failed(
            org_id=org_id, document_id=document_id, message=message
        )
        await session.commit()


async def sync_classification(document_id: uuid.UUID, org_id: uuid.UUID) -> None:
    """Copies the document's current classification from Postgres onto its vectors."""
    async with get_sessionmaker()() as session:
        doc = (
            await session.execute(
                select(Document).where(
                    Document.id == document_id,
                    Document.organization_id == org_id,
                    Document.status == DocumentStatus.READY,
                )
            )
        ).scalar_one_or_none()
        indexes = (
            list(
                (
                    await session.execute(
                        select(DocumentChunk.chunk_index).where(
                            DocumentChunk.document_id == document_id,
                            DocumentChunk.organization_id == org_id,
                        )
                    )
                ).scalars()
            )
            if doc is not None
            else []
        )
    if doc is None:
        log.info("sync_classification_skipped")
        return
    ids = [vector_id(document_id, i) for i in indexes]
    await get_vector_store().set_classification(namespace_for(org_id), ids, doc.classification)
    log.info("sync_classification_done", vectors=len(ids), classification=doc.classification.value)


async def purge(storage_key: str, document_id: uuid.UUID, org_id: uuid.UUID) -> None:
    """Removes what is left of a deleted document: its file and its vectors."""
    expected_prefix = f"orgs/{org_id}/documents/{document_id}/"
    if not storage_key.startswith(expected_prefix):
        log.error("purge_refused", reason="key does not belong to this document")
        return
    await s3.delete_object(storage_key)
    await get_vector_store().delete_document_vectors(namespace_for(org_id), document_id)
    log.info("purge_done")