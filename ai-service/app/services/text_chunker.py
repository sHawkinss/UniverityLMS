from dataclasses import dataclass

from bisect import bisect_left, bisect_right

from app.services.document_parser import ParsedDocument

from collections.abc import Callable

from app.services.tokenizer_service import (
    get_tokenizer,
    count_tokens
)


@dataclass
class TextSpan:
    start: int
    end: int
    text: str


def split_text(
    text: str,
    chunk_size: int = 1200,
    chunk_overlap: int = 200
) -> list[TextSpan]:

    if chunk_size <= 0:
        raise ValueError("Chunk size must be positive.")

    if not 0 <= chunk_overlap < chunk_size:
        raise ValueError(
            "Chunk overlap must be smaller than chunk size."
        )

    if not text.strip():
        return []

    chunks = []
    start = 0

    while start < len(text):
        end = min(start + chunk_size, len(text))

        chunk_text = text[start:end]

        if chunk_text.strip():
            chunks.append(
                TextSpan(
                    start=start,
                    end=end,
                    text=chunk_text
                )
            )

        if end == len(text):
            break

        start = end - chunk_overlap

    return chunks

@dataclass
class SourceSpan:
    locator_type: str
    locator_number: int
    start: int
    end: int


@dataclass
class TextChunk:
    chunk_index: int
    source_name: str
    file_type: str
    text: str
    sources: list[SourceSpan]

def chunk_document(
    document: ParsedDocument,
    chunk_size: int = 1200,
    chunk_overlap: int = 200,
    *,
    splitter: Callable[
        [str, int, int],
        list[TextSpan]
    ] = split_text
) -> list[TextChunk]:

    if chunk_size <= 0 or not 0 <= chunk_overlap < chunk_size:
        raise ValueError("Invalid chunking parameters.")

    chunks = []

    if document.file_type == "docx":
        groups = [document.units]
    else:
        groups = [[unit] for unit in document.units]

    for group in groups:
        parts = []
        ranges = []
        offset = 0

        for unit in group:
            if not unit.text.strip():
                continue

            if parts:
                offset += 2

            start = offset
            parts.append(unit.text)
            offset += len(unit.text)

            ranges.append((start, offset, unit))

        if not parts:
            continue

        combined_text = "\n\n".join(parts)

        starts = [item[0] for item in ranges]
        ends = [item[1] for item in ranges]

        spans = splitter(
            combined_text,
            chunk_size,
            chunk_overlap
        )

        for span in spans:
            left = bisect_right(ends, span.start)
            right = bisect_left(starts, span.end)

            sources = []

            for unit_start, unit_end, unit in ranges[left:right]:
                sources.append(
                    SourceSpan(
                        locator_type=unit.locator_type,
                        locator_number=unit.locator_number,
                        start=max(span.start, unit_start) - unit_start,
                        end=min(span.end, unit_end) - unit_start
                    )
                )

            chunks.append(
                TextChunk(
                    chunk_index=len(chunks) + 1,
                    source_name=document.source_name,
                    file_type=document.file_type,
                    text=span.text,
                    sources=sources
                )
            )

    return chunks

def split_text_by_tokens(
    text: str,
    chunk_size: int = 256,
    chunk_overlap: int = 48
) -> list[TextSpan]:

    if chunk_size <= 0 or not 0 <= chunk_overlap < chunk_size:
        raise ValueError("Invalid chunking parameters.")

    if not text.strip():
        return []

    tokenizer = get_tokenizer()

    encoding = tokenizer(
        text,
        add_special_tokens=False,
        truncation=False,
        return_offsets_mapping=True,
        verbose=False
    )

    offsets = encoding["offset_mapping"]

    if not offsets:
        return []

    boundaries = [0]

    for _, end in offsets:
        boundaries.append(max(boundaries[-1], end))

    boundaries[-1] = len(text)

    chunks = []
    total_tokens = len(offsets)
    token_start = 0

    while token_start < total_tokens:
        token_end = min(
            token_start + chunk_size,
            total_tokens
        )

        start = boundaries[token_start]

        while token_end > token_start:
            end = boundaries[token_end]
            chunk_text = text[start:end]

            if count_tokens(chunk_text) <= chunk_size:
                break

            token_end -= 1

        if token_end == token_start:
            raise ValueError("Unable to fit text into token budget.")

        if chunk_text.strip():
            chunks.append(
                TextSpan(
                    start=start,
                    end=end,
                    text=chunk_text
                )
            )

        if token_end == total_tokens:
            break

        token_start = max(
            token_start + 1,
            token_end - chunk_overlap
        )

    return chunks