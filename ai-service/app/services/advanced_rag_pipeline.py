from dataclasses import dataclass
from time import perf_counter
from typing import Literal

from app.services.active_version_service import (
    ActiveMaterialVersion,
    make_active_versions_filter,
)

from app.services.context_builder import (
    BuiltContext,
    build_context,
)

from app.services.hybrid_retrieval_service import (
    HybridRetrievalResult,
    retrieve_hybrid,
)

from app.services.rag_config import (
    DEFAULT_DENSE_CANDIDATES,
    DEFAULT_RERANKER_BATCH_SIZE,
    DEFAULT_RERANKER_MAX_LENGTH,
    DEFAULT_RERANKER_MODEL,
    DEFAULT_RERANKER_NORMALIZE,
    DEFAULT_RERANK_CANDIDATES,
    DEFAULT_RRF_K,
    DEFAULT_SPARSE_CANDIDATES,
    MAX_CANDIDATE_LIMIT,
    RAGRetrievalConfig,
    get_rag_retrieval_config,
)

from app.services.rag_pipeline import (
    DEFAULT_CONTEXT_BUDGET,
    RAGPipelineResult,
    run_basic_rag,
)

from app.services.reranker_service import (
    CrossEncoderScorer,
    RerankResult,
    rerank_chunks,
)

from app.services.retrieval_result_processor import (
    RetrievedChunk,
    RetrievalResultError,
    process_retrieval_results,
)

from app.services.retrieval_service import (
    DEFAULT_TOP_K,
    MAX_TOP_K,
)

from app.services.structured_answer_service import (
    StructuredGroundedAnswerResult,
    generate_structured_grounded_answer,
)


@dataclass(frozen=True)
class AdvancedRAGPipelineMetrics:
    """
    Backward-compatible superset of RAGPipelineMetrics with
    fine-grained timing and candidate counts for Hybrid Search
    (Dense + Sparse + RRF) and Cross-Encoder Reranking.
    """

    retrieval_time: float
    processing_time: float
    context_building_time: float
    generation_time: float
    total_time: float

    retrieved_count: int
    processed_count: int
    selected_count: int

    context_tokens: int
    context_budget: int

    citation_count: int

    query_embedding_time: float
    dense_retrieval_time: float
    sparse_retrieval_time: float
    fusion_time: float
    reranking_time: float

    dense_candidate_count: int
    sparse_candidate_count: int
    fused_candidate_count: int
    reranked_candidate_count: int
    rerank_selected_count: int


@dataclass(frozen=True)
class AdvancedRAGPipelineResult:
    """
    Complete output of the Hybrid or Advanced RAG pipeline.
    Maintains structural compatibility with RAGPipelineResult.
    """

    answer_result: StructuredGroundedAnswerResult
    context: BuiltContext
    metrics: AdvancedRAGPipelineMetrics
    retrieval_strategy: Literal["hybrid", "advanced"]

    hybrid_retrieval: HybridRetrievalResult
    rerank_result: RerankResult | None = None


def _validate_common_inputs(
    question: str,
    course_id: str,
    active_versions: list[ActiveMaterialVersion],
    *,
    top_k: int,
    max_context_tokens: int,
    dense_candidates: int,
    sparse_candidates: int,
    rrf_k: int,
) -> tuple[str, list[ActiveMaterialVersion]]:

    if not isinstance(question, str):
        raise ValueError("Question must be a string")

    normalized_question = question.strip()

    if not normalized_question:
        raise ValueError("Question must not be empty")

    if type(top_k) is not int or not 1 <= top_k <= MAX_TOP_K:
        raise ValueError("Invalid top_k")

    if (
        type(max_context_tokens) is not int
        or max_context_tokens <= 0
    ):
        raise ValueError("Invalid context token budget")

    if (
        type(dense_candidates) is not int
        or not 1 <= dense_candidates <= MAX_CANDIDATE_LIMIT
    ):
        raise ValueError("Invalid dense_candidates")

    if (
        type(sparse_candidates) is not int
        or not 1 <= sparse_candidates <= MAX_CANDIDATE_LIMIT
    ):
        raise ValueError("Invalid sparse_candidates")

    if type(rrf_k) is not int or rrf_k < 1:
        raise ValueError("Invalid rrf_k")

    scoped_versions = list(active_versions)

    # Validate authorization scope before embedding or retrieval.
    make_active_versions_filter(
        course_id=course_id,
        active_versions=scoped_versions,
    )

    return normalized_question, scoped_versions


