from langchain_text_splitters import RecursiveCharacterTextSplitter

CHUNK_SIZE = 2800  # characters, about 700 tokens
CHUNK_OVERLAP = 400  # about 100 tokens
MIN_CHUNK_CHARS = 20
MAX_CHUNKS = 2000

_splitter = RecursiveCharacterTextSplitter(
    chunk_size=CHUNK_SIZE,
    chunk_overlap=CHUNK_OVERLAP,
    separators=["\n\n", "\n", ". ", " ", ""],  # prefers paragraph, then line, then sentence breaks
    length_function=len,
)


def chunk_text(text: str) -> list[str]:
    chunks = [c.strip() for c in _splitter.split_text(text)]
    chunks = [c for c in chunks if len(c) >= MIN_CHUNK_CHARS]
    if len(chunks) > MAX_CHUNKS:
        raise ValueError("too many chunks")  # parsing limits make this unreachable in practice
    return chunks