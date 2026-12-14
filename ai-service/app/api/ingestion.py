import os
import re
import secrets
import logging

from pathlib import Path
from dataclasses import asdict
from tempfile import TemporaryDirectory
from threading import Lock
from typing import Annotated

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    HTTPException,
    UploadFile,
)

from fastapi.security import APIKeyHeader
from pydantic import BaseModel

from app.services.ingestion_service import (
    ingest_document,
    MaterialAlreadyIndexedError,
    IngestionRollbackError,
)

from app.services.vector_store import (
    validate_id,
    count_material_chunks,
    delete_material_chunks,
)


logger = logging.getLogger(__name__)

SUPPORTED_EXTENSIONS = {".pdf", ".docx", ".pptx"}

MAX_UPLOAD_BYTES = 50 * 1024 * 1024

READ_BUFFER_SIZE = 1024 * 1024

ingestion_lock = Lock()

api_key_header = APIKeyHeader(
    name="X-Internal-API-Key",
    auto_error=False,
)


def require_internal_api_key(
    api_key: Annotated[
        str | None,
        Depends(api_key_header),
    ],
) -> None:

    expected_key = os.getenv("AI_INTERNAL_API_KEY")

    if not expected_key:
        raise HTTPException(
            status_code=503,
            detail="Internal authentication not configured",
        )

    if not api_key or not secrets.compare_digest(
        api_key.encode("utf-8"),
        expected_key.encode("utf-8"),
    ):
        raise HTTPException(
            status_code=401,
            detail="Invalid internal API key",
        )


router = APIRouter(
    prefix="/internal",
    tags=["Internal Ingestion"],
    dependencies=[
        Depends(require_internal_api_key)
    ],
)

class IngestionResponse(BaseModel):
    course_id: str
    material_id: str
    index_version: str

    source_name: str
    file_type: str

    total_units: int
    total_chunks: int
    stored_chunks: int

    execution_time: float

def validate_filename(filename: str | None) -> str:

    if (
        not filename
        or len(filename) > 180
        or filename.endswith((" ", "."))
        or re.search(
            r'[<>:"/\\|?*\x00-\x1f]',
            filename,
        )
    ):
        raise HTTPException(
            status_code=422,
            detail="Invalid filename",
        )

    is_reserved = getattr(
        os.path,
        "isreserved",
        lambda name: False,
    )

    if is_reserved(filename):
        raise HTTPException(
            status_code=422,
            detail="Reserved filename",
        )

    extension = Path(filename).suffix.lower()

    if extension not in SUPPORTED_EXTENSIONS:
        raise HTTPException(
            status_code=415,
            detail="Unsupported document type",
        )

    return filename

def save_uploaded_file(
    file: UploadFile,
    destination: Path,
) -> None:

    total_bytes = 0

    with destination.open("wb") as output:

        while True:

            data = file.file.read(READ_BUFFER_SIZE)

            if not data:
                break

            total_bytes += len(data)

            if total_bytes > MAX_UPLOAD_BYTES:
                raise HTTPException(
                    status_code=413,
                    detail="File exceeds maximum upload size",
                )

            output.write(data)

    if total_bytes == 0:
        raise HTTPException(
            status_code=422,
            detail="Uploaded file is empty",
        )

@router.post(
    "/ingestion",
    response_model=IngestionResponse,
    status_code=201,
)
def ingest_material(
    file: Annotated[UploadFile, File()],
    course_id: Annotated[str, Form()],
    material_id: Annotated[str, Form()],
    index_version: Annotated[str, Form()],
) -> IngestionResponse:

    filename = validate_filename(file.filename)

    try:

        validate_id(course_id, "course_id")
        validate_id(material_id, "material_id")
        validate_id(index_version, "index_version")

    except ValueError:

        raise HTTPException(
            status_code=422,
            detail="Invalid ingestion identifiers",
        )

    if not ingestion_lock.acquire(blocking=False):

        raise HTTPException(
            status_code=503,
            detail="Ingestion service is busy",
            headers={"Retry-After": "5"},
        )

    try:

        with TemporaryDirectory(
            prefix="lms_ingestion_"
        ) as temp_dir:

            file_path = Path(temp_dir) / filename

            save_uploaded_file(
                file=file,
                destination=file_path,
            )

            result = ingest_document(
                file_path=file_path,
                course_id=course_id,
                material_id=material_id,
                index_version=index_version,
            )

            return IngestionResponse(
                **asdict(result)
            )

    except HTTPException:
        raise

    except MaterialAlreadyIndexedError:

        raise HTTPException(
            status_code=409,
            detail="Material version already indexed",
        )

    except IngestionRollbackError:

        logger.exception(
            "Ingestion rollback failed"
        )

        raise HTTPException(
            status_code=500,
            detail="Ingestion failed; cleanup required",
        )

    except ValueError:

        logger.exception(
            "Document processing rejected"
        )

        raise HTTPException(
            status_code=422,
            detail="Document could not be processed",
        )

    except Exception:

        logger.exception("Document ingestion failed")

        raise HTTPException(
            status_code=500,
            detail="Document ingestion failed",
        )

    finally:

        ingestion_lock.release()

