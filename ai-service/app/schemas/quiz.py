import re
from typing import Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    field_validator,
    model_validator,
)

from app.schemas.rag import (
    MAX_ACTIVE_VERSIONS,
    ActiveVersionRequest,
    AttributeResponse,
    CitationResponse,
    GenerationMetadataResponse,
    Identifier,
)


MIN_QUIZ_QUESTIONS = 1
MAX_QUIZ_QUESTIONS = 20
MAX_TOPIC_CHARS = 500
MAX_QUESTION_TEXT_CHARS = 2000
MAX_OPTION_TEXT_CHARS = 1000
MAX_EXPLANATION_CHARS = 2000
MIN_QUIZ_CONTEXT_TOKENS = 512
MAX_QUIZ_CONTEXT_TOKENS = 16384

OPTION_ID_ORDER: tuple[str, ...] = ("A", "B", "C", "D")

OptionId = Literal["A", "B", "C", "D"]
QuizDifficultyRequest = Literal["easy", "medium", "hard", "mixed"]
QuizQuestionDifficulty = Literal["easy", "medium", "hard"]
QuizLanguage = Literal["en", "vi"]
QuizGenerationStatus = Literal["generated", "partial", "insufficient_context"]
QuizRetrievalMode = Literal["topic_rag", "representative_coverage"]

INLINE_CITATION_PATTERN = re.compile(r"\[\s*[sS][0-9]+\s*\]")
SOURCE_ID_PATTERN = re.compile(r"S[1-9][0-9]*")


def _normalize_option_comparison(text: str) -> str:
    return re.sub(r"\s+", " ", text.strip().lower())


# ========================================
# Gemini structured output schemas
# ========================================


class QuizQuestionOptionPayload(BaseModel):
    """
    One answer choice returned by Gemini for a single-answer
    multiple-choice question.
    """

    model_config = ConfigDict(
        extra="forbid",
        strict=True,
    )

    id: OptionId = Field(
        description="Option identifier: A, B, C, or D."
    )

    text: str = Field(
        min_length=1,
        max_length=MAX_OPTION_TEXT_CHARS,
        description=(
            "Answer choice text grounded in the course material, "
            "without inline citation markers."
        ),
    )

    @field_validator("text")
    @classmethod
    def validate_option_text(cls, value: str) -> str:
        value = value.strip()

        if not value:
            raise ValueError("Option text must not be empty")

        if INLINE_CITATION_PATTERN.search(value):
            raise ValueError(
                "Option text must not contain inline citations"
            )

        return value


class GeneratedQuizQuestionPayload(BaseModel):
    """
    One structured single-choice quiz question returned by Gemini.
    """

    model_config = ConfigDict(
        extra="forbid",
        strict=True,
    )

    question: str = Field(
        min_length=1,
        max_length=MAX_QUESTION_TEXT_CHARS,
        description=(
            "Clear, unambiguous question text grounded strictly in "
            "the supplied course sources, without inline citations."
        ),
    )

    options: list[QuizQuestionOptionPayload] = Field(
        min_length=4,
        max_length=4,
        description=(
            "Exactly four distinct answer options labeled A, B, C, and D."
        ),
    )

    correct_option_id: OptionId = Field(
        description=(
            "The single correct option identifier (A, B, C, or D)."
        )
    )

    explanation: str = Field(
        min_length=1,
        max_length=MAX_EXPLANATION_CHARS,
        description=(
            "Concise explanation grounded in the supplied sources "
            "explaining why the correct option is right, without inline citations."
        ),
    )

    difficulty: QuizQuestionDifficulty = Field(
        description="Question difficulty level: easy, medium, or hard."
    )

    source_ids: list[str] = Field(
        min_length=1,
        description=(
            "Source IDs from the supplied context supporting this question, "
            "correct answer, and explanation (e.g. ['S1', 'S2'])."
        ),
    )

    @field_validator("question")
    @classmethod
    def validate_question(cls, value: str) -> str:
        value = value.strip()

        if not value:
            raise ValueError("Question text must not be empty")

        if INLINE_CITATION_PATTERN.search(value):
            raise ValueError(
                "Question text must not contain inline citations"
            )

        return value

    @field_validator("explanation")
    @classmethod
    def validate_explanation(cls, value: str) -> str:
        value = value.strip()

        if not value:
            raise ValueError("Explanation must not be empty")

        if INLINE_CITATION_PATTERN.search(value):
            raise ValueError(
                "Explanation must not contain inline citations"
            )

        return value

    @field_validator("source_ids")
    @classmethod
    def validate_source_ids(cls, value: list[str]) -> list[str]:
        for source_id in value:
            if not SOURCE_ID_PATTERN.fullmatch(source_id):
                raise ValueError("Invalid source ID format")

        if len(value) != len(set(value)):
            raise ValueError("Duplicate source IDs within a question")

        return value

    @model_validator(mode="after")
    def validate_options_and_answer(self):
        option_ids = [opt.id for opt in self.options]

        if set(option_ids) != set(OPTION_ID_ORDER) or len(option_ids) != 4:
            raise ValueError(
                "Options must contain exactly four unique IDs: A, B, C, and D"
            )

        normalized_texts = [
            _normalize_option_comparison(opt.text)
            for opt in self.options
        ]

        if len(normalized_texts) != len(set(normalized_texts)):
            raise ValueError(
                "Answer options must be distinct"
            )

        if self.correct_option_id not in option_ids:
            raise ValueError(
                "correct_option_id must match one of the options"
            )

        # Normalize option order to A, B, C, D for deterministic downstream mapping.
        order_index = {opt_id: idx for idx, opt_id in enumerate(OPTION_ID_ORDER)}
        self.options = sorted(
            self.options,
            key=lambda opt: order_index[opt.id],
        )

        return self


