from collections import Counter
from dataclasses import dataclass
from functools import lru_cache
from hashlib import blake2b
import math
from math import isfinite
import os
import re
import time

from app.services.tokenizer_service import (
    MODEL_NAME,
    get_embedding_provider,
    get_tokenizer,
    count_tokens
)


EMBEDDING_DIMENSION = 1024
MAX_LENGTH = 512
DEFAULT_GEMINI_EMBEDDING_MODEL = "gemini-embedding-001"
GEMINI_EMBED_MAX_BATCH = 32
SPARSE_HASH_SPACE = 2_000_000_000
_SPARSE_WORD_PATTERN = re.compile(r"\w+", re.UNICODE)


@dataclass
class SparseVector:
    indices: list[int]
    values: list[float]


@dataclass
class HybridEmbedding:
    dense_vector: list[float]
    sparse_vector: SparseVector


@lru_cache(maxsize=1)
def get_embedding_model():
    from FlagEmbedding import BGEM3FlagModel

    return BGEM3FlagModel(
        MODEL_NAME,
        devices="cpu",
        use_fp16=False,
        normalize_embeddings=True
    )


def _validate_inputs(texts: list[str], batch_size: int) -> None:
    if batch_size <= 0:
        raise ValueError("Batch size must be positive.")

    if not texts:
        return

    special_tokens = get_tokenizer().num_special_tokens_to_add(
        pair=False
    )

    for text in texts:
        if not text.strip():
            raise ValueError("Text must not be empty.")

        if count_tokens(text) + special_tokens > MAX_LENGTH:
            raise ValueError("Text exceeds maximum token length.")


def _encode_raw(
    texts: list[str],
    batch_size: int,
    return_dense: bool,
    return_sparse: bool
):
    _validate_inputs(texts, batch_size)

    if not texts:
        return {
            "dense_vecs": [],
            "lexical_weights": []
        }

    model = get_embedding_model()

    return model.encode(
        texts,
        batch_size=batch_size,
        max_length=MAX_LENGTH,
        return_dense=return_dense,
        return_sparse=return_sparse,
        return_colbert_vecs=False
    )


def _parse_dense(result, expected_count):
    import numpy as np

    vectors = np.asarray(
        result["dense_vecs"],
        dtype=np.float32
    )

    if expected_count == 0:
        return []

    if vectors.shape != (expected_count, EMBEDDING_DIMENSION):
        raise RuntimeError("Invalid embedding dimensions.")

    if not np.isfinite(vectors).all():
        raise RuntimeError("Invalid dense vector values.")

    return vectors.tolist()


def _parse_sparse(result, expected_count):
    lexical_weights = result["lexical_weights"]

    if len(lexical_weights) != expected_count:
        raise RuntimeError("Invalid sparse embedding count.")

    vectors = []

    for weights in lexical_weights:
        pairs = sorted(
            (int(token_id), float(weight))
            for token_id, weight in weights.items()
        )

        if any(
            index < 0 or not isfinite(weight) or weight < 0
            for index, weight in pairs
        ):
            raise RuntimeError("Invalid sparse vector values.")

        pairs = [
            (index, weight)
            for index, weight in pairs
            if weight > 0
        ]

        vectors.append(
            SparseVector(
                indices=[index for index, _ in pairs],
                values=[weight for _, weight in pairs]
            )
        )

    return vectors


def _l2_normalize(values: list[float]) -> list[float]:
    if len(values) != EMBEDDING_DIMENSION:
        raise RuntimeError("Invalid embedding dimensions.")

    if not all(isfinite(value) for value in values):
        raise RuntimeError("Invalid dense vector values.")

    norm = math.sqrt(sum(value * value for value in values))
    if not isfinite(norm) or norm <= 0.0:
        raise RuntimeError("Invalid zero-norm embedding vector.")

    return [float(value / norm) for value in values]


