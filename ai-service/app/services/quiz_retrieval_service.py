from dataclasses import dataclass
from time import perf_counter
from typing import Literal

from qdrant_client import models

from app.services.active_version_service import (
    ActiveMaterialVersion,
    make_active_versions_filter,
)

from app.services.hybrid_retrieval_service import (
    HybridRetrievalError,
    retrieve_hybrid,
)

from app.services.quiz_config import (
    QuizGenerationConfig,
    get_quiz_generation_config,
)

from app.services.rag_config import (
    MAX_CANDIDATE_LIMIT,
    RAGRetrievalConfig,
    get_rag_retrieval_config,
)

from app.services.reranker_service import (
    CrossEncoderScorer,
    RerankerError,
    rerank_chunks,
)

from app.services.retrieval_result_processor import (
    RetrievalResultError,
    RetrievedChunk,
    process_retrieval_results,
)

from app.services.retrieval_service import (
    MAX_TOP_K,
    retrieve_dense,
)

from app.services.vector_store import (
    COLLECTION_NAME,
    DEFAULT_INDEX_VERSION,
    generate_point_id,
    get_qdrant_client,
    make_scope_filter,
    validate_id,
)


class QuizRetrievalError(RuntimeError):
    """
    Raised when quiz context retrieval or selection encounters a
    runtime or authorization scope error.
    """

    pass


@dataclass(frozen=True)
class QuizContextSelectionResult:
    """
    Authorized, validated chunks selected for quiz generation together
    with retrieval mode, strategy, and stage timings.
    """

    chunks: list[RetrievedChunk]
    retrieval_mode: Literal["topic_rag", "representative_coverage"]
    retrieval_strategy: str

    retrieved_count: int
    processed_count: int

    retrieval_time: float
    processing_time: float


def resolve_selected_active_versions(
    course_id: str,
    active_versions: list[ActiveMaterialVersion],
    selected_material_ids: list[str],
) -> list[ActiveMaterialVersion]:
    """
    Validate authorized course scope and narrow active_versions strictly
    to the instructor's selected material IDs.
    """

    validate_id(course_id, "course_id")

    if not active_versions:
        raise ValueError("No active material versions provided")

    if not selected_material_ids:
        raise ValueError("At least one material must be selected")

    # Validate full active_versions scope first (catches cross-course or duplicates).
    make_active_versions_filter(
        course_id=course_id,
        active_versions=active_versions,
    )

    by_material_id = {
        version.material_id: version
        for version in active_versions
    }

    seen_selected: set[str] = set()
    scoped_versions: list[ActiveMaterialVersion] = []

    for material_id in selected_material_ids:
        validate_id(material_id, "material_id")

        if material_id in seen_selected:
            raise ValueError(
                "Duplicate material ID in selected_material_ids"
            )

        if material_id not in by_material_id:
            raise ValueError(
                "Selected material is not in authorized active versions"
            )

        seen_selected.add(material_id)
        scoped_versions.append(by_material_id[material_id])

    # Revalidate the narrowed selection scope.
    make_active_versions_filter(
        course_id=course_id,
        active_versions=scoped_versions,
    )

    return scoped_versions


def _verify_chunks_within_scope(
    chunks: list[RetrievedChunk],
    course_id: str,
    scoped_versions: list[ActiveMaterialVersion],
) -> None:
    """
    Defense-in-depth scope check ensuring every chunk entering quiz
    generation strictly belongs to the authorized course and selected
    active material versions.
    """

    allowed = {
        (version.material_id, version.index_version)
        for version in scoped_versions
    }

    for item in chunks:
        if (
            item.course_id != course_id
            or (item.material_id, item.index_version) not in allowed
        ):
            raise RetrievalResultError(
                "Retrieved quiz chunk is outside authorized scope"
            )


