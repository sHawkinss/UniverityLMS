from qdrant_client import models

from app.services.embedding_service import (
    encode_dense,
)

from app.services.vector_store import (
    COLLECTION_NAME,
    DENSE_VECTOR_NAME,
    get_qdrant_client,
)

from app.services.active_version_service import (
    ActiveMaterialVersion,
    make_active_versions_filter,
)


DEFAULT_TOP_K = 5
MAX_TOP_K = 50


def embed_query(query: str) -> list[float]:

    if not isinstance(query, str) or not query.strip():
        raise ValueError("Query must not be empty.")

    query = query.strip()

    vectors = encode_dense(
        [query],
        batch_size=1,
    )

    return vectors[0]


def retrieve_dense(
    query: str,
    course_id: str,
    active_versions: list[ActiveMaterialVersion],
    *,
    top_k: int = DEFAULT_TOP_K,
) -> list[models.ScoredPoint]:

    # Step 1: Validate retrieval configuration

    if type(top_k) is not int or not 1 <= top_k <= MAX_TOP_K:
        raise ValueError(
            f"top_k must be between 1 and {MAX_TOP_K}."
        )

    # Step 2: Build authorized retrieval scope

    query_filter = make_active_versions_filter(
        course_id=course_id,
        active_versions=active_versions,
    )

    # Step 3: Embed the query

    query_vector = embed_query(query)

    # Step 4: Execute filtered dense vector search

    client = get_qdrant_client()

    response = client.query_points(
        collection_name=COLLECTION_NAME,
        query=query_vector,
        using=DENSE_VECTOR_NAME,
        query_filter=query_filter,
        limit=top_k,
        with_payload=True,
        with_vectors=False,
    )

    # Step 5: Return raw retrieval results

    return response.points