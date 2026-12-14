from dataclasses import dataclass, replace
from time import perf_counter

from app.schemas.quiz import (
    MAX_QUIZ_QUESTIONS,
    MIN_QUIZ_QUESTIONS,
    QuizDifficultyRequest,
    QuizGenerationStatus,
    QuizLanguage,
    QuizRetrievalMode,
)

from app.services.active_version_service import ActiveMaterialVersion
from app.services.citation_service import ResolvedCitation
from app.services.context_builder import build_context
from app.services.gemini_service import GeminiGenerationResult
from app.services.quiz_config import (
    QuizGenerationConfig,
    get_quiz_generation_config,
)
from app.services.quiz_generation_service import (
    QuizGenerationError,
    generate_quiz_batch,
)
from app.services.quiz_retrieval_service import (
    partition_chunks_for_batches,
    retrieve_quiz_context_chunks,
)
from app.services.quiz_validation_service import (
    ValidatedQuizQuestion,
    validate_quiz_batch,
)
from app.services.rag_config import (
    RAGRetrievalConfig,
    get_rag_retrieval_config,
)
from app.services.reranker_service import CrossEncoderScorer


@dataclass(frozen=True)
class QuizPipelineMetrics:
    """
    Execution timings and quality/validation counts for one quiz
    generation pipeline invocation.
    """

    retrieval_time: float
    processing_time: float
    context_building_time: float
    generation_time: float
    validation_time: float
    total_time: float

    retrieved_count: int
    processed_count: int
    selected_context_count: int

    context_tokens: int
    context_budget: int

    requested_question_count: int
    generated_question_count: int
    valid_question_count: int
    rejected_question_count: int
    duplicate_question_count: int

    batch_count: int
    retry_count: int
    citation_count: int


@dataclass(frozen=True)
class QuizPipelineResult:
    """
    Complete output of the AI Quiz Generation Pipeline.
    """

    status: QuizGenerationStatus
    requested_count: int
    generated_count: int

    questions: list[ValidatedQuizQuestion]
    citations: list[ResolvedCitation]

    reason: str | None
    explanation: str | None

    context_source_count: int
    retrieval_mode: QuizRetrievalMode
    retrieval_strategy: str

    metrics: QuizPipelineMetrics
    generation: GeminiGenerationResult | None


def _plan_batch_sizes(
    num_questions: int,
    batch_size: int,
) -> list[int]:
    sizes: list[int] = []
    remaining = num_questions

    while remaining > 0:
        current = min(batch_size, remaining)
        sizes.append(current)
        remaining -= current

    return sizes


def _build_mixed_difficulty_distribution(count: int) -> dict[str, int]:
    """
    Produce a balanced (easy, medium, hard) target distribution for a batch
    when the instructor selects Mixed difficulty.
    """

    if count <= 0:
        return {}
    if count == 1:
        return {"medium": 1}
    if count == 2:
        return {"easy": 1, "medium": 1}

    base = count // 3
    remainder = count % 3
    dist = {
        "easy": base + (1 if remainder >= 1 else 0),
        "medium": base + (1 if remainder >= 2 else 0),
        "hard": base,
    }
    return {k: v for k, v in dist.items() if v > 0}


def _aggregate_generation_metadata(
    generations: list[GeminiGenerationResult],
) -> GeminiGenerationResult | None:
    if not generations:
        return None

    def _sum_optional(attr: str) -> int | None:
        values = [
            getattr(item, attr)
            for item in generations
            if getattr(item, attr) is not None
        ]
        return sum(values) if values else None

    first = generations[0]
    return GeminiGenerationResult(
        text="",
        model=first.model,
        model_version=first.model_version,
        finish_reason=generations[-1].finish_reason,
        prompt_token_count=_sum_optional("prompt_token_count"),
        output_token_count=_sum_optional("output_token_count"),
        thinking_token_count=_sum_optional("thinking_token_count"),
        total_token_count=_sum_optional("total_token_count"),
        execution_time=sum(item.execution_time for item in generations),
    )


