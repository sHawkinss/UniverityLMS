import os

from functools import lru_cache
from qdrant_client import QdrantClient

from qdrant_client import models

from app.services.embedding_service import EMBEDDING_DIMENSION

import json

from dataclasses import asdict
from math import isfinite
from uuid import NAMESPACE_URL, uuid5

from app.services.batch_embedding import EmbeddedChunk



QDRANT_URL = os.getenv(
    "QDRANT_URL",
    "http://127.0.0.1:6333"
)
QDRANT_API_KEY = os.getenv("QDRANT_API_KEY") or None


@lru_cache(maxsize=1)
def get_qdrant_client() -> QdrantClient:
    url = os.getenv("QDRANT_URL", QDRANT_URL)
    api_key = os.getenv("QDRANT_API_KEY") or QDRANT_API_KEY or None
    return QdrantClient(
        url=url,
        api_key=api_key,
        timeout=30
    )

COLLECTION_NAME = "lms_course_chunks_v1"

DENSE_VECTOR_NAME = "dense"
SPARSE_VECTOR_NAME = "sparse"
DEFAULT_INDEX_VERSION = "v1"


def ensure_collection():
    client = get_qdrant_client()

    if not client.collection_exists(COLLECTION_NAME):

        client.create_collection(
            collection_name=COLLECTION_NAME,

            vectors_config={
                DENSE_VECTOR_NAME: models.VectorParams(
                    size=EMBEDDING_DIMENSION,
                    distance=models.Distance.COSINE
                )
            },

            sparse_vectors_config={
                SPARSE_VECTOR_NAME: models.SparseVectorParams()
            }
        )

    info = client.get_collection(COLLECTION_NAME)

    dense_config = info.config.params.vectors
    sparse_config = info.config.params.sparse_vectors or {}

    if (
        not isinstance(dense_config, dict)
        or DENSE_VECTOR_NAME not in dense_config
        or dense_config[DENSE_VECTOR_NAME].size
        != EMBEDDING_DIMENSION
        or dense_config[DENSE_VECTOR_NAME].distance
        != models.Distance.COSINE
        or SPARSE_VECTOR_NAME not in sparse_config
    ):
        raise RuntimeError("Collection schema mismatch.")

    for field_name in ["course_id", "material_id", "index_version"]:

        existing = info.payload_schema.get(field_name)

        if existing is None:
            client.create_payload_index(
                collection_name=COLLECTION_NAME,
                field_name=field_name,
                field_schema=models.PayloadSchemaType.KEYWORD,
                wait=True
            )

        elif existing.data_type != models.PayloadSchemaType.KEYWORD:
            raise RuntimeError(
                f"Invalid payload index: {field_name}"
            )

    return client.get_collection(COLLECTION_NAME)

def validate_id(value: str, field_name: str) -> None:
    if (
        not isinstance(value, str)
        or not value.strip()
        or value != value.strip()
    ):
        raise ValueError(f"Invalid {field_name}")


def make_scope_filter(
    course_id: str,
    material_id: str | None = None,
    *,
    index_version: str | None = None,
) -> models.Filter:

    validate_id(course_id, "course_id")

    conditions = [
        models.FieldCondition(
            key="course_id",
            match=models.MatchValue(value=course_id),
        )
    ]

    if material_id is not None:

        validate_id(material_id, "material_id")

        conditions.append(
            models.FieldCondition(
                key="material_id",
                match=models.MatchValue(value=material_id),
            )
        )

    if index_version is not None:

        validate_id(material_id, "material_id")
        validate_id(index_version, "index_version")

        version_condition = models.FieldCondition(
            key="index_version",
            match=models.MatchValue(value=index_version),
        )

        if index_version == DEFAULT_INDEX_VERSION:

            conditions.append(
                models.Filter(
                    should=[
                        version_condition,
                        models.IsEmptyCondition(
                            is_empty=models.PayloadField(
                                key="index_version"
                            )
                        ),
                    ]
                )
            )

        else:

            conditions.append(version_condition)

    return models.Filter(must=conditions)

