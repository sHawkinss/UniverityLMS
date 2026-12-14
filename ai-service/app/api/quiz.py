import logging
from threading import Lock

from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
)

from app.api.ingestion import require_internal_api_key
from app.schemas.quiz import (
    QuizGenerateRequest,
    QuizGenerateResponse,
    QuizGenerationMetricsResponse,
    QuizOptionResponse,
    QuizQuestionResponse,
)
from app.schemas.rag import (
    CitationResponse,
    GenerationMetadataResponse,
)
from app.services.active_version_service import ActiveMaterialVersion
from app.services.citation_service import CitationError
from app.services.gemini_service import (
    GeminiConfigurationError,
    GeminiServiceError,
)
from app.services.hybrid_retrieval_service import HybridRetrievalError
from app.services.quiz_config import (
    QuizConfigurationError,
    get_quiz_generation_config,
)
from app.services.quiz_generation_service import (
    QuizContextError,
    QuizGenerationError,
)
from app.services.quiz_pipeline import run_quiz_generation_pipeline
from app.services.quiz_retrieval_service import QuizRetrievalError
from app.services.rag_config import (
    RAGConfigurationError,
    get_rag_retrieval_config,
)
from app.services.reranker_service import RerankerError
from app.services.retrieval_result_processor import RetrievalResultError


logger = logging.getLogger(__name__)

# Dedicated lock separate from Student RAG rag_lock so quiz generation
# does not block student RAG concurrency control.
quiz_lock = Lock()

router = APIRouter(
    prefix="/internal/quiz",
    tags=["Internal Quiz Generation"],
    dependencies=[
        Depends(require_internal_api_key),
    ],
)


@router.post(
    "/generate",
    response_model=QuizGenerateResponse,
    status_code=200,
)
def generate_quiz(
    request: QuizGenerateRequest,
) -> QuizGenerateResponse:
    active_versions = [
        ActiveMaterialVersion(
            course_id=request.course_id,
            material_id=version.material_id,
            index_version=version.index_version,
            total_chunks=version.total_chunks,
        )
        for version in request.active_versions
    ]

    if not quiz_lock.acquire(blocking=False):
        raise HTTPException(
            status_code=503,
            detail="Quiz generation service is busy",
            headers={"Retry-After": "10"},
        )

    try:
        quiz_config = get_quiz_generation_config()
        rag_config = (
            get_rag_retrieval_config()
            if request.topic is not None
            else None
        )

        result = run_quiz_generation_pipeline(
            course_id=request.course_id,
            active_versions=active_versions,
            selected_material_ids=request.selected_material_ids,
            num_questions=request.num_questions,
            difficulty=request.difficulty,
            topic=request.topic,
            language=request.language,
            max_context_tokens=request.max_context_tokens,
            quiz_config=quiz_config,
            rag_config=rag_config,
        )

        generation = None
        if result.generation is not None:
            generation = GenerationMetadataResponse.model_validate(
                result.generation
            )

        questions = [
            QuizQuestionResponse(
                question=item.question,
                options=[
                    QuizOptionResponse.model_validate(opt)
                    for opt in item.options
                ],
                correct_option_id=item.correct_option_id,
                explanation=item.explanation,
                difficulty=item.difficulty,
                source_ids=item.source_ids,
                citations=[
                    CitationResponse.model_validate(citation)
                    for citation in item.citations
                ],
            )
            for item in result.questions
        ]

        citations = [
            CitationResponse.model_validate(citation)
            for citation in result.citations
        ]

        return QuizGenerateResponse(
            status=result.status,
            requested_count=result.requested_count,
            generated_count=result.generated_count,
            questions=questions,
            citations=citations,
            reason=result.reason,
            explanation=result.explanation,
            context_source_count=result.context_source_count,
            retrieval_mode=result.retrieval_mode,
            retrieval_strategy=result.retrieval_strategy,
            metrics=QuizGenerationMetricsResponse.model_validate(
                result.metrics
            ),
            generation=generation,
        )

    except (QuizConfigurationError, RAGConfigurationError) as exc:
        logger.error(
            "Quiz generation configuration failure: %s",
            type(exc).__name__,
        )
        raise HTTPException(
            status_code=503,
            detail="Quiz generation service is not properly configured",
        ) from None

    except GeminiConfigurationError as exc:
        logger.error(
            "Quiz Gemini configuration failure: %s",
            type(exc).__name__,
        )
        raise HTTPException(
            status_code=503,
            detail="AI generation service not configured",
        ) from None

    except ValueError as exc:
        logger.warning(
            "Quiz generation input validation error: %s",
            type(exc).__name__,
        )
        raise HTTPException(
            status_code=422,
            detail="Invalid quiz generation parameters",
        ) from None

    except (
        GeminiServiceError,
        QuizGenerationError,
        QuizContextError,
        QuizRetrievalError,
        CitationError,
        RetrievalResultError,
        HybridRetrievalError,
        RerankerError,
    ) as exc:
        logger.error(
            "Quiz generation dependency or validation failure: %s",
            type(exc).__name__,
        )
        raise HTTPException(
            status_code=502,
            detail="Quiz generation failed",
        ) from None

    except Exception as exc:
        logger.error(
            "Unexpected quiz generation failure: %s",
            type(exc).__name__,
        )
        raise HTTPException(
            status_code=500,
            detail="Internal quiz generation service error",
        ) from None

    finally:
        quiz_lock.release()