def _canonicalize_questions_and_citations(
    questions: list[ValidatedQuizQuestion],
) -> tuple[list[ValidatedQuizQuestion], list[ResolvedCitation]]:
    """
    Assign unified request-level source IDs (S1, S2, ...) keyed by Qdrant
    point_id across multi-batch generation so question citations and top-level
    citations never collide across batches.
    """

    canonical_id_by_point: dict[str, str] = {}
    canonical_citations: dict[str, ResolvedCitation] = {}
    remapped_questions: list[ValidatedQuizQuestion] = []

    for item in questions:
        remapped_item_citations: list[ResolvedCitation] = []
        seen_for_question: set[str] = set()

        for citation in item.citations:
            point_id = citation.point_id
            if point_id not in canonical_id_by_point:
                next_id = f"S{len(canonical_id_by_point) + 1}"
                canonical_id_by_point[point_id] = next_id
                canonical_citations[next_id] = replace(
                    citation,
                    source_id=next_id,
                )

            canonical_id = canonical_id_by_point[point_id]
            if canonical_id not in seen_for_question:
                seen_for_question.add(canonical_id)
                remapped_item_citations.append(
                    canonical_citations[canonical_id]
                )

        remapped_questions.append(
            replace(
                item,
                source_ids=[c.source_id for c in remapped_item_citations],
                citations=remapped_item_citations,
            )
        )

    return remapped_questions, list(canonical_citations.values())


def _build_limitation_explanation(
    *,
    status: QuizGenerationStatus,
    requested_count: int,
    generated_count: int,
    reason: str | None,
    topic: str | None,
) -> str | None:
    if status == "generated":
        return None

    if status == "partial":
        topic_note = f' on "{topic}"' if topic else ""
        return (
            f"Generated {generated_count} of {requested_count} requested grounded "
            f"questions{topic_note}. The selected course materials did not contain "
            f"enough additional distinct evidence to create more verified questions."
        )

    if reason == "empty_context":
        return (
            "No indexed content was found for the selected course materials. "
            "Verify that the materials finished indexing and try again."
        )

    if topic:
        return (
            f'The selected course materials do not contain enough grounded '
            f'information on "{topic}" to generate verified quiz questions. '
            f"Try broadening the topic or selecting additional materials."
        )

    return (
        "The selected course materials did not contain enough verifiable content "
        "to generate grounded multiple-choice questions."
    )