def _verify_chunks_within_scope(
    chunks: list[RetrievedChunk],
    course_id: str,
    active_versions: list[ActiveMaterialVersion],
) -> None:
    """
    Defense-in-depth scope check ensuring every chunk entering
    the context builder belongs strictly to the authorized
    course and active material versions.
    """

    allowed_versions = {
        (version.material_id, version.index_version)
        for version in active_versions
    }

    for item in chunks:
        if (
            item.course_id != course_id
            or (item.material_id, item.index_version)
            not in allowed_versions
        ):
            raise RetrievalResultError(
                "Candidate chunk is outside authorized scope"
            )


def run_hybrid_rag(
    question: str,
    course_id: str,
    active_versions: list[ActiveMaterialVersion],
    *,
    top_k: int = DEFAULT_TOP_K,
    max_context_tokens: int = DEFAULT_CONTEXT_BUDGET,
    dense_candidates: int = DEFAULT_DENSE_CANDIDATES,
    sparse_candidates: int = DEFAULT_SPARSE_CANDIDATES,
    rrf_k: int = DEFAULT_RRF_K,
) -> AdvancedRAGPipelineResult:
    """
    Execute the Hybrid RAG pipeline (Dense + Sparse + RRF)
    without Cross-Encoder Reranking, reusing existing result
    processing, context building, structured generation, and
    citation validation.
    """

    total_start = perf_counter()

    # Stage 0: Input and scope validation.
    normalized_question, scoped_versions = _validate_common_inputs(
        question=question,
        course_id=course_id,
        active_versions=active_versions,
        top_k=top_k,
        max_context_tokens=max_context_tokens,
        dense_candidates=dense_candidates,
        sparse_candidates=sparse_candidates,
        rrf_k=rrf_k,
    )

    # Stage 1: Hybrid Retrieval (Dense + Sparse + RRF).
    retrieval_start = perf_counter()

    hybrid_result = retrieve_hybrid(
        query=normalized_question,
        course_id=course_id,
        active_versions=scoped_versions,
        dense_limit=dense_candidates,
        sparse_limit=sparse_candidates,
        rrf_k=rrf_k,
        fused_limit=top_k,
    )

    retrieval_time = perf_counter() - retrieval_start

    # Stage 2: Retrieval Result Processing + scope verification.
    processing_start = perf_counter()

    processed_results = process_retrieval_results(
        points=hybrid_result.points,
        course_id=course_id,
        active_versions=scoped_versions,
    )

    _verify_chunks_within_scope(
        processed_results,
        course_id=course_id,
        active_versions=scoped_versions,
    )

    processing_time = perf_counter() - processing_start

    # Stage 3: Existing Context Builder.
    context_start = perf_counter()

    context = build_context(
        processed_results,
        max_tokens=max_context_tokens,
    )

    context_building_time = perf_counter() - context_start

    # Stage 4: Existing Structured Generation + Citation Validation.
    generation_start = perf_counter()

    answer_result = generate_structured_grounded_answer(
        question=normalized_question,
        context=context,
    )

    generation_time = perf_counter() - generation_start

    # Stage 5: Extended Metrics.
    metrics = AdvancedRAGPipelineMetrics(
        retrieval_time=retrieval_time,
        processing_time=processing_time,
        context_building_time=context_building_time,
        generation_time=generation_time,
        total_time=perf_counter() - total_start,

        retrieved_count=len(hybrid_result.points),
        processed_count=len(processed_results),
        selected_count=len(context.sources),

        context_tokens=context.token_count,
        context_budget=context.token_budget,

        citation_count=len(answer_result.citations),

        query_embedding_time=hybrid_result.query_embedding_time,
        dense_retrieval_time=hybrid_result.dense_retrieval_time,
        sparse_retrieval_time=hybrid_result.sparse_retrieval_time,
        fusion_time=hybrid_result.fusion_time,
        reranking_time=0.0,

        dense_candidate_count=hybrid_result.dense_count,
        sparse_candidate_count=hybrid_result.sparse_count,
        fused_candidate_count=hybrid_result.fused_count,
        reranked_candidate_count=0,
        rerank_selected_count=len(processed_results),
    )

    return AdvancedRAGPipelineResult(
        answer_result=answer_result,
        context=context,
        metrics=metrics,
        retrieval_strategy="hybrid",
        hybrid_retrieval=hybrid_result,
        rerank_result=None,
    )


