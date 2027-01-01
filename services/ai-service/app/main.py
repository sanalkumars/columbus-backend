import re
import uuid
from contextlib import asynccontextmanager

import structlog
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from app.api import health
from app.api.v1 import chat, conversations, documents, me
from app.core.config import get_settings
from app.core.logging import configure_logging
from app.db.session import get_engine
from app.llm.factory import check_providers
from app.storage.s3 import check_storage
from app.vectorstore import get_vector_store

settings = get_settings()
configure_logging(settings.log_level, json_logs=settings.is_production)
log = structlog.get_logger()

_REQUEST_ID = re.compile(r"[A-Za-z0-9_-]{8,64}")
_UPLOAD_PATH = "/v1/documents"
_FORM_OVERHEAD = 1024 * 1024  # multipart boundaries and the classification field


@asynccontextmanager
async def lifespan(_app: FastAPI):
    check_providers()  # raises at startup if the AI API key is missing
    await check_storage()  # raises at startup if the S3 bucket is unreachable
    await get_vector_store().ensure_ready()  # creates the Pinecone index on first run
    log.info("ai_service_starting", env=settings.env)
    yield
    await get_engine().dispose()  # closes database connections cleanly
    log.info("ai_service_stopping")


app = FastAPI(
    title="Columbus AI Service",
    version="1.0.0",
    lifespan=lifespan,
    # no public API map in production
    docs_url=None if settings.is_production else "/docs",
    redoc_url=None,
    openapi_url=None if settings.is_production else "/openapi.json",
)


@app.middleware("http")
async def limit_upload_size(request: Request, call_next):
    # rejects oversized uploads from the header alone, before the body is read
    if request.method == "POST" and request.url.path == _UPLOAD_PATH:
        length = request.headers.get("content-length", "")
        if not length.isdigit():
            return JSONResponse({"detail": "Content-Length is required"}, status_code=411)
        if int(length) > settings.max_upload_mb * 1024 * 1024 + _FORM_OVERHEAD:
            return JSONResponse(
                {"detail": f"The file is larger than {settings.max_upload_mb} MB"}, status_code=413
            )
    return await call_next(request)


@app.middleware("http")
async def request_context(request: Request, call_next):
    # keep the caller's request id (so one id follows a request across services), if it is sane
    supplied = request.headers.get("x-request-id", "")
    request_id = supplied if _REQUEST_ID.fullmatch(supplied) else uuid.uuid4().hex
    structlog.contextvars.clear_contextvars()
    structlog.contextvars.bind_contextvars(request_id=request_id)
    response = await call_next(request)
    response.headers["X-Request-ID"] = request_id
    return response


app.include_router(health.router)
app.include_router(me.router)
app.include_router(documents.router)
app.include_router(chat.router)
app.include_router(conversations.router)