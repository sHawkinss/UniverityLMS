from dataclasses import dataclass
from math import isfinite
from time import perf_counter

from qdrant_client import QdrantClient, models

from app.services.active_version_service import (
    ActiveMaterialVersion,
    make_active_versions_filter,
)

from app.services.embedding_service import (
    EMBEDDING_DIMENSION,
    SparseVector,
    encode_hybrid,
    encode_sparse,
)

from app.services.rag_config import (
    DEFAULT_DENSE_CANDIDATES,
    DEFAULT_RRF_K,
    DEFAULT_SPARSE_CANDIDATES,
    MAX_CANDIDATE_LIMIT,
)

from app.services.vector_store import (
    COLLECTION_NAME,
    DENSE_VECTOR_NAME,
    SPARSE_VECTOR_NAME,
    get_qdrant_client,
)


class HybridRetrievalError(RuntimeError):
    """
    Raised when hybrid query embedding, sparse/dense vector
    search, or Reciprocal Rank Fusion encounters a runtime
    or compatibility failure.
    """

    pass


class SparseVectorCompatibilityError(HybridRetrievalError):
    """
    Raised when the Qdrant collection does not expose the
    expected named sparse vector schema.
    """

    pass


@dataclass(frozen=True)
class HybridQueryEmbedding:
    """
    Dense and sparse query representations computed in a
    single pass of the cached BGE-M3 embedding model.
    """

    query: str
    dense_vector: list[float]
    sparse_vector: SparseVector
    embedding_time: float


@dataclass(frozen=True)
class FusedCandidate:
    """
    A deduplicated candidate produced by Reciprocal Rank
    Fusion across dense and sparse retrieval lists.
    """

    point: models.ScoredPoint
    point_id: str
    rrf_score: float

    dense_rank: int | None
    dense_score: float | None

    sparse_rank: int | None
    sparse_score: float | None


@dataclass(frozen=True)
class HybridRetrievalResult:
    """
    Complete output of hybrid retrieval (dense + sparse + RRF)
    together with per-stage timing and candidate counts.
    """

    query: str

    points: list[models.ScoredPoint]
    fused_candidates: list[FusedCandidate]

    dense_count: int
    sparse_count: int
    fused_count: int

    query_embedding_time: float
    dense_retrieval_time: float
    sparse_retrieval_time: float
    fusion_time: float


def normalize_query(query: str) -> str:

    if not isinstance(query, str) or not query.strip():
        raise ValueError("Query must not be empty.")

    return query.strip()


def _validate_candidate_limit(
    limit: int,
    field_name: str,
) -> None:

    if (
        type(limit) is not int
        or not 1 <= limit <= MAX_CANDIDATE_LIMIT
    ):
        raise ValueError(
            f"{field_name} must be an integer between "
            f"1 and {MAX_CANDIDATE_LIMIT}."
        )


def _validate_dense_vector(
    dense_vector: list[float],
) -> None:

    if (
        not isinstance(dense_vector, list)
        or len(dense_vector) != EMBEDDING_DIMENSION
    ):
        raise ValueError(
            f"Dense query vector must have "
            f"{EMBEDDING_DIMENSION} dimensions."
        )

    if not all(
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and isfinite(value)
        for value in dense_vector
    ):
        raise ValueError(
            "Dense query vector contains non-finite values."
        )


def _validate_sparse_vector(
    sparse_vector: SparseVector,
) -> None:

    if not isinstance(sparse_vector, SparseVector):
        raise ValueError(
            "sparse_vector must be a SparseVector instance."
        )

    if len(sparse_vector.indices) != len(sparse_vector.values):
        raise ValueError(
            "Sparse query vector indices and values "
            "must have equal length."
        )

    seen_indices: set[int] = set()

    for index, weight in zip(
        sparse_vector.indices,
        sparse_vector.values,
    ):
        if type(index) is not int or index < 0:
            raise ValueError(
                "Sparse query vector indices must be "
                "non-negative integers."
            )

        if index in seen_indices:
            raise ValueError(
                "Sparse query vector indices must be unique."
            )

        seen_indices.add(index)

        if (
            not isinstance(weight, (int, float))
            or isinstance(weight, bool)
            or not isfinite(weight)
            or weight <= 0
        ):
            raise ValueError(
                "Sparse query vector weights must be "
                "finite positive numbers."
            )


