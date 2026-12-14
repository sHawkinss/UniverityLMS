import json
import os

from hashlib import sha256
from dataclasses import asdict
from pathlib import Path

from app.services.text_chunker import TextChunk
from app.services.tokenizer_service import MODEL_NAME

from app.services.embedding_service import (
    EMBEDDING_DIMENSION,
    MAX_LENGTH
)

from app.services.batch_embedding import (
    iter_embedding_batches
)


def save_json_atomic(path: Path, data):
    temp_path = path.with_suffix(path.suffix + ".tmp")

    with temp_path.open("w", encoding="utf-8") as file:
        json.dump(
            data,
            file,
            ensure_ascii=False,
            allow_nan=False
        )

        file.flush()
        os.fsync(file.fileno())

    temp_path.replace(path)


def run_checkpointed_embedding(
    chunks: list[TextChunk],
    output_dir: Path,
    group_size: int = 32,
    batch_size: int = 4,
    max_new_groups: int | None = None
) -> int:

    if group_size <= 0 or batch_size <= 0:
        raise ValueError("Invalid batch configuration.")

    if max_new_groups is not None and max_new_groups < 0:
        raise ValueError("Invalid group limit.")

    output_dir.mkdir(parents=True, exist_ok=True)

    serialized = json.dumps(
        [asdict(chunk) for chunk in chunks],
        ensure_ascii=False,
        sort_keys=True
    ).encode("utf-8")

    manifest = {
        "version": 1,
        "chunks_sha256": sha256(serialized).hexdigest(),
        "model_name": MODEL_NAME,
        "embedding_dimension": EMBEDDING_DIMENSION,
        "max_length": MAX_LENGTH,
        "group_size": group_size,
        "batch_size": batch_size,
        "total_chunks": len(chunks)
    }

    manifest_path = output_dir / "manifest.json"

    if manifest_path.exists():
        existing = json.loads(
            manifest_path.read_text(encoding="utf-8")
        )

        if existing != manifest:
            raise ValueError(
                "Checkpoint configuration mismatch."
            )

    else:
        if list(output_dir.glob("batch_*.json")):
            raise RuntimeError("Checkpoint manifest is missing.")

        save_json_atomic(manifest_path, manifest)

    completed = 0
    new_groups = 0

    for start in range(0, len(chunks), group_size):

        group = chunks[start:start + group_size]
        group_number = start // group_size + 1

        batch_path = output_dir / f"batch_{group_number:04d}.json"

        if batch_path.exists():
            records = json.loads(
                batch_path.read_text(encoding="utf-8")
            )

            expected_indices = [
                chunk.chunk_index for chunk in group
            ]

            actual_indices = [
                item["chunk_index"] for item in records
            ]

            if actual_indices != expected_indices:
                raise RuntimeError(
                    f"Invalid checkpoint: {batch_path}"
                )

            status = "RESUMED"

        else:
            if (
                max_new_groups is not None
                and new_groups >= max_new_groups
            ):
                break

            embedded = next(
                iter_embedding_batches(
                    group,
                    group_size=group_size,
                    batch_size=batch_size
                )
            )

            records = [
                {
                    **asdict(item.chunk),
                    **asdict(item.embedding)
                }
                for item in embedded
            ]

            save_json_atomic(batch_path, records)

            new_groups += 1
            status = "SAVED"

        completed += len(group)

        print(
            f"[{status}] Group {group_number}: "
            f"{completed}/{len(chunks)} chunks "
            f"({completed / len(chunks) * 100:.2f}%)",
            flush=True
        )

    return completed