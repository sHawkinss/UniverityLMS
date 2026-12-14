import re
import unicodedata
from dataclasses import dataclass
from difflib import SequenceMatcher

from app.schemas.quiz import (
    INLINE_CITATION_PATTERN,
    MAX_EXPLANATION_CHARS,
    MAX_OPTION_TEXT_CHARS,
    MAX_QUESTION_TEXT_CHARS,
    OPTION_ID_ORDER,
    GeneratedQuizQuestionPayload,
    QuizDifficultyRequest,
    QuizQuestionDifficulty,
    QuizQuestionOptionPayload,
)

from app.services.active_version_service import ActiveMaterialVersion
from app.services.citation_service import (
    CitationError,
    ResolvedCitation,
    resolve_source_ids,
)
from app.services.context_builder import BuiltContext


MIN_QUESTION_TEXT_LEN = 8
MIN_EXPLANATION_LEN = 8

STEM_SEQUENCE_SIMILARITY_THRESHOLD = 0.85
STEM_TOKEN_JACCARD_THRESHOLD = 0.78
SAME_ANSWER_STEM_JACCARD_THRESHOLD = 0.62

PLACEHOLDER_PATTERNS = (
    re.compile(r"\blorem\s+ipsum\b", re.IGNORECASE),
    re.compile(r"\bplaceholder\b", re.IGNORECASE),
    re.compile(r"\btbd\b", re.IGNORECASE),
)

VALID_DIFFICULTIES: frozenset[str] = frozenset({"easy", "medium", "hard"})

# Minimal stop-words (English + Vietnamese) excluded from Jaccard overlap checks.
STOP_WORDS: frozenset[str] = frozenset({
    "a", "an", "and", "are", "as", "at", "be", "by", "do", "does",
    "following", "for", "from", "in", "is", "it", "of", "on", "or",
    "statement", "that", "the", "to", "true", "what", "which", "with",
    "các", "của", "cho", "có", "được", "không", "là", "một", "nào",
    "sau", "đây", "trong", "và", "về", "với",
})


@dataclass(frozen=True)
class ValidatedQuizQuestion:
    """
    A single quiz question that passed schema, quality, duplicate,
    and citation scope validation.
    """

    question: str
    options: list[QuizQuestionOptionPayload]
    correct_option_id: str
    explanation: str
    difficulty: QuizQuestionDifficulty
    source_ids: list[str]
    citations: list[ResolvedCitation]


@dataclass(frozen=True)
class QuizBatchValidationResult:
    """
    Deterministic validation summary for a batch of generated questions.
    """

    accepted: list[ValidatedQuizQuestion]
    rejected_count: int
    duplicate_count: int
    rejection_reasons: list[str]


def normalize_text_for_comparison(text: str) -> str:
    """
    Normalize text for deterministic duplicate and option-uniqueness checks
    while preserving Unicode letters (including Vietnamese diacritics).
    """

    normalized = unicodedata.normalize("NFKC", text).lower()
    cleaned = re.sub(r"[^\w\s]", " ", normalized)
    return re.sub(r"\s+", " ", cleaned).strip()


def _content_tokens(normalized_text: str) -> set[str]:
    tokens = {
        token
        for token in normalized_text.split()
        if len(token) > 1 and token not in STOP_WORDS
    }
    if tokens:
        return tokens
    return set(normalized_text.split())


def _token_jaccard(tokens_a: set[str], tokens_b: set[str]) -> float:
    if not tokens_a or not tokens_b:
        return 0.0
    union = tokens_a | tokens_b
    if not union:
        return 0.0
    return len(tokens_a & tokens_b) / len(union)


def _correct_option_text(
    options: list[QuizQuestionOptionPayload],
    correct_option_id: str,
) -> str:
    for opt in options:
        if opt.id == correct_option_id:
            return opt.text
    return ""


def is_duplicate_question(
    candidate_question: str,
    candidate_correct_text: str,
    existing_questions: list[ValidatedQuizQuestion],
) -> bool:
    """
    Detect exact duplicates and near-identical paraphrased questions
    using normalized stem comparison, SequenceMatcher ratio, and
    content-token Jaccard similarity.
    """

    cand_norm = normalize_text_for_comparison(candidate_question)
    if not cand_norm:
        return True

    cand_tokens = _content_tokens(cand_norm)
    cand_answer_norm = normalize_text_for_comparison(candidate_correct_text)

    for existing in existing_questions:
        exist_norm = normalize_text_for_comparison(existing.question)

        if cand_norm == exist_norm:
            return True

        seq_ratio = SequenceMatcher(None, cand_norm, exist_norm).ratio()
        if seq_ratio >= STEM_SEQUENCE_SIMILARITY_THRESHOLD:
            return True

        exist_tokens = _content_tokens(exist_norm)
        jaccard = _token_jaccard(cand_tokens, exist_tokens)

        if (
            min(len(cand_tokens), len(exist_tokens)) >= 4
            and jaccard >= STEM_TOKEN_JACCARD_THRESHOLD
        ):
            return True

        exist_answer_norm = normalize_text_for_comparison(
            _correct_option_text(existing.options, existing.correct_option_id)
        )
        if (
            cand_answer_norm
            and exist_answer_norm
            and cand_answer_norm == exist_answer_norm
            and min(len(cand_tokens), len(exist_tokens)) >= 3
            and jaccard >= SAME_ANSWER_STEM_JACCARD_THRESHOLD
        ):
            return True

    return False


