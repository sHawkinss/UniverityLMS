from dataclasses import dataclass

from qdrant_client import models

from app.services.vector_store import (
    validate_id,
    make_scope_filter,
    count_material_chunks,
    delete_material_chunks,
)


@dataclass(frozen=True)
class ActiveMaterialVersion:
    course_id: str
    material_id: str
    index_version: str
    total_chunks: int

def prepare_version_activation(
    course_id: str,
    material_id: str,
    index_version: str,
    expected_chunks: int,
) -> ActiveMaterialVersion:

    validate_id(course_id, "course_id")
    validate_id(material_id, "material_id")
    validate_id(index_version, "index_version")

    if type(expected_chunks) is not int or expected_chunks <= 0:
        raise ValueError("Invalid expected chunk count")

    actual_chunks = count_material_chunks(
        course_id=course_id,
        material_id=material_id,
        index_version=index_version,
    )

    if actual_chunks != expected_chunks:
        raise RuntimeError(
            f"Version is not ready: "
            f"expected={expected_chunks}, "
            f"actual={actual_chunks}"
        )

    return ActiveMaterialVersion(
        course_id=course_id,
        material_id=material_id,
        index_version=index_version,
        total_chunks=actual_chunks,
    )
def make_active_versions_filter(
    course_id: str,
    active_versions: list[ActiveMaterialVersion],
) -> models.Filter:

    validate_id(course_id, "course_id")

    if not active_versions:
        raise ValueError("No active material versions")

    material_ids = set()
    conditions = []

    for version in active_versions:

        if version.course_id != course_id:
            raise ValueError("Cross-course version detected")

        if version.material_id in material_ids:
            raise ValueError(
                "Multiple active versions for one material"
            )

        material_ids.add(version.material_id)

        conditions.append(
            make_scope_filter(
                course_id=course_id,
                material_id=version.material_id,
                index_version=version.index_version,
            )
        )

    return models.Filter(
        should=conditions,
    )

def cleanup_retired_version(
    active_version: ActiveMaterialVersion,
    retired_index_version: str,
) -> int:

    validate_id(
        retired_index_version,
        "retired_index_version",
    )

    if retired_index_version == active_version.index_version:
        raise ValueError("Cannot delete active version")

    prepare_version_activation(
        course_id=active_version.course_id,
        material_id=active_version.material_id,
        index_version=active_version.index_version,
        expected_chunks=active_version.total_chunks,
    )

    return delete_material_chunks(
        course_id=active_version.course_id,
        material_id=active_version.material_id,
        index_version=retired_index_version,
    )