def generate_point_id(
    course_id: str,
    material_id: str,
    chunk_index: int,
    *,
    index_version: str = DEFAULT_INDEX_VERSION,
) -> str:

    validate_id(course_id, "course_id")
    validate_id(material_id, "material_id")
    validate_id(index_version, "index_version")

    parts = [
        "university-lms",
        course_id,
        material_id,
        chunk_index,
    ]

    if index_version != DEFAULT_INDEX_VERSION:
        parts.append(index_version)

    identifier = json.dumps(
        parts,
        separators=(",", ":"),
    )

    return str(uuid5(NAMESPACE_URL, identifier))

def build_point(
    embedded: EmbeddedChunk,
    course_id: str,
    material_id: str,
    *,
    index_version: str = DEFAULT_INDEX_VERSION,
) -> models.PointStruct:

    chunk = embedded.chunk
    embedding = embedded.embedding

    point_id = generate_point_id(
        course_id=course_id,
        material_id=material_id,
        chunk_index=chunk.chunk_index,
        index_version=index_version,
    )

    dense = embedding.dense_vector
    sparse = embedding.sparse_vector

    if len(dense) != EMBEDDING_DIMENSION:
        raise ValueError("Invalid dense vector dimension")

    if not all(isfinite(value) for value in dense):
        raise ValueError("Invalid dense vector values")

    if len(sparse.indices) != len(sparse.values):
        raise ValueError("Invalid sparse vector length")

    if sparse.indices != sorted(set(sparse.indices)):
        raise ValueError("Invalid sparse vector indices")

    if any(index < 0 for index in sparse.indices):
        raise ValueError("Negative sparse vector index")

    if not all(
        isfinite(value) and value > 0
        for value in sparse.values
    ):
        raise ValueError("Invalid sparse vector values")

    if not chunk.text.strip() or not chunk.sources:
        raise ValueError("Missing chunk text or sources")

    vectors = {
        DENSE_VECTOR_NAME: dense,
    }

    if sparse.indices:
        vectors[SPARSE_VECTOR_NAME] = models.SparseVector(
            indices=sparse.indices,
            values=sparse.values,
        )

    payload = {
        **asdict(chunk),
        "course_id": course_id,
        "material_id": material_id,
        "index_version": index_version,
    }

    return models.PointStruct(
        id=point_id,
        vector=vectors,
        payload=payload,
    )
def upsert_embedded_chunks(
    embedded_chunks: list[EmbeddedChunk],
    course_id: str,
    material_id: str,
    *,
    index_version: str = DEFAULT_INDEX_VERSION,
) -> int:

    validate_id(course_id, "course_id")
    validate_id(material_id, "material_id")
    validate_id(index_version, "index_version")

    points = [
        build_point(
            embedded=embedded,
            course_id=course_id,
            material_id=material_id,
            index_version=index_version,
        )
        for embedded in embedded_chunks
    ]

    if not points:
        return 0

    client = get_qdrant_client()

    client.upsert(
        collection_name=COLLECTION_NAME,
        points=points,
        wait=True,
    )

    return len(points)

def count_material_chunks(
    course_id: str,
    material_id: str,
    *,
    index_version: str | None = None,
) -> int:

    validate_id(material_id, "material_id")

    client = get_qdrant_client()

    result = client.count(
        collection_name=COLLECTION_NAME,
        count_filter=make_scope_filter(
            course_id=course_id,
            material_id=material_id,
            index_version=index_version,
        ),
        exact=True,
    )
    
    return result.count

def delete_material_chunks(
    course_id: str,
    material_id: str,
    *,
    index_version: str | None = None,
) -> int:

    validate_id(course_id, "course_id")
    validate_id(material_id, "material_id")

    client = get_qdrant_client()

    scope_filter = make_scope_filter(
        course_id=course_id,
        material_id=material_id,
        index_version=index_version,
    )

    before_count = count_material_chunks(
        course_id=course_id,
        material_id=material_id,
        index_version=index_version,
    )

    if before_count == 0:
        return 0

    client.delete(
        collection_name=COLLECTION_NAME,
        points_selector=models.FilterSelector(
            filter=scope_filter,
        ),
        wait=True,
    )

    after_count = count_material_chunks(
        course_id=course_id,
        material_id=material_id,
        index_version=index_version,
    )

    if after_count != 0:
        raise RuntimeError(
            f"Material deletion failed: "
            f"{after_count} points remaining"
        )

    return before_count