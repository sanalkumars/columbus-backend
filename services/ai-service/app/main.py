import re
import uuid
from contextlib import asynccontextmanager

import structlog
from fastapi import FastAPI, Request

from app.api import health
from app.api.v1 import me
from app.core.config import get_settings
from app.core.logging import configure_logging
from app.db.session import get_engine
from app.llm.factory import check_providers

settings = get_settings()
configure_logging(settings.log_level, json_logs=settings.is_production)
log = structlog.get_logger()

_REQUEST_ID = re.compile(r"[A-Za-z0-9_-]{8,64}")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    check_providers()  # raises at startup if the API key is missing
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