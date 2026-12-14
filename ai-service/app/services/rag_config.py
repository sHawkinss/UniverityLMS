import os

from dataclasses import dataclass
from typing import Literal


RetrievalStrategy = Literal[
    "dense",
    "hybrid",
    "advanced",
]

VALID_RETRIEVAL_STRATEGIES: frozenset[str] = frozenset({
    "dense",
    "hybrid",
    "advanced",
})

DEFAULT_RETRIEVAL_STRATEGY: RetrievalStrategy = "dense"

DEFAULT_DENSE_CANDIDATES = 20
DEFAULT_SPARSE_CANDIDATES = 20
DEFAULT_RRF_K = 60
DEFAULT_RERANK_CANDIDATES = 20

MAX_CANDIDATE_LIMIT = 100

DEFAULT_RERANKER_MODEL = "BAAI/bge-reranker-v2-m3"
DEFAULT_RERANKER_BATCH_SIZE = 8
DEFAULT_RERANKER_MAX_LENGTH = 512
DEFAULT_RERANKER_NORMALIZE = False

MAX_RERANKER_BATCH_SIZE = 128
MIN_RERANKER_MAX_LENGTH = 64
MAX_RERANKER_MAX_LENGTH = 1024


class RAGConfigurationError(ValueError):
    """
    Raised when server-side RAG retrieval or reranker
    configuration is invalid.
    """

    pass


@dataclass(frozen=True)
class RAGRetrievalConfig:
    """
    Server-side configuration controlling retrieval strategy,
    hybrid candidate pool sizes, RRF fusion constant, and
    cross-encoder reranker runtime parameters.
    """

    strategy: RetrievalStrategy = DEFAULT_RETRIEVAL_STRATEGY

    dense_candidates: int = DEFAULT_DENSE_CANDIDATES
    sparse_candidates: int = DEFAULT_SPARSE_CANDIDATES
    rrf_k: int = DEFAULT_RRF_K
    rerank_candidates: int = DEFAULT_RERANK_CANDIDATES

    reranker_model: str = DEFAULT_RERANKER_MODEL
    reranker_batch_size: int = DEFAULT_RERANKER_BATCH_SIZE
    reranker_max_length: int = DEFAULT_RERANKER_MAX_LENGTH
    reranker_normalize: bool = DEFAULT_RERANKER_NORMALIZE


def _parse_int_env(
    env_name: str,
    default: int,
    *,
    minimum: int,
    maximum: int | None = None,
) -> int:

    raw = os.getenv(env_name)

    if raw is None or not raw.strip():
        return default

    stripped = raw.strip()

    try:
        value = int(stripped)
    except ValueError:
        raise RAGConfigurationError(
            f"{env_name} must be an integer"
        ) from None

    if value < minimum:
        raise RAGConfigurationError(
            f"{env_name} must be >= {minimum}"
        )

    if maximum is not None and value > maximum:
        raise RAGConfigurationError(
            f"{env_name} must be <= {maximum}"
        )

    return value


def _parse_bool_env(
    env_name: str,
    default: bool,
) -> bool:

    raw = os.getenv(env_name)

    if raw is None or not raw.strip():
        return default

    normalized = raw.strip().lower()

    if normalized in {"1", "true", "yes", "on"}:
        return True

    if normalized in {"0", "false", "no", "off"}:
        return False

    raise RAGConfigurationError(
        f"{env_name} must be a boolean value (true/false)"
    )


def get_retrieval_strategy() -> RetrievalStrategy:

    raw = os.getenv(
        "RAG_RETRIEVAL_STRATEGY",
        DEFAULT_RETRIEVAL_STRATEGY,
    )

    normalized = raw.strip().lower()

    if not normalized:
        return DEFAULT_RETRIEVAL_STRATEGY

    if normalized not in VALID_RETRIEVAL_STRATEGIES:
        raise RAGConfigurationError(
            "RAG_RETRIEVAL_STRATEGY must be one of: "
            "dense, hybrid, advanced"
        )

    return normalized  # type: ignore[return-value]


def get_rag_retrieval_config() -> RAGRetrievalConfig:
    """
    Load and validate server-side RAG retrieval configuration
    from environment variables.

    Basic RAG ("dense") remains the default strategy unless
    explicitly overridden via RAG_RETRIEVAL_STRATEGY.
    """

    strategy = get_retrieval_strategy()

    dense_candidates = _parse_int_env(
        "RAG_DENSE_CANDIDATES",
        DEFAULT_DENSE_CANDIDATES,
        minimum=1,
        maximum=MAX_CANDIDATE_LIMIT,
    )

    sparse_candidates = _parse_int_env(
        "RAG_SPARSE_CANDIDATES",
        DEFAULT_SPARSE_CANDIDATES,
        minimum=1,
        maximum=MAX_CANDIDATE_LIMIT,
    )

    rrf_k = _parse_int_env(
        "RAG_RRF_K",
        DEFAULT_RRF_K,
        minimum=1,
    )

    rerank_candidates = _parse_int_env(
        "RAG_RERANK_CANDIDATES",
        DEFAULT_RERANK_CANDIDATES,
        minimum=1,
        maximum=MAX_CANDIDATE_LIMIT,
    )

    reranker_model = os.getenv(
        "RAG_RERANKER_MODEL",
        DEFAULT_RERANKER_MODEL,
    ).strip()

    if not reranker_model:
        raise RAGConfigurationError(
            "RAG_RERANKER_MODEL must not be empty"
        )

    reranker_batch_size = _parse_int_env(
        "RAG_RERANKER_BATCH_SIZE",
        DEFAULT_RERANKER_BATCH_SIZE,
        minimum=1,
        maximum=MAX_RERANKER_BATCH_SIZE,
    )

    reranker_max_length = _parse_int_env(
        "RAG_RERANKER_MAX_LENGTH",
        DEFAULT_RERANKER_MAX_LENGTH,
        minimum=MIN_RERANKER_MAX_LENGTH,
        maximum=MAX_RERANKER_MAX_LENGTH,
    )

    reranker_normalize = _parse_bool_env(
        "RAG_RERANKER_NORMALIZE",
        DEFAULT_RERANKER_NORMALIZE,
    )

    return RAGRetrievalConfig(
        strategy=strategy,
        dense_candidates=dense_candidates,
        sparse_candidates=sparse_candidates,
        rrf_k=rrf_k,
        rerank_candidates=rerank_candidates,
        reranker_model=reranker_model,
        reranker_batch_size=reranker_batch_size,
        reranker_max_length=reranker_max_length,
        reranker_normalize=reranker_normalize,
    )
