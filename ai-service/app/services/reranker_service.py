from dataclasses import dataclass, replace
from functools import lru_cache
from math import exp, isfinite
from time import perf_counter
from typing import Protocol, Sequence

from app.services.rag_config import (
    DEFAULT_RERANKER_BATCH_SIZE,
    DEFAULT_RERANKER_MAX_LENGTH,
    DEFAULT_RERANKER_MODEL,
    DEFAULT_RERANKER_NORMALIZE,
    MAX_RERANKER_BATCH_SIZE,
    MAX_RERANKER_MAX_LENGTH,
    MIN_RERANKER_MAX_LENGTH,
)

from app.services.retrieval_result_processor import (
    RetrievedChunk,
)


class RerankerError(RuntimeError):
    """
    Base exception for cross-encoder reranking failures.
    """

    pass


class RerankerModelLoadError(RerankerError):
    """
    Raised when the cross-encoder tokenizer or model cannot
    be initialized.
    """

    pass


class RerankerInferenceError(RerankerError):
    """
    Raised when cross-encoder scoring fails or produces
    invalid scores.
    """

    pass


class CrossEncoderScorer(Protocol):
    """
    Protocol for interchangeable cross-encoder scoring backends.
    """

    model_name: str

    def score_pairs(
        self,
        pairs: Sequence[tuple[str, str]],
        *,
        batch_size: int,
        max_length: int,
        normalize: bool,
    ) -> list[float]:
        ...


@dataclass(frozen=True)
class RerankedCandidate:
    """
    Reranking trace entry pairing the updated RetrievedChunk
    with its pre-rerank rank and score for observability.
    """

    chunk: RetrievedChunk
    original_rank: int
    original_score: float
    rerank_score: float


@dataclass(frozen=True)
class RerankResult:
    """
    Result returned by the cross-encoder reranking service.
    """

    chunks: list[RetrievedChunk]
    reranked_candidates: list[RerankedCandidate]

    model_name: str
    candidate_count: int
    selected_count: int
    reranking_time: float


def _stable_sigmoid(value: float) -> float:

    if value >= 0.0:
        z = exp(-value)
        return 1.0 / (1.0 + z)

    z = exp(value)
    return z / (1.0 + z)


