import asyncio
import math
import time

from app.llm.errors import LLMRequestError
from app.llm.factory import get_embedding_provider, get_llm_provider
from app.llm.gemini import GeminiLLM
from app.llm.types import ChatMessage, Done, TextDelta


def cosine(a: list[float], b: list[float]) -> float:
    return sum(x * y for x, y in zip(a, b, strict=True))  # vectors are normalized


async def main() -> None:
    emb = get_embedding_provider()
    llm = get_llm_provider()
    print("models:", llm.model, "|", emb.model, emb.dimension, "| space:", emb.space_id)

    # 1. embeddings rank the right document first
    docs = [
        "Employees receive 24 days of paid leave per year.",
        "The cafeteria is open from 9am to 3pm on weekdays.",
        "Remote work requires written approval from a manager.",
    ]
    vectors = await emb.embed_documents(docs)
    query = await emb.embed_query("How many vacation days do employees get?")
    norm = math.sqrt(sum(x * x for x in query))
    scores = [round(cosine(query, v), 3) for v in vectors]
    print("dimension:", len(query), "| norm:", round(norm, 4), "| scores:", scores)
    assert scores.index(max(scores)) == 0, "the leave policy should rank first"

    # 2. batching keeps count and order
    many = [f"Policy number {i}: staff must follow rule {i} at all times." for i in range(120)]
    batch_vectors = await emb.embed_documents(many)
    assert len(batch_vectors) == 120
    single = (await emb.embed_documents([many[100]]))[0]
    print("order check (expect about 1.0):", round(cosine(single, batch_vectors[100]), 4))

    # 3. empty input is refused before any request is sent
    try:
        await emb.embed_documents(["   "])
    except ValueError as exc:
        print("empty text ->", exc)

    # 4. streaming chat
    start = time.perf_counter()
    first: float | None = None
    async for event in llm.stream_chat(
        system="Answer in one short sentence.",
        messages=[ChatMessage("user", "What is retrieval augmented generation?")],
    ):
        if isinstance(event, TextDelta):
            if first is None:
                first = time.perf_counter() - start
            print(event.text, end="", flush=True)
        elif isinstance(event, Done):
            print()
            print("tokens in/out:", event.tokens_in, event.tokens_out, "| finish:", event.finish_reason)
    print("first token after:", round(first or 0, 2), "s | total:", round(time.perf_counter() - start, 2), "s")

    # 5. a bad model name becomes our own error, not a raw SDK exception
    try:
        async for _ in GeminiLLM("no-such-model").stream_chat(
            system="x", messages=[ChatMessage("user", "hi")]
        ):
            pass
    except LLMRequestError as exc:
        print("bad model ->", type(exc).__name__, "|", exc)
    else:
        raise SystemExit("expected an error for the unknown model")


asyncio.run(main())