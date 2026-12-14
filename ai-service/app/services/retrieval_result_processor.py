from dataclasses import dataclass
from math import isfinite

from qdrant_client import models

from app.services.text_chunker import (
    TextChunk,
    SourceSpan,
)

from app.services.vector_store import (
    DEFAULT_INDEX_VERSION,
)

from app.services.active_version_service import (
    ActiveMaterialVersion,
    make_active_versions_filter,
)


LOCATOR_TYPES = {
    "pdf": "page",
    "pptx": "slide",
    "docx": "block",
}


class RetrievalResultError(RuntimeError):
    pass


@dataclass(frozen=True)
class RetrievedChunk:
    rank: int
    point_id: str
    score: float

    course_id: str
    material_id: str
    index_version: str

    chunk: TextChunk


def require_text(
    payload: dict,
    field: str,
) -> str:

    value = payload.get(field)

    if not isinstance(value, str) or not value.strip():
        raise RetrievalResultError(
            f"Invalid or missing field: {field}"
        )

    return value


def require_integer(
    payload: dict,
    field: str,
    minimum: int = 0,
) -> int:

    value = payload.get(field)

    if type(value) is not int or value < minimum:
        raise RetrievalResultError(
            f"Invalid integer field: {field}"
        )

    return value


def parse_sources(
    raw_sources,
    file_type: str,
) -> list[SourceSpan]:

    if not isinstance(raw_sources, list) or not raw_sources:
        raise RetrievalResultError(
            "Missing source metadata"
        )

    expected_locator = LOCATOR_TYPES[file_type]

    sources = []

    for raw_source in raw_sources:

        if not isinstance(raw_source, dict):
            raise RetrievalResultError(
                "Invalid source metadata"
            )

        locator_type = require_text(
            raw_source,
            "locator_type",
        )

        if locator_type != expected_locator:
            raise RetrievalResultError(
                "Source locator does not match file type"
            )

        locator_number = require_integer(
            raw_source,
            "locator_number",
            minimum=1,
        )

        start = require_integer(
            raw_source,
            "start",
        )

        end = require_integer(
            raw_source,
            "end",
        )

        if end <= start:
            raise RetrievalResultError(
                "Invalid source span"
            )

        sources.append(
            SourceSpan(
                locator_type=locator_type,
                locator_number=locator_number,
                start=start,
                end=end,
            )
        )

    return sources


def process_retrieval_results(
    points: list[models.ScoredPoint],
    course_id: str,
    active_versions: list[ActiveMaterialVersion],
) -> list[RetrievedChunk]:

    # Step 1: Revalidate authorized retrieval scope

    make_active_versions_filter(
        course_id=course_id,
        active_versions=active_versions,
    )

    allowed_versions = {
        (version.material_id, version.index_version)
        for version in active_versions
    }

    results = []

    # Step 2: Process each retrieved point

    for rank, point in enumerate(points, start=1):

        payload = point.payload

        if not isinstance(payload, dict):

            raise RetrievalResultError(
                "Retrieved point has no valid payload"
            )

        # Step 3: Verify retrieval scope

        stored_course_id = require_text(
            payload,
            "course_id",
        )

        material_id = require_text(
            payload,
            "material_id",
        )

        index_version = payload.get(
            "index_version",
            DEFAULT_INDEX_VERSION,
        )

        if (
            stored_course_id != course_id
            or not isinstance(index_version, str)
            or (material_id, index_version)
            not in allowed_versions
        ):

            raise RetrievalResultError(
                "Retrieved point is outside authorized scope"
            )

        # Step 4: Validate score

        if not isfinite(point.score):

            raise RetrievalResultError(
                "Invalid retrieval score"
            )

        # Step 5: Reconstruct chunk data

        file_type = require_text(
            payload,
            "file_type",
        )

        if file_type not in LOCATOR_TYPES:

            raise RetrievalResultError(
                "Unsupported retrieved file type"
            )

        sources = parse_sources(
            payload.get("sources"),
            file_type,
        )

        chunk = TextChunk(
            chunk_index=require_integer(
                payload,
                "chunk_index",
            ),
            source_name=require_text(
                payload,
                "source_name",
            ),
            file_type=file_type,
            text=require_text(
                payload,
                "text",
            ),
            sources=sources,
        )

        # Step 6: Build normalized retrieval result

        results.append(
            RetrievedChunk(
                rank=rank,
                point_id=str(point.id),
                score=point.score,
                course_id=stored_course_id,
                material_id=material_id,
                index_version=index_version,
                chunk=chunk,
            )
        )

    return results