def run_quiz_generation_pipeline(
    *,
    course_id: str,
    active_versions: list[ActiveMaterialVersion],
    selected_material_ids: list[str],
    num_questions: int,
    difficulty: QuizDifficultyRequest = "medium",
    topic: str | None = None,
    language: QuizLanguage = "en",
    max_context_tokens: int | None = None,
    quiz_config: QuizGenerationConfig | None = None,
    rag_config: RAGRetrievalConfig | None = None,
    reranker_scorer: CrossEncoderScorer | None = None,
) -> QuizPipelineResult:
    """
    Execute the complete AI Quiz Generation Pipeline independently of
    the Student RAG pipeline while reusing authorized retrieval, context
    building, Gemini structured output, and citation resolution services.
    """

    total_start = perf_counter()

    if (
        type(num_questions) is not int
        or not MIN_QUIZ_QUESTIONS <= num_questions <= MAX_QUIZ_QUESTIONS
    ):
        raise ValueError(
            f"num_questions must be an integer between "
            f"{MIN_QUIZ_QUESTIONS} and {MAX_QUIZ_QUESTIONS}"
        )

    if difficulty not in {"easy", "medium", "hard", "mixed"}:
        raise ValueError("Invalid difficulty level")

    if language not in {"en", "vi"}:
        raise ValueError("Invalid language")

    effective_quiz_config = (
        quiz_config
        if quiz_config is not None
        else get_quiz_generation_config()
    )

    context_budget = (
        max_context_tokens
        if max_context_tokens is not None
        else effective_quiz_config.max_context_tokens
    )

    if type(context_budget) is not int or context_budget <= 0:
        raise ValueError("Invalid max_context_tokens")

    normalized_topic = (
        topic.strip()
        if isinstance(topic, str) and topic.strip()
        else None
    )

    effective_rag_config = (
        rag_config
        if rag_config is not None
        else (
            get_rag_retrieval_config()
            if normalized_topic is not None
            else None
        )
    )

    # Stage 1: Authorized Context Retrieval & Selection
    retrieval_result = retrieve_quiz_context_chunks(
        course_id=course_id,
        active_versions=active_versions,
        selected_material_ids=selected_material_ids,
        num_questions=num_questions,
        topic=normalized_topic,
        quiz_config=effective_quiz_config,
        rag_config=effective_rag_config,
        reranker_scorer=reranker_scorer,
    )

    # Filter scoped versions matching selected_material_ids for validation checks.
    selected_set = set(selected_material_ids)
    scoped_versions = [
        version
        for version in active_versions
        if version.material_id in selected_set
    ]

    if not retrieval_result.chunks:
        metrics = QuizPipelineMetrics(
            retrieval_time=retrieval_result.retrieval_time,
            processing_time=retrieval_result.processing_time,
            context_building_time=0.0,
            generation_time=0.0,
            validation_time=0.0,
            total_time=perf_counter() - total_start,
            retrieved_count=retrieval_result.retrieved_count,
            processed_count=0,
            selected_context_count=0,
            context_tokens=0,
            context_budget=context_budget,
            requested_question_count=num_questions,
            generated_question_count=0,
            valid_question_count=0,
            rejected_question_count=0,
            duplicate_question_count=0,
            batch_count=0,
            retry_count=0,
            citation_count=0,
        )
        return QuizPipelineResult(
            status="insufficient_context",
            requested_count=num_questions,
            generated_count=0,
            questions=[],
            citations=[],
            reason="empty_context",
            explanation=_build_limitation_explanation(
                status="insufficient_context",
                requested_count=num_questions,
                generated_count=0,
                reason="empty_context",
                topic=normalized_topic,
            ),
            context_source_count=0,
            retrieval_mode=retrieval_result.retrieval_mode,
            retrieval_strategy=retrieval_result.retrieval_strategy,
            metrics=metrics,
            generation=None,
        )

    # Stage 2: Bounded Batch Planning & Section-Diverse Context Partitioning
    batch_targets = _plan_batch_sizes(
        num_questions=num_questions,
        batch_size=effective_quiz_config.batch_size,
    )
    chunk_slices = partition_chunks_for_batches(
        retrieval_result.chunks,
        len(batch_targets),
    )

    accepted_questions: list[ValidatedQuizQuestion] = []
    generations: list[GeminiGenerationResult] = []
    used_context_point_ids: set[str] = set()

    context_building_time = 0.0
    generation_time = 0.0
    validation_time = 0.0
    total_context_tokens = 0
    total_generated_candidates = 0
    total_rejected = 0
    total_duplicates = 0
    executed_batches = 0
    retry_count = 0
    model_insufficient_reason: str | None = None

    # Stage 3: Execute Bounded Batches with Quality + Citation Validation & Retries
    for batch_idx, planned_count in enumerate(batch_targets):
        remaining_overall = num_questions - len(accepted_questions)
        if remaining_overall <= 0:
            break

        batch_chunks = chunk_slices[batch_idx]
        if not batch_chunks:
            continue

        ctx_start = perf_counter()
        context = build_context(
            batch_chunks,
            max_tokens=context_budget,
        )
        context_building_time += perf_counter() - ctx_start

        if not context.sources:
            continue

        executed_batches += 1
        total_context_tokens += context.token_count
        for src in context.sources:
            used_context_point_ids.add(src.retrieved_chunk.point_id)

        batch_goal = min(planned_count, remaining_overall)
        batch_accepted_count = 0
        max_attempts = 1 + effective_quiz_config.max_retries_per_batch

        for attempt in range(max_attempts):
            needed_now = min(
                batch_goal - batch_accepted_count,
                num_questions - len(accepted_questions),
            )
            if needed_now <= 0:
                break

            if attempt > 0:
                retry_count += 1

            diff_dist = (
                _build_mixed_difficulty_distribution(needed_now)
                if difficulty == "mixed"
                else None
            )

            gen_start = perf_counter()
            try:
                batch_gen = generate_quiz_batch(
                    context=context,
                    question_count=needed_now,
                    difficulty=difficulty,
                    language=language,
                    topic=normalized_topic,
                    difficulty_distribution=diff_dist,
                    avoid_duplicate_questions=[
                        q.question for q in accepted_questions
                    ],
                    max_output_tokens=effective_quiz_config.max_output_tokens,
                )
            except QuizGenerationError:
                generation_time += perf_counter() - gen_start
                if attempt + 1 < max_attempts:
                    continue
                raise

            generation_time += perf_counter() - gen_start

            if batch_gen.generation is not None:
                generations.append(batch_gen.generation)

            if batch_gen.status == "insufficient_context":
                model_insufficient_reason = (
                    batch_gen.reason or "model_reported_insufficient"
                )
                break

            total_generated_candidates += len(batch_gen.questions)

            val_start = perf_counter()
            validation = validate_quiz_batch(
                batch_gen.questions,
                requested_difficulty=difficulty,
                context=context,
                course_id=course_id,
                scoped_versions=scoped_versions,
                existing_questions=accepted_questions,
                max_accept=needed_now,
            )
            validation_time += perf_counter() - val_start

            accepted_questions.extend(validation.accepted)
            batch_accepted_count += len(validation.accepted)
            total_rejected += validation.rejected_count
            total_duplicates += validation.duplicate_count

            if batch_accepted_count >= batch_goal:
                break

    # Stage 4: Canonicalize Source IDs and Build Final Result
    canonical_questions, canonical_citations = (
        _canonicalize_questions_and_citations(accepted_questions)
    )

    generated_count = len(canonical_questions)

    if generated_count == num_questions:
        final_status: QuizGenerationStatus = "generated"
        final_reason = None
    elif generated_count > 0:
        final_status = "partial"
        final_reason = (
            "model_reported_insufficient"
            if model_insufficient_reason
            else "insufficient_distinct_context"
        )
    else:
        final_status = "insufficient_context"
        if not used_context_point_ids:
            final_reason = "empty_context"
        elif model_insufficient_reason:
            final_reason = "model_reported_insufficient"
        else:
            final_reason = "insufficient_valid_questions"

    explanation = _build_limitation_explanation(
        status=final_status,
        requested_count=num_questions,
        generated_count=generated_count,
        reason=final_reason,
        topic=normalized_topic,
    )

    metrics = QuizPipelineMetrics(
        retrieval_time=retrieval_result.retrieval_time,
        processing_time=retrieval_result.processing_time,
        context_building_time=context_building_time,
        generation_time=generation_time,
        validation_time=validation_time,
        total_time=perf_counter() - total_start,
        retrieved_count=retrieval_result.retrieved_count,
        processed_count=retrieval_result.processed_count,
        selected_context_count=len(used_context_point_ids),
        context_tokens=total_context_tokens,
        context_budget=context_budget,
        requested_question_count=num_questions,
        generated_question_count=total_generated_candidates,
        valid_question_count=generated_count,
        rejected_question_count=total_rejected,
        duplicate_question_count=total_duplicates,
        batch_count=executed_batches,
        retry_count=retry_count,
        citation_count=len(canonical_citations),
    )

    return QuizPipelineResult(
        status=final_status,
        requested_count=num_questions,
        generated_count=generated_count,
        questions=canonical_questions,
        citations=canonical_citations,
        reason=final_reason,
        explanation=explanation,
        context_source_count=len(used_context_point_ids),
        retrieval_mode=retrieval_result.retrieval_mode,
        retrieval_strategy=retrieval_result.retrieval_strategy,
        metrics=metrics,
        generation=_aggregate_generation_metadata(generations),
    )