def verify_hybrid_collection_compatibility(
    client: QdrantClient | None = None,
) -> dict:
    """
    Read-only verification confirming that the existing Qdrant
    collection has compatible named dense (1024-dim COSINE)
    and sparse vector configurations without mutating data.
    """

    qdrant = client if client is not None else get_qdrant_client()

    if not qdrant.collection_exists(COLLECTION_NAME):
        raise SparseVectorCompatibilityError(
            f"Collection {COLLECTION_NAME} does not exist."
        )

    info = qdrant.get_collection(COLLECTION_NAME)

    dense_config = info.config.params.vectors
    sparse_config = info.config.params.sparse_vectors or {}

    has_valid_dense = (
        isinstance(dense_config, dict)
        and DENSE_VECTOR_NAME in dense_config
        and dense_config[DENSE_VECTOR_NAME].size == EMBEDDING_DIMENSION
        and dense_config[DENSE_VECTOR_NAME].distance == models.Distance.COSINE
    )

    has_valid_sparse = (
        isinstance(sparse_config, dict)
        and SPARSE_VECTOR_NAME in sparse_config
    )

    if not has_valid_dense or not has_valid_sparse:
        raise SparseVectorCompatibilityError(
            f"Collection {COLLECTION_NAME} lacks compatible "
            f"named '{DENSE_VECTOR_NAME}' and '{SPARSE_VECTOR_NAME}' vectors."
        )

    return {
        "collection_name": COLLECTION_NAME,
        "points_count": info.points_count,
        "dense_vector_name": DENSE_VECTOR_NAME,
        "dense_dimension": dense_config[DENSE_VECTOR_NAME].size,
        "sparse_vector_name": SPARSE_VECTOR_NAME,
        "compatible": True,
    }


def embed_query_hybrid(query: str) -> HybridQueryEmbedding:
    """
    Compute both 1024-dimensional dense and lexical sparse
    representations for a user query in a single BGE-M3 pass,
    reusing the cached embedding model from embedding_service.
    """

    normalized = normalize_query(query)

    start = perf_counter()

    try:
        embeddings = encode_hybrid(
            [normalized],
            batch_size=1,
        )
    except ValueError:
        raise
    except Exception as exc:
        raise HybridRetrievalError(
            f"Hybrid query embedding failed: {type(exc).__name__}"
        ) from exc

    elapsed = perf_counter() - start

    if len(embeddings) != 1:
        raise HybridRetrievalError(
            "Hybrid query embedding returned unexpected vector count."
        )

    hybrid = embeddings[0]

    _validate_dense_vector(hybrid.dense_vector)
    _validate_sparse_vector(hybrid.sparse_vector)

    return HybridQueryEmbedding(
        query=normalized,
        dense_vector=hybrid.dense_vector,
        sparse_vector=hybrid.sparse_vector,
        embedding_time=elapsed,
    )


def embed_query_sparse(query: str) -> SparseVector:
    """
    Compute only the lexical sparse representation for a user
    query using the cached BGE-M3 embedding model.
    """

    normalized = normalize_query(query)

    try:
        vectors = encode_sparse(
            [normalized],
            batch_size=1,
        )
    except ValueError:
        raise
    except Exception as exc:
        raise HybridRetrievalError(
            f"Sparse query embedding failed: {type(exc).__name__}"
        ) from exc

    if len(vectors) != 1:
        raise HybridRetrievalError(
            "Sparse query embedding returned unexpected vector count."
        )

    sparse_vector = vectors[0]

    _validate_sparse_vector(sparse_vector)

    return sparse_vector


def retrieve_dense_with_vector(
    dense_vector: list[float],
    course_id: str,
    active_versions: list[ActiveMaterialVersion],
    *,
    limit: int = DEFAULT_DENSE_CANDIDATES,
) -> list[models.ScoredPoint]:
    """
    Execute scoped dense vector search in Qdrant using a
    pre-computed query dense vector. Applies the exact same
    course, material, and active version filter as Basic RAG.
    """

    _validate_candidate_limit(limit, "limit")
    _validate_dense_vector(dense_vector)

    query_filter = make_active_versions_filter(
        course_id=course_id,
        active_versions=active_versions,
    )

    try:
        client = get_qdrant_client()

        response = client.query_points(
            collection_name=COLLECTION_NAME,
            query=dense_vector,
            using=DENSE_VECTOR_NAME,
            query_filter=query_filter,
            limit=limit,
            with_payload=True,
            with_vectors=False,
        )
    except Exception as exc:
        raise HybridRetrievalError(
            f"Dense vector retrieval failed: {type(exc).__name__}"
        ) from exc

    return response.points