def _has_placeholder(text: str) -> bool:
    return any(pattern.search(text) for pattern in PLACEHOLDER_PATTERNS)


def _validate_single_question(
    candidate: GeneratedQuizQuestionPayload,
    *,
    requested_difficulty: QuizDifficultyRequest,
    context: BuiltContext,
    course_id: str,
    allowed_versions: set[tuple[str, str]],
) -> tuple[ValidatedQuizQuestion | None, str | None]:
    """
    Validate one generated quiz question's content, options, answer key,
    difficulty, explanation, and citations against the authorized context.
    """

    question_text = candidate.question.strip()
    if (
        len(question_text) < MIN_QUESTION_TEXT_LEN
        or len(question_text) > MAX_QUESTION_TEXT_CHARS
        or INLINE_CITATION_PATTERN.search(question_text)
        or _has_placeholder(question_text)
    ):
        return None, "invalid_question_text"

    explanation_text = candidate.explanation.strip()
    if (
        len(explanation_text) < MIN_EXPLANATION_LEN
        or len(explanation_text) > MAX_EXPLANATION_CHARS
        or INLINE_CITATION_PATTERN.search(explanation_text)
        or _has_placeholder(explanation_text)
    ):
        return None, "invalid_explanation"

    if candidate.difficulty not in VALID_DIFFICULTIES:
        return None, "invalid_difficulty"

    if (
        requested_difficulty != "mixed"
        and candidate.difficulty != requested_difficulty
    ):
        return None, "difficulty_mismatch"

    if len(candidate.options) != 4:
        return None, "invalid_option_count"

    option_by_id: dict[str, QuizQuestionOptionPayload] = {}
    normalized_option_texts: set[str] = set()

    for opt in candidate.options:
        if opt.id not in OPTION_ID_ORDER or opt.id in option_by_id:
            return None, "invalid_option_ids"

        opt_text = opt.text.strip()
        if (
            not opt_text
            or len(opt_text) > MAX_OPTION_TEXT_CHARS
            or INLINE_CITATION_PATTERN.search(opt_text)
            or _has_placeholder(opt_text)
        ):
            return None, "invalid_option_text"

        opt_norm = normalize_text_for_comparison(opt_text)
        if not opt_norm or opt_norm in normalized_option_texts:
            return None, "duplicate_option_text"

        normalized_option_texts.add(opt_norm)
        option_by_id[opt.id] = QuizQuestionOptionPayload(
            id=opt.id,
            text=opt_text,
        )

    if set(option_by_id.keys()) != set(OPTION_ID_ORDER):
        return None, "missing_option_ids"

    if candidate.correct_option_id not in option_by_id:
        return None, "invalid_correct_option"

    ordered_options = [option_by_id[opt_id] for opt_id in OPTION_ID_ORDER]

    # Validate citations using Phase 3.6 citation_service.resolve_source_ids.
    if not candidate.source_ids:
        return None, "missing_source_ids"

    try:
        citations = resolve_source_ids(
            source_ids=candidate.source_ids,
            context=context,
        )
    except CitationError:
        return None, "invalid_source_ids"

    if not citations:
        return None, "missing_resolved_citations"

    for citation in citations:
        if (
            citation.course_id != course_id
            or (citation.material_id, citation.index_version) not in allowed_versions
            or not citation.source_spans
        ):
            return None, "citation_scope_violation"

    unique_source_ids = list(dict.fromkeys(candidate.source_ids))

    return (
        ValidatedQuizQuestion(
            question=question_text,
            options=ordered_options,
            correct_option_id=candidate.correct_option_id,
            explanation=explanation_text,
            difficulty=candidate.difficulty,
            source_ids=unique_source_ids,
            citations=citations,
        ),
        None,
    )


def validate_quiz_batch(
    candidates: list[GeneratedQuizQuestionPayload],
    *,
    requested_difficulty: QuizDifficultyRequest,
    context: BuiltContext,
    course_id: str,
    scoped_versions: list[ActiveMaterialVersion],
    existing_questions: list[ValidatedQuizQuestion] | None = None,
    max_accept: int | None = None,
) -> QuizBatchValidationResult:
    """
    Run deterministic quality, duplicate, and citation validation on a
    batch of candidate questions returned by Gemini.
    """

    allowed_versions = {
        (version.material_id, version.index_version)
        for version in scoped_versions
    }

    accepted: list[ValidatedQuizQuestion] = []
    combined_seen: list[ValidatedQuizQuestion] = list(existing_questions or [])
    rejected_count = 0
    duplicate_count = 0
    rejection_reasons: list[str] = []

    for candidate in candidates:
        if max_accept is not None and len(accepted) >= max_accept:
            break

        validated, error_reason = _validate_single_question(
            candidate,
            requested_difficulty=requested_difficulty,
            context=context,
            course_id=course_id,
            allowed_versions=allowed_versions,
        )

        if validated is None:
            rejected_count += 1
            rejection_reasons.append(error_reason or "validation_failed")
            continue

        correct_text = _correct_option_text(
            validated.options,
            validated.correct_option_id,
        )

        if is_duplicate_question(
            validated.question,
            correct_text,
            combined_seen,
        ):
            rejected_count += 1
            duplicate_count += 1
            rejection_reasons.append("duplicate_question")
            continue

        accepted.append(validated)
        combined_seen.append(validated)

    return QuizBatchValidationResult(
        accepted=accepted,
        rejected_count=rejected_count,
        duplicate_count=duplicate_count,
        rejection_reasons=rejection_reasons,
    )
