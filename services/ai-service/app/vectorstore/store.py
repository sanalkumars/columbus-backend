import asyncio
import hashlib
import re
import uuid
from collections.abc import Callable, Collection, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from functools import lru_cache
from typing import Any, TypeVar

import structlog
from pinecone import Pinecone, ServerlessSpec

from app.core.access import Classification
from app.core.config import get_settings
from app.llm.factory import get_embedding_provider

log = structlog.get_logger()
T = TypeVar("T")

_UPSERT_BATCH = 100
_DELETE_BATCH = 1000


class VectorStoreError(Exception):
    """Base class. Messages are safe to show to users."""


class VectorStoreTransient(VectorStoreError):
    """Throttling, timeouts and server errors. Worth retrying."""


class VectorStorePermanent(VectorStoreError):
    """Bad credentials, quota, wrong index. Retrying will not help."""


@dataclass(frozen=True)
class VectorRecord:
    id: str
    values: list[float]
    metadata: dict[str, str | int]


@dataclass(frozen=True)
class VectorMatch:
    document_id: uuid.UUID
    chunk_index: int
    score: float


def namespace_for(org_id: uuid.UUID | str) -> str:
    return f"org_{org_id}"


def vector_id(document_id: uuid.UUID | str, chunk_index: int) -> str:
    return f"{document_id}:{chunk_index}"


def index_name_for(space_id: str) -> str:
    """One index per embedding space, so vectors from different models never share an index."""
    slug = re.sub(r"[^a-z0-9]+", "-", space_id.lower()).strip("-")
    name = f"kb-{slug}"
    if len(name) <= 45:  # Pinecone's limit
        return name
    digest = hashlib.sha1(space_id.encode()).hexdigest()[:10]
    return f"kb-{slug[:30].rstrip('-')}-{digest}"


def _map_error(exc: Exception) -> VectorStoreError:
    if isinstance(exc, VectorStoreError):
        return exc
    status = getattr(exc, "status", None)
    log.warning("pinecone_error", status=status, error=type(exc).__name__, detail=str(exc)[:300])
    if status is None or status == 429 or (isinstance(status, int) and status >= 500):
        return VectorStoreTransient("The search index is temporarily unavailable.")
    return VectorStorePermanent("The search index rejected the request.")


async def _in_thread(fn: Callable[[], T]) -> T:
    try:
        return await asyncio.to_thread(fn)  # the Pinecone client is synchronous
    except Exception as exc:  # noqa: BLE001
        raise _map_error(exc) from exc


class VectorStore:
    def __init__(self, index_name: str, dimension: int) -> None:
        self.index_name = index_name
        self.dimension = dimension
        self._pc: Pinecone | None = None
        self._index: Any = None

    # ---- setup -------------------------------------------------------------

    def _client(self) -> Pinecone:
        if self._pc is None:
            key = get_settings().pinecone_api_key
            if key is None or not key.get_secret_value().strip():
                raise VectorStorePermanent("PINECONE_API_KEY is not set")
            self._pc = Pinecone(api_key=key.get_secret_value())
        return self._pc

    def _ready_index(self) -> Any:
        if self._index is not None:
            return self._index
        settings = get_settings()
        pc = self._client()
        if self.index_name not in pc.list_indexes().names():
            log.info("pinecone_creating_index", index=self.index_name, dimension=self.dimension)
            try:
                pc.create_index(  # waits until the index is ready
                    name=self.index_name,
                    dimension=self.dimension,
                    metric="cosine",
                    spec=ServerlessSpec(cloud=settings.pinecone_cloud, region=settings.pinecone_region),
                )
            except Exception as exc:  # noqa: BLE001
                if getattr(exc, "status", None) != 409:  # 409: another process created it first
                    raise
        desc = pc.describe_index(self.index_name)
        metric = getattr(desc.metric, "value", desc.metric)
        if desc.dimension != self.dimension or str(metric) != "cosine":
            raise VectorStorePermanent(
                f"Index '{self.index_name}' has dimension {desc.dimension} and metric {metric}, "
                f"but this service needs {self.dimension} and cosine"
            )
        self._index = pc.Index(host=desc.host)
        return self._index

    async def ensure_ready(self) -> None:
        """Called at startup: creates the index if needed and checks its dimension."""
        await _in_thread(self._ready_index)

    # ---- writes ------------------------------------------------------------

    async def upsert(self, namespace: str, records: Sequence[VectorRecord]) -> None:
        def run() -> None:
            index = self._ready_index()
            for start in range(0, len(records), _UPSERT_BATCH):
                batch = records[start : start + _UPSERT_BATCH]
                index.upsert(
                    vectors=[{"id": r.id, "values": r.values, "metadata": r.metadata} for r in batch],
                    namespace=namespace,
                )

        await _in_thread(run)

    async def delete_document_vectors(
        self, namespace: str, document_id: uuid.UUID, keep: Collection[str] = ()
    ) -> None:
        """Deletes every vector of a document except the ids in `keep`."""

        def run() -> None:
            index = self._ready_index()
            doomed: list[str] = []
            for page in index.list(prefix=f"{document_id}:", namespace=namespace):
                doomed.extend(i for i in page if i not in keep)
            for start in range(0, len(doomed), _DELETE_BATCH):
                index.delete(ids=doomed[start : start + _DELETE_BATCH], namespace=namespace)

        await _in_thread(run)

    async def set_classification(
        self, namespace: str, ids: Sequence[str], classification: Classification
    ) -> None:
        def run() -> None:
            index = self._ready_index()

            def update(vector_id_: str) -> None:
                index.update(
                    id=vector_id_,
                    set_metadata={"classification": classification.value},
                    namespace=namespace,
                )

            with ThreadPoolExecutor(max_workers=8) as pool:
                list(pool.map(update, ids))  # list() re-raises any worker error

        await _in_thread(run)

    # ---- reads -------------------------------------------------------------

    async def query(
        self,
        namespace: str,
        vector: list[float],
        *,
        top_k: int,
        classifications: Collection[Classification],
    ) -> list[VectorMatch]:
        allowed = sorted(c.value for c in classifications)
        if not allowed:
            return []  # a role that may read nothing gets nothing, without asking Pinecone

        def run() -> list[VectorMatch]:
            response = self._ready_index().query(
                vector=vector,
                top_k=top_k,
                namespace=namespace,
                filter={"classification": {"$in": allowed}},
                include_metadata=True,
            )
            return [
                VectorMatch(
                    document_id=uuid.UUID(m.metadata["document_id"]),
                    chunk_index=int(m.metadata["chunk_index"]),
                    score=float(m.score),
                )
                for m in response.matches
            ]

        return await _in_thread(run)


@lru_cache
def get_vector_store() -> VectorStore:
    embedder = get_embedding_provider()
    return VectorStore(index_name_for(embedder.space_id), embedder.dimension)