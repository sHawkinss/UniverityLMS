import time

from pathlib import Path
from dataclasses import dataclass

from app.services.document_parser import parse_document

from app.services.text_chunker import (
    chunk_document,
    split_text_by_tokens,
)

from app.services.batch_embedding import (
    iter_embedding_batches,
)

from app.services.vector_store import (
    DEFAULT_INDEX_VERSION,
    validate_id,
    ensure_collection,
    upsert_embedded_chunks,
    count_material_chunks,
    delete_material_chunks,
)



CHUNK_SIZE = 256
CHUNK_OVERLAP = 48

GROUP_SIZE = 32
BATCH_SIZE = 4


class MaterialAlreadyIndexedError(RuntimeError):
    pass

class IngestionRollbackError(RuntimeError):

    def __init__(
        self,
        ingestion_error: Exception,
        rollback_error: Exception,
    ):
        super().__init__(
            "Ingestion failed and rollback could not be confirmed"
        )

        self.ingestion_error = ingestion_error
        self.rollback_error = rollback_error

@dataclass
class IngestionResult:
    course_id: str
    material_id: str
    index_version: str

    source_name: str
    file_type: str

    total_units: int
    total_chunks: int
    stored_chunks: int

    execution_time: float

def ingest_document(
    file_path: str | Path,
    course_id: str,
    material_id: str,
    *,
    index_version: str = DEFAULT_INDEX_VERSION,
) -> IngestionResult:

    start_time = time.perf_counter()

    # Step 1: Validate input

    validate_id(course_id, "course_id")
    validate_id(material_id, "material_id")
    validate_id(index_version, "index_version")

    path = Path(file_path)

    if not path.is_file():
        raise FileNotFoundError(
            f"Document not found: {path}"
        )

    # Step 2: Check target version

    ensure_collection()

    existing_count = count_material_chunks(
        course_id=course_id,
        material_id=material_id,
        index_version=index_version,
    )

    if existing_count > 0:
        raise MaterialAlreadyIndexedError(
            f"Version {index_version} already contains "
            f"{existing_count} indexed chunks"
        )

    # Step 3: Document parsing

    document = parse_document(str(path))

    # Step 4: Token-based chunking

    chunks = chunk_document(
        document,
        chunk_size=CHUNK_SIZE,
        chunk_overlap=CHUNK_OVERLAP,
        splitter=split_text_by_tokens,
    )

    if not chunks:
        raise ValueError(
            "No valid chunks extracted from document"
        )

    # Step 5: Versioned embedding and storage

    processed_chunks = 0
    write_attempted = False

    try:

        for embedded_batch in iter_embedding_batches(
            chunks,
            group_size=GROUP_SIZE,
            batch_size=BATCH_SIZE,
        ):

            write_attempted = True

            stored_count = upsert_embedded_chunks(
                embedded_chunks=embedded_batch,
                course_id=course_id,
                material_id=material_id,
                index_version=index_version,
            )

            processed_chunks += stored_count

        # Step 6: Verify target version

        stored_chunks = count_material_chunks(
            course_id=course_id,
            material_id=material_id,
            index_version=index_version,
        )

        if (
            processed_chunks != len(chunks)
            or stored_chunks != len(chunks)
        ):
            raise RuntimeError(
                "Ingestion verification failed: "
                f"version={index_version}, "
                f"expected={len(chunks)}, "
                f"processed={processed_chunks}, "
                f"stored={stored_chunks}"
            )

    except Exception as ingestion_error:

        if write_attempted:

            try:

                delete_material_chunks(
                    course_id=course_id,
                    material_id=material_id,
                    index_version=index_version,
                )

            except Exception as rollback_error:

                raise IngestionRollbackError(
                    ingestion_error=ingestion_error,
                    rollback_error=rollback_error,
                ) from rollback_error

        raise

    elapsed_time = time.perf_counter() - start_time

    return IngestionResult(
        course_id=course_id,
        material_id=material_id,
        index_version=index_version,
        source_name=document.source_name,
        file_type=document.file_type,
        total_units=len(document.units),
        total_chunks=len(chunks),
        stored_chunks=stored_chunks,
        execution_time=elapsed_time,
    )