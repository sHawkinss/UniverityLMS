from dataclasses import dataclass
from collections.abc import Iterator

from app.services.text_chunker import TextChunk

from app.services.embedding_service import (
    HybridEmbedding,
    encode_hybrid
)


@dataclass
class EmbeddedChunk:
    chunk: TextChunk
    embedding: HybridEmbedding


def iter_embedding_batches(
    chunks: list[TextChunk],
    group_size: int = 32,
    batch_size: int = 4
) -> Iterator[list[EmbeddedChunk]]:

    if group_size <= 0:
        raise ValueError("Group size must be positive.")

    if batch_size <= 0:
        raise ValueError("Batch size must be positive.")

    for start in range(0, len(chunks), group_size):

        group = chunks[start:start + group_size]

        texts = [chunk.text for chunk in group]

        embeddings = encode_hybrid(
            texts,
            batch_size=batch_size
        )

        if len(embeddings) != len(group):
            raise RuntimeError("Embedding count mismatch.")

        yield [
            EmbeddedChunk(
                chunk=chunk,
                embedding=embedding
            )
            for chunk, embedding in zip(group, embeddings)
        ]