def _encode_lexical_sparse(texts: list[str]) -> list[SparseVector]:
    vectors: list[SparseVector] = []

    for text in texts:
        tokens = [
            token
            for token in _SPARSE_WORD_PATTERN.findall(text.lower())
            if token.strip("_")
        ]
        counts = Counter(tokens)
        weights_by_index: dict[int, float] = {}

        for token, count in counts.items():
            index = (
                int.from_bytes(
                    blake2b(token.encode("utf-8"), digest_size=4).digest(),
                    "big",
                )
                % SPARSE_HASH_SPACE
            )
            weight = 1.0 + math.log(count)
            weights_by_index[index] = weights_by_index.get(index, 0.0) + weight

        sorted_pairs = sorted(weights_by_index.items())
        vectors.append(
            SparseVector(
                indices=[index for index, _ in sorted_pairs],
                values=[float(weight) for _, weight in sorted_pairs],
            )
        )

    return vectors


def _encode_gemini_dense(
    texts: list[str],
    batch_size: int = 4,
) -> list[list[float]]:
    if not texts:
        return []

    from google.genai import errors, types
    from app.services.gemini_service import (
        GeminiRequestError,
        create_gemini_client,
    )

    model_name = (
        os.getenv("GEMINI_EMBEDDING_MODEL", DEFAULT_GEMINI_EMBEDDING_MODEL).strip()
        or DEFAULT_GEMINI_EMBEDDING_MODEL
    )
    effective_batch = min(max(batch_size, 1), GEMINI_EMBED_MAX_BATCH)
    dense_vectors: list[list[float]] = []

    with create_gemini_client() as client:
        for start in range(0, len(texts), effective_batch):
            batch = texts[start:start + effective_batch]
            response = None

            for attempt in range(3):
                try:
                    response = client.models.embed_content(
                        model=model_name,
                        contents=batch,
                        config=types.EmbedContentConfig(
                            output_dimensionality=EMBEDDING_DIMENSION,
                        ),
                    )
                    break
                except errors.APIError as exc:
                    if exc.code in (429, 500, 503) and attempt < 2:
                        time.sleep(1.0 * (attempt + 1))
                        continue
                    raise GeminiRequestError(
                        message=f"Gemini embedding request failed: HTTP {exc.code}",
                        status_code=exc.code,
                    ) from None

            embeddings = getattr(response, "embeddings", None)
            if not embeddings or len(embeddings) != len(batch):
                raise RuntimeError("Invalid Gemini embedding count.")

            for item in embeddings:
                raw_values = list(getattr(item, "values", []) or [])
                dense_vectors.append(_l2_normalize([float(v) for v in raw_values]))

    return dense_vectors


def encode_dense(
    texts: list[str],
    batch_size: int = 4
) -> list[list[float]]:
    _validate_inputs(texts, batch_size)
    if not texts:
        return []

    if get_embedding_provider() == "gemini":
        return _encode_gemini_dense(texts, batch_size=batch_size)

    result = _encode_raw(texts, batch_size, True, False)

    return _parse_dense(result, len(texts))


def encode_sparse(
    texts: list[str],
    batch_size: int = 4
) -> list[SparseVector]:
    _validate_inputs(texts, batch_size)
    if not texts:
        return []

    if get_embedding_provider() == "gemini":
        return _encode_lexical_sparse(texts)

    result = _encode_raw(texts, batch_size, False, True)

    return _parse_sparse(result, len(texts))


def encode_hybrid(
    texts: list[str],
    batch_size: int = 4
) -> list[HybridEmbedding]:
    _validate_inputs(texts, batch_size)
    if not texts:
        return []

    if get_embedding_provider() == "gemini":
        dense_vectors = _encode_gemini_dense(texts, batch_size=batch_size)
        sparse_vectors = _encode_lexical_sparse(texts)
    else:
        result = _encode_raw(texts, batch_size, True, True)
        dense_vectors = _parse_dense(result, len(texts))
        sparse_vectors = _parse_sparse(result, len(texts))

    return [
        HybridEmbedding(
            dense_vector=dense,
            sparse_vector=sparse
        )
        for dense, sparse in zip(
            dense_vectors, sparse_vectors
        )
    ]