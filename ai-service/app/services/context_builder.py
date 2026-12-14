import json

from dataclasses import dataclass

from app.services.retrieval_result_processor import (
    RetrievedChunk,
)

from app.services.tokenizer_service import (
    count_tokens,
)


DEFAULT_CONTEXT_TOKEN_BUDGET = 2048


@dataclass(frozen=True)
class ContextSource:
    source_id: str
    retrieved_chunk: RetrievedChunk


@dataclass
class BuiltContext:
    context_text: str

    sources: list[ContextSource]

    token_count: int
    token_budget: int

    skipped_duplicates: int
    skipped_budget: int


def build_source_record(
    source: ContextSource,
) -> dict:

    chunk = source.retrieved_chunk.chunk

    # Remove repeated source locators while
    # preserving their original order.

    locations = list(dict.fromkeys(
        (
            item.locator_type,
            item.locator_number,
        )
        for item in chunk.sources
    ))

    return {
        "source_id": source.source_id,
        "source_name": chunk.source_name,
        "file_type": chunk.file_type,
        "locations": [
            {
                "locator_type": locator_type,
                "locator_number": locator_number,
            }
            for locator_type, locator_number in locations
        ],
        "text": chunk.text,
    }


def serialize_context(
    records: list[dict],
) -> str:

    if not records:
        return ""

    return json.dumps(
        records,
        ensure_ascii=False,
        separators=(",", ":"),
    )


def build_context(
    results: list[RetrievedChunk],
    *,
    max_tokens: int = DEFAULT_CONTEXT_TOKEN_BUDGET,
) -> BuiltContext:

    # Step 1: Validate token budget

    if type(max_tokens) is not int or max_tokens <= 0:

        raise ValueError(
            "Context token budget must be a positive integer"
        )

    selected_sources = []
    context_records = []

    seen_point_ids = set()

    context_text = ""
    token_count = 0

    skipped_duplicates = 0
    skipped_budget = 0

    # Step 2: Process results in retrieval order

    for result in results:

        # Step 3: Deduplicate points

        if result.point_id in seen_point_ids:

            skipped_duplicates += 1
            continue

        seen_point_ids.add(result.point_id)

        # Step 4: Assign a request-local source ID

        source = ContextSource(
            source_id=f"S{len(selected_sources) + 1}",
            retrieved_chunk=result,
        )

        record = build_source_record(source)

        # Step 5: Calculate candidate context size

        candidate_records = [
            *context_records,
            record,
        ]

        candidate_text = serialize_context(
            candidate_records
        )

        candidate_tokens = count_tokens(
            candidate_text
        )

        # Step 6: Enforce token budget

        if candidate_tokens > max_tokens:

            skipped_budget += 1
            continue

        # Step 7: Accept the chunk

        selected_sources.append(source)
        context_records.append(record)

        context_text = candidate_text
        token_count = candidate_tokens

    # Step 8: Return context bundle

    return BuiltContext(
        context_text=context_text,
        sources=selected_sources,
        token_count=token_count,
        token_budget=max_tokens,
        skipped_duplicates=skipped_duplicates,
        skipped_budget=skipped_budget,
    )