def run_advanced_rag(
    question: str,
    course_id: str,
    active_versions: list[ActiveMaterialVersion],
    *,
    top_k: int = DEFAULT_TOP_K,
    max_context_tokens: int = DEFAULT_CONTEXT_BUDGET,
    dense_candidates: int = DEFAULT_DENSE_CANDIDATES,
    sparse_candidates: int = DEFAULT_SPARSE_CANDIDATES,
    rrf_k: int = DEFAULT_RRF_K,
    rerank_candidates: int = DEFAULT_RERANK_CANDIDATES,
    reranker_model: str = DEFAULT_RERANKER_MODEL,
    reranker_batch_size: int = DEFAULT_RERANKER_BATCH_SIZE,
    reranker_max_length: int = DEFAULT_RERANKER_MAX_LENGTH,
    reranker_normalize: bool = DEFAULT_RERANKER_NORMALIZE,
    reranker_scorer: CrossEncoderScorer | None = None,
) -> AdvancedRAGPipelineResult:
    """
    Execute the complete Advanced RAG pipeline:
    Query Processing -> Dense+Sparse Query Embedding ->
    Dense + Sparse Scoped Retrieval -> RRF + Deduplication ->
    Retrieval Result Processing -> Cross-Encoder Reranking ->
    Top-K Selection -> Existing Context Builder ->
    Existing Gemini Structured Generation & Citation Validation.
    """

    total_start = perf_counter()

    # Stage 0: Input and scope validation.
    normalized_question, scoped_versions = _validate_common_inputs(
        question=question,
        course_id=course_id,
        active_versions=active_versions,
        top_k=top_k,
        max_context_tokens=max_context_tokens,
        dense_candidates=dense_candidates,
        sparse_candidates=sparse_candidates,
        rrf_k=rrf_k,
    )

    if (
        type(rerank_candidates) is not int
        or not 1 <= rerank_candidates <= MAX_CANDIDATE_LIMIT
    ):
        raise ValueError("Invalid rerank_candidates")

    if rerank_candidates < top_k:
        raise ValueError(
            "rerank_candidates must be >= top_k"
        )

    # Stage 1: Hybrid Retrieval (Dense + Sparse + RRF).
    retrieval_start = perf_counter()

    hybrid_result = retrieve_hybrid(
        query=normalized_question,
        course_id=course_id,
        active_versions=scoped_versions,
        dense_limit=dense_candidates,
        sparse_limit=sparse_candidates,
        rrf_k=rrf_k,
        fused_limit=rerank_candidates,
    )

    retrieval_time = perf_counter() - retrieval_start

    # Stage 2: Retrieval Result Processing + scope verification.
    processing_start = perf_counter()

    processed_results = process_retrieval_results(
        points=hybrid_result.points,
        course_id=course_id,
        active_versions=scoped_versions,
    )

    processing_time = perf_counter() - processing_start

    # Stage 3: Cross-Encoder Reranking + Top-K Selection.
    # Failures raise RerankerError and are NEVER silently ignored.
    rerank_result = rerank_chunks(
        query=normalized_question,
        candidates=processed_results,
        top_k=top_k,
        model_name=reranker_model,
        batch_size=reranker_batch_size,
        max_length=reranker_max_length,
        normalize=reranker_normalize,
        scorer=reranker_scorer,
    )

    # Re-verify authorized scope after reranking (defense in depth).
    _verify_chunks_within_scope(
        rerank_result.chunks,
        course_id=course_id,
        active_versions=scoped_versions,
    )

    # Stage 4: Existing Context Builder.
    context_start = perf_counter()

    context = build_context(
        rerank_result.chunks,
        max_tokens=max_context_tokens,
    )

    context_building_time = perf_counter() - context_start

    # Stage 5: Existing Structured Generation + Citation Validation.
    generation_start = perf_counter()

    answer_result = generate_structured_grounded_answer(
        question=normalized_question,
        context=context,
    )

    generation_time = perf_counter() - generation_start

    # Stage 6: Extended Metrics.
    metrics = AdvancedRAGPipelineMetrics(
        retrieval_time=retrieval_time,
        processing_time=processing_time,
        context_building_time=context_building_time,
        generation_time=generation_time,
        total_time=perf_counter() - total_start,

        retrieved_count=len(hybrid_result.points),
        processed_count=len(processed_results),
        selected_count=len(context.sources),

        context_tokens=context.token_count,
        context_budget=context.token_budget,

        citation_count=len(answer_result.citations),

        query_embedding_time=hybrid_result.query_embedding_time,
        dense_retrieval_time=hybrid_result.dense_retrieval_time,
        sparse_retrieval_time=hybrid_result.sparse_retrieval_time,
        fusion_time=hybrid_result.fusion_time,
        reranking_time=rerank_result.reranking_time,

        dense_candidate_count=hybrid_result.dense_count,
        sparse_candidate_count=hybrid_result.sparse_count,
        fused_candidate_count=hybrid_result.fused_count,
        reranked_candidate_count=rerank_result.candidate_count,
        rerank_selected_count=rerank_result.selected_count,
    )

    return AdvancedRAGPipelineResult(
        answer_result=answer_result,
        context=context,
        metrics=metrics,
        retrieval_strategy="advanced",
        hybrid_retrieval=hybrid_result,
        rerank_result=rerank_result,
    )


