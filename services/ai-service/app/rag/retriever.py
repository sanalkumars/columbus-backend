import uuid
from dataclasses import dataclass

import structlog
from sqlalchemy import select, tuple_

from app.core.access import allowed_classifications
from app.core.security import CurrentUser
from app.db.models import Document, DocumentChunk, DocumentStatus
from app.db.session import get_sessionmaker
from app.llm.factory import get_embedding_provider
from app.vectorstore import get_vector_store, namespace_for

log = structlog.get_logger()


@dataclass(frozen=True)
class RetrievedChunk:
    document_id: uuid.UUID
    filename: str
    chunk_index: int
    content: str
    score: float


async def retrieve(
    *, user: CurrentUser, query: str, top_k: int, min_score: float, max_chars: int
) -> list[RetrievedChunk]:
    """Pinecone proposes candidates. Postgres decides what the user may actually see."""
    readable = allowed_classifications(user.role)
    org_id = user.org_uuid

    vector = await get_embedding_provider().embed_query(query)
    matches = await get_vector_store().query(
        namespace_for(org_id),  # only this organization's vectors
        vector,
        top_k=top_k,
        classifications=readable,  # only classes this role may read
    )
    matches = [m for m in matches if m.score >= min_score]
    if not matches:
        return []

    pairs = [(m.document_id, m.chunk_index) for m in matches]
    async with get_sessionmaker()() as session:
        rows = (
            await session.execute(
                select(
                    Document.id,
                    Document.filename,
                    DocumentChunk.chunk_index,
                    DocumentChunk.content,
                )
                .join(DocumentChunk, DocumentChunk.document_id == Document.id)
                .where(
                    Document.organization_id == org_id,
                    DocumentChunk.organization_id == org_id,
                    Document.status == DocumentStatus.READY,  # second check, in Postgres
                    Document.classification.in_(list(readable)),
                    tuple_(DocumentChunk.document_id, DocumentChunk.chunk_index).in_(pairs),
                )
            )
        ).all()
    found = {(r.id, r.chunk_index): r for r in rows}

    chunks: list[RetrievedChunk] = []
    used = 0
    for m in matches:  # keeps Pinecone's ranking
        row = found.get((m.document_id, m.chunk_index))
        if row is None:
            continue  # deleted, reclassified or still processing: the Postgres check wins
        if chunks and used + len(row.content) > max_chars:
            break
        chunks.append(
            RetrievedChunk(
                document_id=row.id,
                filename=row.filename,
                chunk_index=row.chunk_index,
                content=row.content,
                score=m.score,
            )
        )
        used += len(row.content)

    log.info("retrieval_done", candidates=len(matches), kept=len(chunks), dropped=len(matches) - len(chunks))
    return chunks