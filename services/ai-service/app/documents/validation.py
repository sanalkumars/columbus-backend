import os
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import PurePosixPath

from fastapi import HTTPException, UploadFile, status


def _is_pdf(head: bytes) -> bool:
    return head.startswith(b"%PDF-")


def _is_zip(head: bytes) -> bool:  # a .docx file is a zip archive
    return head.startswith(b"PK\x03\x04")


def _is_text(head: bytes) -> bool:
    return b"\x00" not in head


@dataclass(frozen=True)
class _Rule:
    content_type: str
    signature_ok: Callable[[bytes], bool]


# the content type is decided here, never taken from the client
ALLOWED: dict[str, _Rule] = {
    ".pdf": _Rule("application/pdf", _is_pdf),
    ".docx": _Rule(
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document", _is_zip
    ),
    ".txt": _Rule("text/plain", _is_text),
    ".md": _Rule("text/markdown", _is_text),
}


@dataclass(frozen=True)
class CheckedUpload:
    filename: str  # for display only; never used in a path
    extension: str
    content_type: str
    size: int


def clean_filename(raw: str) -> str:
    name = raw.replace("\\", "/").split("/")[-1]  # drops any folder part
    name = "".join(ch for ch in name if ch.isprintable() and ch not in '<>:"|?*')
    return " ".join(name.split())[:255]


async def validate_upload(file: UploadFile, max_bytes: int) -> CheckedUpload:
    name = clean_filename(file.filename or "")
    if not name:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "The file has no name")

    extension = PurePosixPath(name).suffix.lower()
    rule = ALLOWED.get(extension)
    if rule is None:
        raise HTTPException(
            status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            f"Unsupported file type. Allowed: {', '.join(sorted(ALLOWED))}",
        )

    file.file.seek(0, os.SEEK_END)
    size = file.file.tell()
    file.file.seek(0)
    if size == 0:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "The file is empty")
    if size > max_bytes:
        raise HTTPException(
            status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            f"The file is larger than {max_bytes // (1024 * 1024)} MB",
        )

    head = await file.read(8192)
    await file.seek(0)
    if not rule.signature_ok(head):
        raise HTTPException(
            status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            "The file content does not match its extension",
        )
    return CheckedUpload(filename=name, extension=extension, content_type=rule.content_type, size=size)