import io
import re
import zipfile

from docx import Document as DocxDocument
from docx.table import Table
from docx.text.paragraph import Paragraph
from pypdf import PdfReader

MAX_PDF_PAGES = 500
MAX_TEXT_CHARS = 2_000_000
MAX_DOCX_UNZIPPED_BYTES = 200 * 1024 * 1024
MAX_ZIP_ENTRIES = 2000
MIN_TEXT_CHARS = 20

_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


class DocumentParseError(Exception):
    """The message is safe to show to users."""


def _pdf(data: bytes) -> str:
    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            raise DocumentParseError("Password-protected PDFs are not supported.")
        if len(reader.pages) > MAX_PDF_PAGES:
            raise DocumentParseError(f"PDFs are limited to {MAX_PDF_PAGES} pages.")
        parts: list[str] = []
        total = 0
        for page in reader.pages:
            text = page.extract_text() or ""
            total += len(text)
            if total > MAX_TEXT_CHARS:
                raise DocumentParseError("The document contains too much text.")
            parts.append(text)
        return "\n\n".join(parts)
    except DocumentParseError:
        raise
    except Exception as exc:  # noqa: BLE001 (a damaged file can fail in many ways)
        raise DocumentParseError("This PDF could not be read.") from exc


def _check_zip(data: bytes) -> None:
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            infos = archive.infolist()
    except zipfile.BadZipFile as exc:
        raise DocumentParseError("This DOCX file is damaged.") from exc
    if len(infos) > MAX_ZIP_ENTRIES or sum(i.file_size for i in infos) > MAX_DOCX_UNZIPPED_BYTES:
        raise DocumentParseError("This DOCX file is too large to process.")


def _docx(data: bytes) -> str:
    _check_zip(data)  # guards against zip bombs before anything is unpacked
    try:
        doc = DocxDocument(io.BytesIO(data))
        parts: list[str] = []
        for child in doc.element.body.iterchildren():  # keeps paragraphs and tables in order
            tag = child.tag.rsplit("}", 1)[-1]
            if tag == "p":
                parts.append(Paragraph(child, doc).text)
            elif tag == "tbl":
                for row in Table(child, doc).rows:
                    parts.append(" | ".join(cell.text.strip() for cell in row.cells))
        return "\n".join(parts)
    except Exception as exc:  # noqa: BLE001
        raise DocumentParseError("This DOCX file could not be read.") from exc


def _plain(data: bytes) -> str:
    for encoding in ("utf-8-sig", "cp1252"):
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", errors="replace")


def _clean(raw: str) -> str:
    text = raw.replace("\r\n", "\n").replace("\r", "\n")
    text = _CONTROL.sub("", text)
    text = re.sub(r"[ \t]+\n", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def extract_text(data: bytes, extension: str) -> str:
    if extension == ".pdf":
        raw = _pdf(data)
    elif extension == ".docx":
        raw = _docx(data)
    elif extension in {".txt", ".md"}:
        raw = _plain(data)
    else:
        raise DocumentParseError("Unsupported file type.")

    text = _clean(raw)
    if len(text) > MAX_TEXT_CHARS:
        raise DocumentParseError("The document contains too much text.")
    if len(text) < MIN_TEXT_CHARS:
        raise DocumentParseError(
            "No readable text was found. Scanned documents need OCR, which is not supported yet."
        )
    return text