def run_configured_rag(
    question: str,
    course_id: str,
    active_versions: list[ActiveMaterialVersion],
    *,
    top_k: int = DEFAULT_TOP_K,
    max_context_tokens: int = DEFAULT_CONTEXT_BUDGET,
    config: RAGRetrievalConfig | None = None,
) -> RAGPipelineResult | AdvancedRAGPipelineResult:
    """
    Dispatch a RAG request according to the active server-side
    retrieval strategy configuration (dense, hybrid, or advanced).
    """

    active_config = (
        config
        if config is not None
        else get_rag_retrieval_config()
    )

    if active_config.strategy == "dense":
        return run_basic_rag(
            question=question,
            course_id=course_id,
            active_versions=active_versions,
            top_k=top_k,
            max_context_tokens=max_context_tokens,
        )

    effective_dense = max(
        active_config.dense_candidates,
        top_k,
    )
    effective_sparse = max(
        active_config.sparse_candidates,
        top_k,
    )

    if active_config.strategy == "hybrid":
        return run_hybrid_rag(
            question=question,
            course_id=course_id,
            active_versions=active_versions,
            top_k=top_k,
            max_context_tokens=max_context_tokens,
            dense_candidates=effective_dense,
            sparse_candidates=effective_sparse,
            rrf_k=active_config.rrf_k,
        )

    effective_rerank = max(
        active_config.rerank_candidates,
        top_k,
    )

    return run_advanced_rag(
        question=question,
        course_id=course_id,
        active_versions=active_versions,
        top_k=top_k,
        max_context_tokens=max_context_tokens,
        dense_candidates=effective_dense,
        sparse_candidates=effective_sparse,
        rrf_k=active_config.rrf_k,
        rerank_candidates=effective_rerank,
        reranker_model=active_config.reranker_model,
        reranker_batch_size=active_config.reranker_batch_size,
        reranker_max_length=active_config.reranker_max_length,
        reranker_normalize=active_config.reranker_normalize,
    )
