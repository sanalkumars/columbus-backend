import asyncio
import uuid
from functools import lru_cache
from typing import BinaryIO

import boto3
import structlog
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

from app.core.config import get_settings

log = structlog.get_logger()


class StorageError(Exception):
    """Generic and safe to show to a user. Details go to the log."""

class ObjectNotFound(StorageError):
    """The key does not exist in the bucket."""


def document_key(org_id: uuid.UUID, document_id: uuid.UUID, extension: str) -> str:
    # built from ids only: nothing the user typed ever becomes part of the path
    return f"orgs/{org_id}/documents/{document_id}/source{extension}"


def _bucket() -> str:
    bucket = get_settings().s3_bucket
    if not bucket:
        raise StorageError("S3_BUCKET is not set")
    return bucket


@lru_cache
def _client():
    settings = get_settings()
    credentials: dict[str, str] = {}
    if settings.aws_access_key_id and settings.aws_secret_access_key:
        credentials = {
            "aws_access_key_id": settings.aws_access_key_id.get_secret_value(),
            "aws_secret_access_key": settings.aws_secret_access_key.get_secret_value(),
        }
    # without keys, boto3 uses its default chain: environment, then the ECS task role in AWS
    return boto3.client(
        "s3",
        region_name=settings.aws_region,
        config=Config(
            signature_version="s3v4",
            connect_timeout=5,
            read_timeout=30,
            retries={"max_attempts": 4, "mode": "standard"},
        ),
        **credentials,
    )


async def upload_fileobj(fileobj: BinaryIO, key: str, content_type: str) -> None:
    def run() -> None:
        _client().upload_fileobj(
            fileobj,
            _bucket(),
            key,
            ExtraArgs={"ContentType": content_type, "ServerSideEncryption": "AES256"},
        )

    try:
        await asyncio.to_thread(run)  # boto3 is synchronous, so it runs in a worker thread
    except (BotoCoreError, ClientError) as exc:
        log.error("s3_upload_failed", key=key, error=type(exc).__name__)
        raise StorageError("Could not store the file") from exc


async def download_bytes(key: str, max_bytes: int) -> bytes:
    def run() -> bytes:
        try:
            obj = _client().get_object(Bucket=_bucket(), Key=key)
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") in {"NoSuchKey", "404"}:
                raise ObjectNotFound(key) from exc
            raise
        if obj["ContentLength"] > max_bytes:
            raise StorageError("The stored file is larger than allowed")
        return obj["Body"].read()

    try:
        return await asyncio.to_thread(run)
    except (BotoCoreError, ClientError) as exc:
        log.error("s3_download_failed", key=key, error=type(exc).__name__)
        raise StorageError("Could not read the file") from exc


async def delete_object(key: str) -> None:
    def run() -> None:
        _client().delete_object(Bucket=_bucket(), Key=key)

    try:
        await asyncio.to_thread(run)
    except (BotoCoreError, ClientError) as exc:
        log.error("s3_delete_failed", key=key, error=type(exc).__name__)
        raise StorageError("Could not delete the file") from exc


async def check_storage() -> None:
    """Called at startup: a wrong bucket name or bad credentials stop the service immediately."""

    def run() -> None:
        _client().head_bucket(Bucket=_bucket())

    try:
        await asyncio.to_thread(run)
    except (BotoCoreError, ClientError) as exc:
        code = getattr(exc, "response", {}).get("Error", {}).get("Code", type(exc).__name__)
        raise StorageError(f"Cannot reach S3 bucket '{get_settings().s3_bucket}' ({code})") from exc