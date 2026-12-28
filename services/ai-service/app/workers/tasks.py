import uuid

import structlog
from celery import Task

from app.core.config import get_settings
from app.core.logging import configure_logging
from app.documents import ingest as pipeline
from app.workers.celery_app import celery_app
from app.workers.runner import run_async

settings = get_settings()
configure_logging(settings.log_level, json_logs=settings.is_production)
log = structlog.get_logger()


def _backoff(retries: int, base: int = 15) -> int:
    return min(300, base * 2**retries)


@celery_app.task(name="documents.ingest", bind=True, max_retries=3)
def ingest_document(self: Task, document_id: str, org_id: str) -> None:
    doc_id, org = uuid.UUID(document_id), uuid.UUID(org_id)
    structlog.contextvars.bind_contextvars(document_id=document_id, org_id=org_id)
    try:
        run_async(pipeline.ingest(doc_id, org))
    except pipeline.PermanentIngestError as exc:
        log.warning("ingest_failed", reason=exc.user_message)
        run_async(pipeline.mark_failed(doc_id, org, exc.user_message))
    except pipeline.TransientIngestError as exc:
        if self.request.retries >= self.max_retries:
            log.error("ingest_gave_up")
            run_async(
                pipeline.mark_failed(
                    doc_id, org, "Processing failed after several attempts. Please retry."
                )
            )
            return
        log.warning("ingest_retrying", attempt=self.request.retries + 1)
        raise self.retry(exc=exc, countdown=_backoff(self.request.retries)) from exc
    except Exception:
        log.exception("ingest_crashed")
        run_async(
            pipeline.mark_failed(doc_id, org, "Processing failed unexpectedly. Please retry.")
        )
    finally:
        structlog.contextvars.clear_contextvars()


def _retry_or_give_up(task: Task, exc: Exception, what: str) -> None:
    if task.request.retries >= task.max_retries:
        log.error(f"{what}_gave_up", error=type(exc).__name__)
        return
    raise task.retry(exc=exc, countdown=_backoff(task.request.retries, 10)) from exc


@celery_app.task(name="documents.sync_classification", bind=True, max_retries=5)
def sync_document_classification(self: Task, document_id: str, org_id: str) -> None:
    try:
        run_async(pipeline.sync_classification(uuid.UUID(document_id), uuid.UUID(org_id)))
    except Exception as exc:  # noqa: BLE001 (idempotent work, so anything is worth a retry)
        _retry_or_give_up(self, exc, "sync_classification")


@celery_app.task(name="documents.purge", bind=True, max_retries=5)
def purge_document(self: Task, storage_key: str, document_id: str, org_id: str) -> None:
    try:
        run_async(pipeline.purge(storage_key, uuid.UUID(document_id), uuid.UUID(org_id)))
    except Exception as exc:  # noqa: BLE001
        _retry_or_give_up(self, exc, "purge")