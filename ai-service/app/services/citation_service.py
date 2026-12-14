import re

from dataclasses import dataclass, replace

from app.services.context_builder import (
    BuiltContext,
)

from app.services.grounded_answer_service import (
    GroundedAnswerResult,
)

from app.services.text_chunker import (
    SourceSpan,
)


SOURCE_MARKER_PATTERN = re.compile(
    r"\[(S[0-9]+)\]"
)


class CitationError(RuntimeError):
    pass


@dataclass(frozen=True)
class ResolvedCitation:

    source_id: str
    point_id: str

    course_id: str
    material_id: str
    index_version: str

    chunk_index: int

    source_name: str
    file_type: str

    source_spans: list[SourceSpan]


def extract_source_ids(
    answer: str,
) -> list[str]:

    # Step 1: Validate the answer

    if not isinstance(answer, str) or not answer.strip():

        raise CitationError(
            "Answer must not be empty"
        )

    # Step 2: Extract source markers

    source_ids = SOURCE_MARKER_PATTERN.findall(
        answer
    )

    # Step 3: Deduplicate while preserving order

    unique_source_ids = list(
        dict.fromkeys(source_ids)
    )

    if not unique_source_ids:

        raise CitationError(
            "Answer contains no valid source markers"
        )

    return unique_source_ids


def resolve_source_ids(
    source_ids: list[str],
    context: BuiltContext,
) -> list[ResolvedCitation]:

    if not source_ids:

        raise CitationError(
            "No source IDs provided"
        )

    # Step 1: Build the source lookup table

    source_map = {}

    for source in context.sources:

        if source.source_id in source_map:

            raise CitationError(
                "Duplicate source ID in context"
            )

        source_map[source.source_id] = source

    citations = []
    seen = set()

    # Step 2: Resolve each cited source

    for source_id in source_ids:

        if (
            not isinstance(source_id, str)
            or source_id not in source_map
        ):

            raise CitationError(
                "Citation refers to an unknown source ID"
            )

        if source_id in seen:
            continue

        seen.add(source_id)

        context_source = source_map[source_id]

        retrieved = context_source.retrieved_chunk

        chunk = retrieved.chunk

        # Step 3: Construct trusted citation metadata

        citations.append(
            ResolvedCitation(
                source_id=source_id,
                point_id=retrieved.point_id,

                course_id=retrieved.course_id,
                material_id=retrieved.material_id,
                index_version=retrieved.index_version,

                chunk_index=chunk.chunk_index,

                source_name=chunk.source_name,
                file_type=chunk.file_type,

                source_spans=[
                    replace(span)
                    for span in chunk.sources
                ],
            )
        )

    return citations


def resolve_answer_citations(
    result: GroundedAnswerResult,
    context: BuiltContext,
) -> list[ResolvedCitation]:

    # Step 1: Validate context source count

    if result.context_source_count != len(context.sources):

        raise CitationError(
            "Answer and context source counts do not match"
        )

    # Step 2: Handle insufficient context

    if result.status == "insufficient_context":

        if result.answer is not None:

            raise CitationError(
                "Unexpected answer for insufficient context"
            )

        return []

    if result.status != "answered":

        raise CitationError(
            "Invalid answer status"
        )

    # Step 3: Extract cited source IDs

    source_ids = extract_source_ids(
        result.answer
    )

    # Step 4: Resolve citations

    return resolve_source_ids(
        source_ids=source_ids,
        context=context,
    )