class QuizGenerationModelPayload(BaseModel):
    """
    Structured JSON response returned by Gemini for one quiz generation batch.
    """

    model_config = ConfigDict(
        extra="forbid",
        strict=True,
    )

    status: Literal["generated", "insufficient_context"] = Field(
        description=(
            "Use 'generated' when grounded questions are produced, or "
            "'insufficient_context' when the supplied sources cannot support "
            "additional non-duplicate questions."
        )
    )

    insufficient_reason: str = Field(
        default="",
        max_length=500,
        description=(
            "Brief explanation when status is 'insufficient_context'; "
            "empty string when status is 'generated'."
        ),
    )

    questions: list[GeneratedQuizQuestionPayload] = Field(
        description=(
            "Generated grounded multiple-choice questions. Must be empty "
            "when status is 'insufficient_context'."
        )
    )

    @field_validator("insufficient_reason")
    @classmethod
    def normalize_reason(cls, value: str) -> str:
        return value.strip()

    @model_validator(mode="after")
    def validate_state(self):
        if self.status == "generated" and not self.questions:
            raise ValueError(
                "A generated response requires at least one question"
            )

        if self.status == "insufficient_context" and self.questions:
            raise ValueError(
                "An insufficient_context response must not contain questions"
            )

        return self


# ========================================
# Internal API Request schema
# ========================================


class QuizGenerateRequest(BaseModel):
    """
    Internal API request sent by Node.js backend to POST /internal/quiz/generate.
    """

    model_config = ConfigDict(
        extra="forbid",
        strict=True,
    )

    course_id: Identifier

    active_versions: list[ActiveVersionRequest] = Field(
        min_length=1,
        max_length=MAX_ACTIVE_VERSIONS,
    )

    selected_material_ids: list[Identifier] = Field(
        min_length=1,
        max_length=MAX_ACTIVE_VERSIONS,
    )

    num_questions: int = Field(
        ge=MIN_QUIZ_QUESTIONS,
        le=MAX_QUIZ_QUESTIONS,
    )

    difficulty: QuizDifficultyRequest = "medium"

    topic: str | None = Field(
        default=None,
        max_length=MAX_TOPIC_CHARS,
    )

    language: QuizLanguage = "en"

    max_context_tokens: int | None = Field(
        default=None,
        ge=MIN_QUIZ_CONTEXT_TOKENS,
        le=MAX_QUIZ_CONTEXT_TOKENS,
    )

    @field_validator("course_id")
    @classmethod
    def validate_course_id(cls, value: str) -> str:
        if not value.strip() or value != value.strip():
            raise ValueError("Invalid course ID")
        return value

    @field_validator("selected_material_ids")
    @classmethod
    def validate_selected_material_ids(cls, value: list[str]) -> list[str]:
        for item in value:
            if not item.strip() or item != item.strip():
                raise ValueError("Invalid selected material ID")

        if len(value) != len(set(value)):
            raise ValueError("Duplicate material IDs in selected_material_ids")

        return value

    @field_validator("topic")
    @classmethod
    def validate_topic(cls, value: str | None) -> str | None:
        if value is None:
            return None
        stripped = value.strip()
        return stripped if stripped else None

    @model_validator(mode="after")
    def validate_scope_alignment(self):
        active_material_ids = [
            version.material_id
            for version in self.active_versions
        ]

        if len(active_material_ids) != len(set(active_material_ids)):
            raise ValueError(
                "Multiple active versions for one material"
            )

        active_set = set(active_material_ids)
        unknown = [
            material_id
            for material_id in self.selected_material_ids
            if material_id not in active_set
        ]

        if unknown:
            raise ValueError(
                "selected_material_ids contains unauthorized or unindexed materials"
            )

        return self


# ========================================
# Internal API Response schemas
# ========================================


class QuizOptionResponse(AttributeResponse):
    id: OptionId
    text: str


class QuizQuestionResponse(AttributeResponse):
    question: str
    options: list[QuizOptionResponse]
    correct_option_id: OptionId
    explanation: str
    difficulty: QuizQuestionDifficulty
    source_ids: list[str]
    citations: list[CitationResponse]


class QuizGenerationMetricsResponse(AttributeResponse):
    retrieval_time: float
    processing_time: float
    context_building_time: float
    generation_time: float
    validation_time: float
    total_time: float

    retrieved_count: int
    processed_count: int
    selected_context_count: int

    context_tokens: int
    context_budget: int

    requested_question_count: int
    generated_question_count: int
    valid_question_count: int
    rejected_question_count: int
    duplicate_question_count: int

    batch_count: int
    retry_count: int
    citation_count: int


class QuizGenerateResponse(BaseModel):
    status: QuizGenerationStatus

    requested_count: int
    generated_count: int

    questions: list[QuizQuestionResponse]
    citations: list[CitationResponse]

    reason: str | None
    explanation: str | None

    context_source_count: int
    retrieval_mode: QuizRetrievalMode
    retrieval_strategy: str

    metrics: QuizGenerationMetricsResponse
    generation: GenerationMetadataResponse | None