@router.post(
    "/ingestion",
    response_model=IngestionResponse,
    status_code=201,
)
def ingest_material(
    file: Annotated[UploadFile, File()],
    course_id: Annotated[str, Form()],
    material_id: Annotated[str, Form()],
    index_version: Annotated[str, Form()],
) -> IngestionResponse:

    filename = validate_filename(file.filename)

    try:

        validate_id(course_id, "course_id")
        validate_id(material_id, "material_id")
        validate_id(index_version, "index_version")

    except ValueError:

        raise HTTPException(
            status_code=422,
            detail="Invalid ingestion identifiers",
        )

    if not ingestion_lock.acquire(blocking=False):

        raise HTTPException(
            status_code=503,
            detail="Ingestion service is busy",
            headers={"Retry-After": "5"},
        )

    try:

        with TemporaryDirectory(
            prefix="lms_ingestion_"
        ) as temp_dir:

            file_path = Path(temp_dir) / filename

            save_uploaded_file(
                file=file,
                destination=file_path,
            )

            result = ingest_document(
                file_path=file_path,
                course_id=course_id,
                material_id=material_id,
                index_version=index_version,
            )

            return IngestionResponse(
                **asdict(result)
            )

    except HTTPException:
        raise

    except MaterialAlreadyIndexedError:

        raise HTTPException(
            status_code=409,
            detail="Material version already indexed",
        )

    except IngestionRollbackError:

        logger.exception(
            "Ingestion rollback failed"
        )

        raise HTTPException(
            status_code=500,
            detail="Ingestion failed; cleanup required",
        )

    except ValueError:

        logger.exception(
            "Document processing rejected"
        )

        raise HTTPException(
            status_code=422,
            detail="Document could not be processed",
        )

    except Exception:

        logger.exception("Document ingestion failed")

        raise HTTPException(
            status_code=500,
            detail="Document ingestion failed",
        )

    finally:

        ingestion_lock.release()

class MaterialStatusResponse(BaseModel):
    course_id: str
    material_id: str
    index_version: str
    stored_chunks: int
    has_points: bool


class MaterialDeletionResponse(BaseModel):
    course_id: str
    material_id: str
    index_version: str | None
    deleted_chunks: int

@router.get(
    "/materials/{course_id}/{material_id}/versions/{index_version}",
    response_model=MaterialStatusResponse,
)
def get_material_status(
    course_id: str,
    material_id: str,
    index_version: str,
) -> MaterialStatusResponse:

    try:

        count = count_material_chunks(
            course_id=course_id,
            material_id=material_id,
            index_version=index_version,
        )

        return MaterialStatusResponse(
            course_id=course_id,
            material_id=material_id,
            index_version=index_version,
            stored_chunks=count,
            has_points=count > 0,
        )

    except ValueError:

        raise HTTPException(
            status_code=422,
            detail="Invalid material identifiers",
        )

    except Exception:

        logger.exception("Material status check failed")

        raise HTTPException(
            status_code=500,
            detail="Could not check material status",
        )

def delete_material_scope(
    course_id: str,
    material_id: str,
    index_version: str | None,
) -> MaterialDeletionResponse:

    if not ingestion_lock.acquire(blocking=False):

        raise HTTPException(
            status_code=503,
            detail="Ingestion service is busy",
            headers={"Retry-After": "5"},
        )

    try:

        deleted_count = delete_material_chunks(
            course_id=course_id,
            material_id=material_id,
            index_version=index_version,
        )

        return MaterialDeletionResponse(
            course_id=course_id,
            material_id=material_id,
            index_version=index_version,
            deleted_chunks=deleted_count,
        )

    except ValueError:

        raise HTTPException(
            status_code=422,
            detail="Invalid material identifiers",
        )

    except Exception:

        logger.exception("Material deletion failed")

        raise HTTPException(
            status_code=500,
            detail="Could not delete material data",
        )

    finally:

        ingestion_lock.release()

@router.delete(
    "/materials/{course_id}/{material_id}/versions/{index_version}",
    response_model=MaterialDeletionResponse,
)
def delete_material_version(
    course_id: str,
    material_id: str,
    index_version: str,
) -> MaterialDeletionResponse:

    return delete_material_scope(
        course_id=course_id,
        material_id=material_id,
        index_version=index_version,
    )

@router.delete(
    "/materials/{course_id}/{material_id}",
    response_model=MaterialDeletionResponse,
)
def delete_material(
    course_id: str,
    material_id: str,
) -> MaterialDeletionResponse:

    return delete_material_scope(
        course_id=course_id,
        material_id=material_id,
        index_version=None,
    )