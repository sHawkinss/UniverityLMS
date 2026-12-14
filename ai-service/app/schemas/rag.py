from typing import Annotated, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

from app.schemas.grounded_answer import GroundedClaim

from app.services.retrieval_service import (
    DEFAULT_TOP_K,
    MAX_TOP_K,
)

from app.services.rag_pipeline import (
    DEFAULT_CONTEXT_BUDGET,
)


MAX_QUESTION_CHARS = 4000
MAX_ACTIVE_VERSIONS = 100
MAX_CONTEXT_TOKENS = 8192


Identifier = Annotated[
    str,
    StringConstraints(
        min_length=1,
        max_length=128,
    ),
]


# ========================================
# Request schemas
# ========================================


class ActiveVersionRequest(BaseModel):

    model_config = ConfigDict(
        extra="forbid",
        strict=True,
    )

    material_id: Identifier
    index_version: Identifier

    total_chunks: int = Field(gt=0)

    @field_validator(
        "material_id",
        "index_version",
    )
    @classmethod
    def validate_identifiers(cls, value: str) -> str:

        if not value.strip() or value != value.strip():
            raise ValueError("Invalid identifier")

        return value


class RAGAskRequest(BaseModel):

    model_config = ConfigDict(
        extra="forbid",
        strict=True,
    )

    question: str = Field(
        min_length=1,
        max_length=MAX_QUESTION_CHARS,
    )

    course_id: Identifier

    active_versions: list[ActiveVersionRequest] = Field(
        min_length=1,
        max_length=MAX_ACTIVE_VERSIONS,
    )

    top_k: int = Field(
        default=DEFAULT_TOP_K,
        ge=1,
        le=MAX_TOP_K,
    )

    max_context_tokens: int = Field(
        default=DEFAULT_CONTEXT_BUDGET,
        ge=1,
        le=MAX_CONTEXT_TOKENS,
    )

    @field_validator("question")
    @classmethod
    def validate_question(cls, value: str) -> str:

        value = value.strip()

        if not value:
            raise ValueError(
                "Question must not be empty"
            )

        return value

    @field_validator("course_id")
    @classmethod
    def validate_course_id(cls, value: str) -> str:

        if not value.strip() or value != value.strip():
            raise ValueError("Invalid course ID")

        return value

    @model_validator(mode="after")
    def validate_active_versions(self):

        material_ids = [
            version.material_id
            for version in self.active_versions
        ]

        if len(material_ids) != len(set(material_ids)):
            raise ValueError(
                "Multiple active versions for one material"
            )

        return self


# ========================================
# Response schemas
# ========================================


class AttributeResponse(BaseModel):

    model_config = ConfigDict(
        from_attributes=True,
    )


class SourceSpanResponse(AttributeResponse):

    locator_type: str
    locator_number: int
    start: int
    end: int


class CitationResponse(AttributeResponse):

    source_id: str
    point_id: str

    course_id: str
    material_id: str
    index_version: str

    source_name: str
    file_type: str
    chunk_index: int

    source_spans: list[SourceSpanResponse]


class RAGMetricsResponse(AttributeResponse):

    retrieval_time: float
    processing_time: float
    context_building_time: float
    generation_time: float
    total_time: float

    retrieved_count: int
    processed_count: int
    selected_count: int

    context_tokens: int
    context_budget: int

    citation_count: int

    # Optional Phase 4 Advanced RAG metrics (backward-compatible).
    query_embedding_time: float | None = None
    dense_retrieval_time: float | None = None
    sparse_retrieval_time: float | None = None
    fusion_time: float | None = None
    reranking_time: float | None = None

    dense_candidate_count: int | None = None
    sparse_candidate_count: int | None = None
    fused_candidate_count: int | None = None
    reranked_candidate_count: int | None = None
    rerank_selected_count: int | None = None


class GenerationMetadataResponse(AttributeResponse):

    model: str
    model_version: str | None

    finish_reason: str

    prompt_token_count: int | None
    output_token_count: int | None
    thinking_token_count: int | None
    total_token_count: int | None

    execution_time: float


class RAGAskResponse(BaseModel):

    status: Literal[
        "answered",
        "insufficient_context",
    ]

    answer: str | None
    reason: str | None

    claims: list[GroundedClaim]
    citations: list[CitationResponse]

    context_source_count: int

    retrieval_strategy: str

    metrics: RAGMetricsResponse

    generation: GenerationMetadataResponse | None