class TransformersCrossEncoderScorer:
    """
    CPU-compatible HuggingFace Cross-Encoder scorer for
    models such as BAAI/bge-reranker-v2-m3.

    Uses direct AutoTokenizer + AutoModelForSequenceClassification
    inference under torch.inference_mode() with length-sorted
    batching to avoid redundant forward passes on CPU.
    """

    def __init__(
        self,
        model_name: str = DEFAULT_RERANKER_MODEL,
        *,
        device: str = "cpu",
    ) -> None:

        if not isinstance(model_name, str) or not model_name.strip():
            raise ValueError("Reranker model name must not be empty.")

        try:
            import torch
            from transformers import (
                AutoModelForSequenceClassification,
                AutoTokenizer,
            )
        except ImportError as exc:
            raise RerankerModelLoadError(
                "Cross-encoder reranker requires torch and transformers. "
                "Set RAG_RETRIEVAL_STRATEGY=hybrid or dense when running lightweight cloud mode."
            ) from exc

        self._torch = torch
        self.model_name = model_name.strip()
        self.device = torch.device(device)

        try:
            self.tokenizer = AutoTokenizer.from_pretrained(
                self.model_name,
            )
            self.model = AutoModelForSequenceClassification.from_pretrained(
                self.model_name,
            )
            self.model.to(self.device)
            self.model.eval()
        except Exception as exc:
            raise RerankerModelLoadError(
                f"Failed to load reranker model '{self.model_name}': "
                f"{type(exc).__name__}"
            ) from exc

    def score_pairs(
        self,
        pairs: Sequence[tuple[str, str]],
        *,
        batch_size: int = DEFAULT_RERANKER_BATCH_SIZE,
        max_length: int = DEFAULT_RERANKER_MAX_LENGTH,
        normalize: bool = DEFAULT_RERANKER_NORMALIZE,
    ) -> list[float]:

        if not pairs:
            return []

        if (
            type(batch_size) is not int
            or not 1 <= batch_size <= MAX_RERANKER_BATCH_SIZE
        ):
            raise ValueError(
                f"batch_size must be an integer between "
                f"1 and {MAX_RERANKER_BATCH_SIZE}."
            )

        if (
            type(max_length) is not int
            or not MIN_RERANKER_MAX_LENGTH <= max_length <= MAX_RERANKER_MAX_LENGTH
        ):
            raise ValueError(
                f"max_length must be an integer between "
                f"{MIN_RERANKER_MAX_LENGTH} and {MAX_RERANKER_MAX_LENGTH}."
            )

        # Sort pairs by approximate character length descending to
        # minimize padding waste within each CPU mini-batch.
        order = sorted(
            range(len(pairs)),
            key=lambda idx: -(len(pairs[idx][0]) + len(pairs[idx][1])),
        )

        sorted_scores: list[float] = []

        try:
            with self._torch.inference_mode():
                for start in range(0, len(order), batch_size):
                    batch_indices = order[start:start + batch_size]
                    queries = [pairs[idx][0] for idx in batch_indices]
                    passages = [pairs[idx][1] for idx in batch_indices]

                    encoded = self.tokenizer(
                        queries,
                        passages,
                        padding=True,
                        truncation=True,
                        max_length=max_length,
                        return_tensors="pt",
                    )

                    encoded = {
                        key: tensor.to(self.device)
                        for key, tensor in encoded.items()
                    }

                    logits = (
                        self.model(**encoded, return_dict=True)
                        .logits
                        .view(-1)
                        .float()
                        .cpu()
                        .tolist()
                    )

                    if len(logits) != len(batch_indices):
                        raise RerankerInferenceError(
                            "Reranker output count mismatch."
                        )

                    sorted_scores.extend(logits)

        except RerankerError:
            raise
        except Exception as exc:
            raise RerankerInferenceError(
                f"Reranker inference failed: {type(exc).__name__}"
            ) from exc

        # Restore scores to the original input pair order.
        scores = [0.0] * len(pairs)

        for sorted_pos, original_idx in enumerate(order):
            raw_score = float(sorted_scores[sorted_pos])

            if not isfinite(raw_score):
                raise RerankerInferenceError(
                    "Reranker produced a non-finite relevance score."
                )

            scores[original_idx] = (
                _stable_sigmoid(raw_score)
                if normalize
                else raw_score
            )

        return scores


@lru_cache(maxsize=2)
def get_reranker_scorer(
    model_name: str = DEFAULT_RERANKER_MODEL,
) -> TransformersCrossEncoderScorer:
    """
    Lazily load and cache a CPU Cross-Encoder scorer instance
    per model name to prevent redundant model initializations.
    """

    return TransformersCrossEncoderScorer(
        model_name=model_name,
        device="cpu",
    )