def retrieve_sparse_with_vector(
    sparse_vector: SparseVector,
    course_id: str,
    active_versions: list[ActiveMaterialVersion],
    *,
    limit: int = DEFAULT_SPARSE_CANDIDATES,
) -> list[models.ScoredPoint]:
    """
    Execute scoped sparse vector search in Qdrant using the
    named sparse vector index and the exact same course,
    material, and active index version authorization filter.
    """

    _validate_candidate_limit(limit, "limit")
    _validate_sparse_vector(sparse_vector)

    query_filter = make_active_versions_filter(
        course_id=course_id,
        active_versions=active_versions,
    )

    # A query with zero positive lexical weights has no sparse
    # terms to match; return an empty list instead of failing.
    if not sparse_vector.indices:
        return []

    qdrant_sparse_query = models.SparseVector(
        indices=sparse_vector.indices,
        values=sparse_vector.values,
    )

    try:
        client = get_qdrant_client()

        response = client.query_points(
            collection_name=COLLECTION_NAME,
            query=qdrant_sparse_query,
            using=SPARSE_VECTOR_NAME,
            query_filter=query_filter,
            limit=limit,
            with_payload=True,
            with_vectors=False,
        )
    except Exception as exc:
        raise HybridRetrievalError(
            f"Sparse vector retrieval failed: {type(exc).__name__}"
        ) from exc

    return response.points


def retrieve_sparse(
    query: str,
    course_id: str,
    active_versions: list[ActiveMaterialVersion],
    *,
    limit: int = DEFAULT_SPARSE_CANDIDATES,
) -> list[models.ScoredPoint]:
    """
    Embed a user query into a BGE-M3 sparse vector and execute
    authorized sparse retrieval against Qdrant.
    """

    normalized = normalize_query(query)
    _validate_candidate_limit(limit, "limit")

    # Validate authorization scope before embedding the query.
    make_active_versions_filter(
        course_id=course_id,
        active_versions=active_versions,
    )

    sparse_vector = embed_query_sparse(normalized)

    return retrieve_sparse_with_vector(
        sparse_vector=sparse_vector,
        course_id=course_id,
        active_versions=active_versions,
        limit=limit,
    )


def _deduplicate_ranked_points(
    points: list[models.ScoredPoint],
) -> list[tuple[str, int, models.ScoredPoint]]:
    """
    Deduplicate points within a single ranked retrieval list
    using stable string point IDs, keeping each point's best
    (earliest) 1-based rank.
    """

    unique: list[tuple[str, int, models.ScoredPoint]] = []
    seen: set[str] = set()

    for point in points:
        if not isfinite(point.score):
            raise HybridRetrievalError(
                "Retrieved candidate has a non-finite score."
            )

        point_id = str(point.id)

        if point_id in seen:
            continue

        seen.add(point_id)
        unique.append((point_id, len(unique) + 1, point))

    return unique


def fuse_rrf(
    dense_points: list[models.ScoredPoint],
    sparse_points: list[models.ScoredPoint],
    *,
    rrf_k: int = DEFAULT_RRF_K,
    limit: int | None = None,
) -> list[FusedCandidate]:
    """
    Combine dense and sparse retrieval lists using Reciprocal
    Rank Fusion (RRF):

        RRF(d) = sum_{r in {dense, sparse}} 1 / (rrf_k + rank_r(d))

    Raw cosine similarities and unbounded sparse inner-product
    scores are never added directly. Candidates are deduplicated
    by stable point_id, source metadata payloads are preserved,
    and tie-breaking is fully deterministic.
    """

    if type(rrf_k) is not int or rrf_k < 1:
        raise ValueError("rrf_k must be a positive integer.")

    if limit is not None and (type(limit) is not int or limit < 1):
        raise ValueError("limit must be a positive integer.")

    dense_ranked = _deduplicate_ranked_points(dense_points)
    sparse_ranked = _deduplicate_ranked_points(sparse_points)

    accumulator: dict[str, dict] = {}

    for point_id, rank, point in dense_ranked:
        accumulator[point_id] = {
            "point": point,
            "rrf_score": 1.0 / (rrf_k + rank),
            "dense_rank": rank,
            "dense_score": float(point.score),
            "sparse_rank": None,
            "sparse_score": None,
        }

    for point_id, rank, point in sparse_ranked:
        contribution = 1.0 / (rrf_k + rank)

        if point_id in accumulator:
            entry = accumulator[point_id]
            entry["rrf_score"] += contribution
            entry["sparse_rank"] = rank
            entry["sparse_score"] = float(point.score)

            if entry["point"].payload is None and point.payload is not None:
                entry["point"] = point
        else:
            accumulator[point_id] = {
                "point": point,
                "rrf_score": contribution,
                "dense_rank": None,
                "dense_score": None,
                "sparse_rank": rank,
                "sparse_score": float(point.score),
            }

    candidates: list[FusedCandidate] = []

    for point_id, entry in accumulator.items():
        original = entry["point"]
        rrf_score = float(entry["rrf_score"])

        fused_point = models.ScoredPoint(
            id=original.id,
            version=original.version,
            score=rrf_score,
            payload=original.payload,
        )

        candidates.append(
            FusedCandidate(
                point=fused_point,
                point_id=point_id,
                rrf_score=rrf_score,
                dense_rank=entry["dense_rank"],
                dense_score=entry["dense_score"],
                sparse_rank=entry["sparse_rank"],
                sparse_score=entry["sparse_score"],
            )
        )

    # Deterministic ordering:
    # 1. Highest RRF score
    # 2. Best (smallest) rank achieved in either list
    # 3. Prefer candidates retrieved by dense on exact ties
    # 4. Lexicographic stable point_id tie-breaker
    candidates.sort(
        key=lambda item: (
            -item.rrf_score,
            min(
                item.dense_rank
                if item.dense_rank is not None
                else float("inf"),
                item.sparse_rank
                if item.sparse_rank is not None
                else float("inf"),
            ),
            0 if item.dense_rank is not None else 1,
            item.point_id,
        )
    )

    if limit is not None:
        candidates = candidates[:limit]

    return candidates


