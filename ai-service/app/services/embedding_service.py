from dataclasses import dataclass
from functools import lru_cache
from math import isfinite

import numpy as np
from FlagEmbedding import BGEM3FlagModel

from app.services.tokenizer_service import (
    MODEL_NAME,
    get_tokenizer,
    count_tokens
)


EMBEDDING_DIMENSION = 1024
MAX_LENGTH = 512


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
    return BGEM3FlagModel(
        MODEL_NAME,
        devices="cpu",
        use_fp16=False,
        normalize_embeddings=True
    )


def _encode_raw(
    texts: list[str],
    batch_size: int,
    return_dense: bool,
    return_sparse: bool
):
    if batch_size <= 0:
        raise ValueError("Batch size must be positive.")

    if not texts:
        return {
            "dense_vecs": np.empty((0, EMBEDDING_DIMENSION)),
            "lexical_weights": []
        }

    special_tokens = get_tokenizer().num_special_tokens_to_add(
        pair=False
    )

    for text in texts:
        if not text.strip():
            raise ValueError("Text must not be empty.")

        if count_tokens(text) + special_tokens > MAX_LENGTH:
            raise ValueError("Text exceeds maximum token length.")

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
    vectors = np.asarray(
        result["dense_vecs"],
        dtype=np.float32
    )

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


def encode_dense(
    texts: list[str],
    batch_size: int = 4
) -> list[list[float]]:

    result = _encode_raw(texts, batch_size, True, False)

    return _parse_dense(result, len(texts))


def encode_sparse(
    texts: list[str],
    batch_size: int = 4
) -> list[SparseVector]:

    result = _encode_raw(texts, batch_size, False, True)

    return _parse_sparse(result, len(texts))


def encode_hybrid(
    texts: list[str],
    batch_size: int = 4
) -> list[HybridEmbedding]:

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