def compute_stratified_indices(
    total_items: int,
    target_count: int,
) -> list[int]:
    """
    Select deterministic, evenly distributed indices across [0, total_items - 1].

    Uses all indices when total_items <= target_count; otherwise selects
    the midpoint of each equal-width stratum so large documents are sampled
    across early, middle, and late sections without front-matter bias.
    """

    if total_items <= 0 or target_count <= 0:
        return []

    if total_items <= target_count:
        return list(range(total_items))

    indices: list[int] = []
    seen: set[int] = set()

    for stratum in range(target_count):
        raw_index = int((stratum + 0.5) * total_items / target_count)
        clamped = min(max(raw_index, 0), total_items - 1)
        if clamped not in seen:
            seen.add(clamped)
            indices.append(clamped)

    return indices


def allocate_material_quotas(
    scoped_versions: list[ActiveMaterialVersion],
    pool_limit: int,
) -> dict[str, int]:
    """
    Allocate representative chunk quotas fairly across all selected materials
    using water-filling so large textbooks never starve shorter slide decks
    or lecture notes.
    """

    if not scoped_versions or pool_limit <= 0:
        return {}

    quotas = {version.material_id: 0 for version in scoped_versions}
    remaining_budget = pool_limit

    while remaining_budget > 0:
        eligible = [
            version
            for version in scoped_versions
            if quotas[version.material_id] < version.total_chunks
        ]
        if not eligible:
            break

        share = max(1, remaining_budget // len(eligible))
        progress = 0

        for version in eligible:
            if remaining_budget <= 0:
                break
            capacity = version.total_chunks - quotas[version.material_id]
            grant = min(capacity, share, remaining_budget)
            if grant > 0:
                quotas[version.material_id] += grant
                remaining_budget -= grant
                progress += grant

        if progress == 0:
            break

    return quotas


def _record_matches_version(
    record: models.Record,
    course_id: str,
    version: ActiveMaterialVersion,
) -> bool:
    payload = record.payload
    if not isinstance(payload, dict):
        return False

    if payload.get("course_id") != course_id:
        return False

    if payload.get("material_id") != version.material_id:
        return False

    stored_version = payload.get("index_version", DEFAULT_INDEX_VERSION)
    if stored_version is None:
        stored_version = DEFAULT_INDEX_VERSION

    return stored_version == version.index_version


def _record_to_scored_point(
    record: models.Record,
    rank_score: float = 1.0,
) -> models.ScoredPoint:
    return models.ScoredPoint(
        id=record.id,
        version=0,
        score=rank_score,
        payload=record.payload,
    )


def _fetch_material_representative_points(
    course_id: str,
    version: ActiveMaterialVersion,
    quota: int,
    *,
    scroll_scan_limit: int,
) -> list[models.ScoredPoint]:
    """
    Fetch evenly distributed representative chunks for a single authorized
    material version without running an arbitrary vector search query.

    Fast path: compute deterministic UUID5 point IDs for stratified chunk
    indices and call Qdrant retrieve() in O(quota).
    Fallback path: if deterministic IDs return fewer points than expected,
    scroll within the strict scoped filter and stratify by chunk_index.
    """

    if quota <= 0 or version.total_chunks <= 0:
        return []

    client = get_qdrant_client()
    target_indices = compute_stratified_indices(version.total_chunks, quota)

    point_ids = [
        generate_point_id(
            course_id=course_id,
            material_id=version.material_id,
            chunk_index=chunk_index,
            index_version=version.index_version,
        )
        for chunk_index in target_indices
    ]

    try:
        retrieved_records = client.retrieve(
            collection_name=COLLECTION_NAME,
            ids=point_ids,
            with_payload=True,
            with_vectors=False,
        )
    except Exception as exc:
        raise QuizRetrievalError(
            f"Representative chunk lookup failed: {type(exc).__name__}"
        ) from exc

    matched_records = [
        record
        for record in retrieved_records
        if _record_matches_version(record, course_id, version)
    ]

    # Fast path succeeded with sufficient points.
    if len(matched_records) >= len(target_indices) and matched_records:
        matched_records.sort(
            key=lambda rec: (
                rec.payload.get("chunk_index", 0)
                if isinstance(rec.payload, dict)
                else 0,
                str(rec.id),
            )
        )
        return [
            _record_to_scored_point(record, 1.0)
            for record in matched_records[:quota]
        ]

    # Fallback path: scoped scroll across the authorized material version.
    scope_filter = make_scope_filter(
        course_id=course_id,
        material_id=version.material_id,
        index_version=version.index_version,
    )

    scrolled: list[models.Record] = []
    next_offset = None
    remaining_scan = scroll_scan_limit

    try:
        while remaining_scan > 0:
            batch_limit = min(remaining_scan, 100)
            records, next_offset = client.scroll(
                collection_name=COLLECTION_NAME,
                scroll_filter=scope_filter,
                limit=batch_limit,
                offset=next_offset,
                with_payload=True,
                with_vectors=False,
            )
            if not records:
                break

            for record in records:
                if _record_matches_version(record, course_id, version):
                    scrolled.append(record)

            remaining_scan -= len(records)
            if next_offset is None:
                break
    except Exception as exc:
        raise QuizRetrievalError(
            f"Scoped material scroll failed: {type(exc).__name__}"
        ) from exc

    if not scrolled:
        return []

    # Deduplicate by point ID and order by document position (chunk_index).
    unique_by_id: dict[str, models.Record] = {}
    for record in scrolled:
        unique_by_id[str(record.id)] = record

    ordered_records = sorted(
        unique_by_id.values(),
        key=lambda rec: (
            rec.payload.get("chunk_index", 0)
            if isinstance(rec.payload, dict)
            else 0,
            str(rec.id),
        ),
    )

    sample_positions = compute_stratified_indices(
        len(ordered_records),
        quota,
    )

    return [
        _record_to_scored_point(ordered_records[pos], 1.0)
        for pos in sample_positions
    ]


def interleave_chunks_across_materials(
    chunks: list[RetrievedChunk],
    material_order: list[str],
) -> list[RetrievedChunk]:
    """
    Round-robin interleave chunks across selected materials while preserving
    each material's internal order so early context slices cover every
    selected document and multiple sections.
    """

    grouped: dict[str, list[RetrievedChunk]] = {
        material_id: [] for material_id in material_order
    }
    extra_order: list[str] = []

    for item in chunks:
        if item.material_id not in grouped:
            grouped[item.material_id] = []
            extra_order.append(item.material_id)
        grouped[item.material_id].append(item)

    ordered_keys = [*material_order, *extra_order]
    interleaved: list[RetrievedChunk] = []
    max_len = max((len(grouped[key]) for key in ordered_keys), default=0)

    for idx in range(max_len):
        for key in ordered_keys:
            bucket = grouped[key]
            if idx < len(bucket):
                interleaved.append(bucket[idx])

    return interleaved


def partition_chunks_for_batches(
    chunks: list[RetrievedChunk],
    batch_count: int,
) -> list[list[RetrievedChunk]]:
    """
    Distribute selected chunks across bounded generation batches to maximize
    section coverage and avoid generating all questions from one chunk.
    """

    if batch_count <= 0:
        raise ValueError("batch_count must be a positive integer")

    if not chunks:
        return [[] for _ in range(batch_count)]

    if batch_count == 1:
        return [list(chunks)]

    total = len(chunks)

    # Plenty of chunks: strictly disjoint round-robin slices across batches.
    if total >= batch_count * 2:
        return [
            chunks[batch_idx::batch_count]
            for batch_idx in range(batch_count)
        ]

    # Moderate chunk pool: lead each batch with its own unique chunk(s),
    # then append rotated secondary chunks so every batch still has context.
    if total >= batch_count:
        slices: list[list[RetrievedChunk]] = []
        for batch_idx in range(batch_count):
            primary = chunks[batch_idx::batch_count]
            primary_ids = {item.point_id for item in primary}
            secondary = [
                item
                for item in (chunks[batch_idx:] + chunks[:batch_idx])
                if item.point_id not in primary_ids
            ]
            slices.append([*primary, *secondary])
        return slices

    # Small document with fewer chunks than batches: rotate ordering so
    # different chunks lead each batch while deduplication prevents repeats.
    return [
        chunks[batch_idx % total:] + chunks[:batch_idx % total]
        for batch_idx in range(batch_count)
    ]


def retrieve_quiz_context_chunks(
    *,
    course_id: str,
    active_versions: list[ActiveMaterialVersion],
    selected_material_ids: list[str],
    num_questions: int,
    topic: str | None = None,
    quiz_config: QuizGenerationConfig | None = None,
    rag_config: RAGRetrievalConfig | None = None,
    reranker_scorer: CrossEncoderScorer | None = None,
) -> QuizContextSelectionResult:
    """
    Retrieve and validate authorized chunks for quiz generation.

    - When a topic is provided: reuses the configured RAG retrieval strategy
      (dense, hybrid, or advanced with cross-encoder reranking) restricted
      strictly to the instructor's selected, authorized material versions.
    - When no topic is provided: selects stratified representative chunks
      evenly across the selected materials without any fake query string.
    """

    if type(num_questions) is not int or num_questions < 1:
        raise ValueError("num_questions must be a positive integer")

    effective_quiz_config = (
        quiz_config
        if quiz_config is not None
        else get_quiz_generation_config()
    )

    scoped_versions = resolve_selected_active_versions(
        course_id=course_id,
        active_versions=active_versions,
        selected_material_ids=selected_material_ids,
    )

    normalized_topic = (
        topic.strip()
        if isinstance(topic, str) and topic.strip()
        else None
    )

    # ------------------------------------------------------------
    # Mode A: Topic-guided retrieval using existing RAG components
    # ------------------------------------------------------------
    if normalized_topic is not None:
        effective_rag_config = (
            rag_config
            if rag_config is not None
            else get_rag_retrieval_config()
        )

        desired_chunks = min(
            max(num_questions * 2, 10),
            effective_quiz_config.max_retrieval_candidates,
        )

        retrieval_start = perf_counter()

        if effective_rag_config.strategy == "dense":
            dense_top_k = min(desired_chunks, MAX_TOP_K)
            try:
                raw_points = retrieve_dense(
                    query=normalized_topic,
                    course_id=course_id,
                    active_versions=scoped_versions,
                    top_k=dense_top_k,
                )
            except ValueError:
                raise
            except Exception as exc:
                raise QuizRetrievalError(
                    f"Topic dense retrieval failed: {type(exc).__name__}"
                ) from exc

            retrieval_time = perf_counter() - retrieval_start

            processing_start = perf_counter()
            processed = process_retrieval_results(
                points=raw_points,
                course_id=course_id,
                active_versions=scoped_versions,
            )
            _verify_chunks_within_scope(
                processed,
                course_id=course_id,
                scoped_versions=scoped_versions,
            )
            processing_time = perf_counter() - processing_start

            return QuizContextSelectionResult(
                chunks=processed,
                retrieval_mode="topic_rag",
                retrieval_strategy="dense",
                retrieved_count=len(raw_points),
                processed_count=len(processed),
                retrieval_time=retrieval_time,
                processing_time=processing_time,
            )

        effective_dense = min(
            max(effective_rag_config.dense_candidates, desired_chunks),
            MAX_CANDIDATE_LIMIT,
        )
        effective_sparse = min(
            max(effective_rag_config.sparse_candidates, desired_chunks),
            MAX_CANDIDATE_LIMIT,
        )

        if effective_rag_config.strategy == "hybrid":
            hybrid_result = retrieve_hybrid(
                query=normalized_topic,
                course_id=course_id,
                active_versions=scoped_versions,
                dense_limit=effective_dense,
                sparse_limit=effective_sparse,
                rrf_k=effective_rag_config.rrf_k,
                fused_limit=desired_chunks,
            )
            retrieval_time = perf_counter() - retrieval_start

            processing_start = perf_counter()
            processed = process_retrieval_results(
                points=hybrid_result.points,
                course_id=course_id,
                active_versions=scoped_versions,
            )
            _verify_chunks_within_scope(
                processed,
                course_id=course_id,
                scoped_versions=scoped_versions,
            )
            processing_time = perf_counter() - processing_start

            return QuizContextSelectionResult(
                chunks=processed,
                retrieval_mode="topic_rag",
                retrieval_strategy="hybrid",
                retrieved_count=len(hybrid_result.points),
                processed_count=len(processed),
                retrieval_time=retrieval_time,
                processing_time=processing_time,
            )

        # Advanced RAG retrieval: Hybrid Search + Cross-Encoder Reranking.
        effective_rerank = min(
            max(effective_rag_config.rerank_candidates, desired_chunks),
            MAX_CANDIDATE_LIMIT,
        )

        hybrid_result = retrieve_hybrid(
            query=normalized_topic,
            course_id=course_id,
            active_versions=scoped_versions,
            dense_limit=effective_dense,
            sparse_limit=effective_sparse,
            rrf_k=effective_rag_config.rrf_k,
            fused_limit=effective_rerank,
        )
        retrieval_time = perf_counter() - retrieval_start

        processing_start = perf_counter()
        processed = process_retrieval_results(
            points=hybrid_result.points,
            course_id=course_id,
            active_versions=scoped_versions,
        )

        rerank_result = rerank_chunks(
            query=normalized_topic,
            candidates=processed,
            top_k=min(desired_chunks, len(processed)) if processed else 1,
            model_name=effective_rag_config.reranker_model,
            batch_size=effective_rag_config.reranker_batch_size,
            max_length=effective_rag_config.reranker_max_length,
            normalize=effective_rag_config.reranker_normalize,
            scorer=reranker_scorer,
        )

        selected_chunks = rerank_result.chunks
        _verify_chunks_within_scope(
            selected_chunks,
            course_id=course_id,
            scoped_versions=scoped_versions,
        )
        processing_time = perf_counter() - processing_start

        return QuizContextSelectionResult(
            chunks=selected_chunks,
            retrieval_mode="topic_rag",
            retrieval_strategy="advanced",
            retrieved_count=len(hybrid_result.points),
            processed_count=len(selected_chunks),
            retrieval_time=retrieval_time,
            processing_time=processing_time,
        )

    # ------------------------------------------------------------
    # Mode B: Representative coverage across selected materials
    # ------------------------------------------------------------
    pool_target = min(
        max(num_questions * 3, 12),
        effective_quiz_config.representative_pool_limit,
    )
    quotas = allocate_material_quotas(scoped_versions, pool_target)

    retrieval_start = perf_counter()
    raw_points: list[models.ScoredPoint] = []

    for version in scoped_versions:
        quota = quotas.get(version.material_id, 0)
        if quota <= 0:
            continue
        material_points = _fetch_material_representative_points(
            course_id=course_id,
            version=version,
            quota=quota,
            scroll_scan_limit=effective_quiz_config.scroll_scan_limit,
        )
        raw_points.extend(material_points)

    retrieval_time = perf_counter() - retrieval_start

    processing_start = perf_counter()
    processed = process_retrieval_results(
        points=raw_points,
        course_id=course_id,
        active_versions=scoped_versions,
    )
    _verify_chunks_within_scope(
        processed,
        course_id=course_id,
        scoped_versions=scoped_versions,
    )

    interleaved = interleave_chunks_across_materials(
        processed,
        [version.material_id for version in scoped_versions],
    )
    processing_time = perf_counter() - processing_start

    return QuizContextSelectionResult(
        chunks=interleaved,
        retrieval_mode="representative_coverage",
        retrieval_strategy="stratified_coverage",
        retrieved_count=len(raw_points),
        processed_count=len(interleaved),
        retrieval_time=retrieval_time,
        processing_time=processing_time,
    )
