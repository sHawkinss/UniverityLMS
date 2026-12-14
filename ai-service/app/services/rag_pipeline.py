from dataclasses import dataclass
from time import perf_counter

from app.services.active_version_service import (
    ActiveMaterialVersion,
    make_active_versions_filter,
)

from app.services.retrieval_service import (
    DEFAULT_TOP_K,
    MAX_TOP_K,
    retrieve_dense,
)

from app.services.retrieval_result_processor import (
    process_retrieval_results,
)

from app.services.context_builder import (
    BuiltContext,
    build_context,
)

from app.services.structured_answer_service import (
    StructuredGroundedAnswerResult,
    generate_structured_grounded_answer,
)


DEFAULT_CONTEXT_BUDGET = 2048


@dataclass(frozen=True)
class RAGPipelineMetrics:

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


@dataclass(frozen=True)
class RAGPipelineResult:

    answer_result: StructuredGroundedAnswerResult

    context: BuiltContext

    metrics: RAGPipelineMetrics

    retrieval_strategy: str = "dense"


def run_basic_rag(
    question: str,
    course_id: str,
    active_versions: list[ActiveMaterialVersion],
    *,
    top_k: int = DEFAULT_TOP_K,
    max_context_tokens: int = DEFAULT_CONTEXT_BUDGET,
) -> RAGPipelineResult:
    """
    Execute the complete Basic RAG pipeline.

    All retrieval operations must be scoped to
    authorized material versions within a course.
    """

    total_start = perf_counter()

    # ========================================
    # Stage 0: Input validation
    # ========================================

    if not isinstance(question, str):
        raise ValueError("Question must be a string")

    question = question.strip()

    if not question:
        raise ValueError("Question must not be empty")

    if (
        type(top_k) is not int
        or not 1 <= top_k <= MAX_TOP_K
    ):
        raise ValueError("Invalid top_k")

    if (
        type(max_context_tokens) is not int
        or max_context_tokens <= 0
    ):
        raise ValueError("Invalid context token budget")

    # Create a local snapshot of authorized versions.
    active_versions = list(active_versions)

    # Validate scope before performing query embedding.
    # Reject empty scope, cross-course materials,
    # and multiple active versions of one material.
    make_active_versions_filter(
        course_id=course_id,
        active_versions=active_versions,
    )

    # ========================================
    # Stage 1: Query Embedding + Dense Retrieval
    # ========================================

    retrieval_start = perf_counter()

    points = retrieve_dense(
        query=question,
        course_id=course_id,
        active_versions=active_versions,
        top_k=top_k,
    )

    retrieval_time = (
        perf_counter() - retrieval_start
    )

    # ========================================
    # Stage 2: Retrieval Result Processing
    # ========================================

    processing_start = perf_counter()

    processed_results = process_retrieval_results(
        points=points,
        course_id=course_id,
        active_versions=active_versions,
    )

    processing_time = (
        perf_counter() - processing_start
    )

    # ========================================
    # Stage 3: Context Building
    # ========================================

    context_start = perf_counter()

    context = build_context(
        processed_results,
        max_tokens=max_context_tokens,
    )

    context_building_time = (
        perf_counter() - context_start
    )

    # ========================================
    # Stage 4: Structured Generation
    #          + Citation Validation
    # ========================================

    generation_start = perf_counter()

    answer_result = (
        generate_structured_grounded_answer(
            question=question,
            context=context,
        )
    )

    generation_time = (
        perf_counter() - generation_start
    )

    # ========================================
    # Stage 5: Pipeline Metrics
    # ========================================

    metrics = RAGPipelineMetrics(
        retrieval_time=retrieval_time,
        processing_time=processing_time,
        context_building_time=context_building_time,
        generation_time=generation_time,
        total_time=perf_counter() - total_start,

        retrieved_count=len(points),
        processed_count=len(processed_results),
        selected_count=len(context.sources),

        context_tokens=context.token_count,
        context_budget=context.token_budget,

        citation_count=len(answer_result.citations),
    )

    return RAGPipelineResult(
        answer_result=answer_result,
        context=context,
        metrics=metrics,
    )