def retrieve_hybrid(
    query: str,
    course_id: str,
    active_versions: list[ActiveMaterialVersion],
    *,
    dense_limit: int = DEFAULT_DENSE_CANDIDATES,
    sparse_limit: int = DEFAULT_SPARSE_CANDIDATES,
    rrf_k: int = DEFAULT_RRF_K,
    fused_limit: int | None = None,
) -> HybridRetrievalResult:
    """
    Execute full Hybrid Retrieval:
    1. Validate query, parameters, and authorized scope.
    2. Compute dense + sparse query embeddings in one BGE-M3 pass.
    3. Retrieve scoped dense candidates from Qdrant.
    4. Retrieve scoped sparse candidates from Qdrant.
    5. Fuse and deduplicate candidates with Reciprocal Rank Fusion.
    """

    normalized = normalize_query(query)

    _validate_candidate_limit(dense_limit, "dense_limit")
    _validate_candidate_limit(sparse_limit, "sparse_limit")

    if type(rrf_k) is not int or rrf_k < 1:
        raise ValueError("rrf_k must be a positive integer.")

    if fused_limit is not None and (
        type(fused_limit) is not int or fused_limit < 1
    ):
        raise ValueError(
            "fused_limit must be a positive integer."
        )

    # Create snapshot and validate scope before embedding.
    scoped_versions = list(active_versions)

    make_active_versions_filter(
        course_id=course_id,
        active_versions=scoped_versions,
    )

    # Stage 1: Single-pass dense + sparse query embedding.
    query_embedding = embed_query_hybrid(normalized)

    # Stage 2: Filtered dense vector retrieval.
    dense_start = perf_counter()

    dense_points = retrieve_dense_with_vector(
        dense_vector=query_embedding.dense_vector,
        course_id=course_id,
        active_versions=scoped_versions,
        limit=dense_limit,
    )

    dense_retrieval_time = perf_counter() - dense_start

    # Stage 3: Filtered sparse vector retrieval.
    sparse_start = perf_counter()

    sparse_points = retrieve_sparse_with_vector(
        sparse_vector=query_embedding.sparse_vector,
        course_id=course_id,
        active_versions=scoped_versions,
        limit=sparse_limit,
    )

    sparse_retrieval_time = perf_counter() - sparse_start

    # Stage 4: Reciprocal Rank Fusion + deduplication.
    fusion_start = perf_counter()

    fused_candidates = fuse_rrf(
        dense_points=dense_points,
        sparse_points=sparse_points,
        rrf_k=rrf_k,
        limit=fused_limit,
    )

    fusion_time = perf_counter() - fusion_start

    return HybridRetrievalResult(
        query=normalized,
        points=[
            candidate.point
            for candidate in fused_candidates
        ],
        fused_candidates=fused_candidates,
        dense_count=len(dense_points),
        sparse_count=len(sparse_points),
        fused_count=len(fused_candidates),
        query_embedding_time=query_embedding.embedding_time,
        dense_retrieval_time=dense_retrieval_time,
        sparse_retrieval_time=sparse_retrieval_time,
        fusion_time=fusion_time,
    )