def rerank_chunks(
    query: str,
    candidates: Sequence[RetrievedChunk],
    *,
    top_k: int,
    model_name: str = DEFAULT_RERANKER_MODEL,
    batch_size: int = DEFAULT_RERANKER_BATCH_SIZE,
    max_length: int = DEFAULT_RERANKER_MAX_LENGTH,
    normalize: bool = DEFAULT_RERANKER_NORMALIZE,
    scorer: CrossEncoderScorer | None = None,
) -> RerankResult:
    """
    Rerank validated RetrievedChunk candidates against the
    original user query using a Cross-Encoder model and select
    the top_k most relevant chunks while preserving all source
    and citation metadata.

    If candidates is empty, returns immediately without loading
    or initializing the reranker model.
    """

    if not isinstance(query, str) or not query.strip():
        raise ValueError("Query must not be empty.")

    normalized_query = query.strip()

    if type(top_k) is not int or top_k < 1:
        raise ValueError("top_k must be a positive integer.")

    if (
        type(batch_size) is not int
        or not 1 <= batch_size <= MAX_RERANKER_BATCH_SIZE
    ):
        raise ValueError(
            f"batch_size must be an integer between "
            f"1 and {MAX_RERANKER_BATCH_SIZE}."
        )

    if (
        type(max_length) is not int
        or not MIN_RERANKER_MAX_LENGTH <= max_length <= MAX_RERANKER_MAX_LENGTH
    ):
        raise ValueError(
            f"max_length must be an integer between "
            f"{MIN_RERANKER_MAX_LENGTH} and {MAX_RERANKER_MAX_LENGTH}."
        )

    if type(normalize) is not bool:
        raise ValueError("normalize must be a boolean.")

    candidate_list = list(candidates)

    for candidate in candidate_list:
        if not isinstance(candidate, RetrievedChunk):
            raise ValueError(
                "All reranking candidates must be RetrievedChunk instances."
            )

    effective_model_name = (
        scorer.model_name
        if scorer is not None
        else model_name.strip()
    )

    if not effective_model_name:
        raise ValueError("Reranker model name must not be empty.")

    # Avoid unnecessary model loading when there are no candidates.
    if not candidate_list:
        return RerankResult(
            chunks=[],
            reranked_candidates=[],
            model_name=effective_model_name,
            candidate_count=0,
            selected_count=0,
            reranking_time=0.0,
        )

    start = perf_counter()

    active_scorer = (
        scorer
        if scorer is not None
        else get_reranker_scorer(effective_model_name)
    )

    pairs = [
        (normalized_query, candidate.chunk.text)
        for candidate in candidate_list
    ]

    try:
        scores = active_scorer.score_pairs(
            pairs,
            batch_size=batch_size,
            max_length=max_length,
            normalize=normalize,
        )
    except RerankerError:
        raise
    except Exception as exc:
        raise RerankerInferenceError(
            f"Cross-encoder scoring failed: {type(exc).__name__}"
        ) from exc

    if len(scores) != len(candidate_list):
        raise RerankerInferenceError(
            "Reranker returned an unexpected number of scores."
        )

    scored_items: list[tuple[RetrievedChunk, int, float]] = []

    for fallback_rank, (candidate, raw_score) in enumerate(
        zip(candidate_list, scores),
        start=1,
    ):
        if (
            not isinstance(raw_score, (int, float))
            or isinstance(raw_score, bool)
            or not isfinite(raw_score)
        ):
            raise RerankerInferenceError(
                "Reranker returned a non-finite score."
            )

        original_rank = (
            candidate.rank
            if type(candidate.rank) is int and candidate.rank >= 1
            else fallback_rank
        )

        scored_items.append(
            (candidate, original_rank, float(raw_score))
        )

    # Deterministic sort: highest cross-encoder score first,
    # breaking exact ties by pre-rerank rank then stable point_id.
    scored_items.sort(
        key=lambda item: (
            -item[2],
            item[1],
            item[0].point_id,
        )
    )

    selected_items = scored_items[:top_k]

    reranked_chunks: list[RetrievedChunk] = []
    reranked_candidates: list[RerankedCandidate] = []

    for new_rank, (candidate, original_rank, rerank_score) in enumerate(
        selected_items,
        start=1,
    ):
        # Preserve all source, version, and citation metadata exactly.
        updated_chunk = replace(
            candidate,
            rank=new_rank,
            score=rerank_score,
        )

        reranked_chunks.append(updated_chunk)
        reranked_candidates.append(
            RerankedCandidate(
                chunk=updated_chunk,
                original_rank=original_rank,
                original_score=candidate.score,
                rerank_score=rerank_score,
            )
        )

    elapsed = perf_counter() - start

    return RerankResult(
        chunks=reranked_chunks,
        reranked_candidates=reranked_candidates,
        model_name=effective_model_name,
        candidate_count=len(candidate_list),
        selected_count=len(reranked_chunks),
        reranking_time=elapsed,
    )
