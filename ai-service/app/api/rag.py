import logging

from threading import Lock

from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
)

from app.api.ingestion import (
    require_internal_api_key,
)

from app.schemas.rag import (
    RAGAskRequest,
    RAGAskResponse,
    CitationResponse,
    RAGMetricsResponse,
    GenerationMetadataResponse,
)

from app.services.active_version_service import (
    ActiveMaterialVersion,
)

from app.services.rag_pipeline import (
    run_basic_rag,
)

from app.services.rag_config import (
    RAGConfigurationError,
    get_rag_retrieval_config,
)

from app.services.advanced_rag_pipeline import (
    run_hybrid_rag,
    run_advanced_rag,
)

from app.services.hybrid_retrieval_service import (
    HybridRetrievalError,
)

from app.services.reranker_service import (
    RerankerError,
)

from app.services.gemini_service import (
    GeminiServiceError,
    GeminiConfigurationError,
)

from app.services.structured_answer_service import (
    StructuredAnswerError,
)

from app.services.citation_service import (
    CitationError,
)

from app.services.retrieval_result_processor import (
    RetrievalResultError,
)


logger = logging.getLogger(__name__)

rag_lock = Lock()


router = APIRouter(
    prefix="/internal/rag",
    tags=["Internal RAG"],
    dependencies=[
        Depends(require_internal_api_key)
    ],
)


@router.post(
    "/ask",
    response_model=RAGAskResponse,
    status_code=200,
)
def ask_question(
    request: RAGAskRequest,
) -> RAGAskResponse:

    active_versions = [
        ActiveMaterialVersion(
            course_id=request.course_id,
            material_id=version.material_id,
            index_version=version.index_version,
            total_chunks=version.total_chunks,
        )
        for version in request.active_versions
    ]

    # Limit concurrent RAG requests in one process.

    if not rag_lock.acquire(blocking=False):

        raise HTTPException(
            status_code=503,
            detail="RAG service is busy",
            headers={
                "Retry-After": "5"
            },
        )

    try:

        retrieval_config = get_rag_retrieval_config()

        if retrieval_config.strategy == "dense":

            result = run_basic_rag(
                question=request.question,
                course_id=request.course_id,
                active_versions=active_versions,
                top_k=request.top_k,
                max_context_tokens=(
                    request.max_context_tokens
                ),
            )

        elif retrieval_config.strategy == "hybrid":

            result = run_hybrid_rag(
                question=request.question,
                course_id=request.course_id,
                active_versions=active_versions,
                top_k=request.top_k,
                max_context_tokens=(
                    request.max_context_tokens
                ),
                dense_candidates=max(
                    retrieval_config.dense_candidates,
                    request.top_k,
                ),
                sparse_candidates=max(
                    retrieval_config.sparse_candidates,
                    request.top_k,
                ),
                rrf_k=retrieval_config.rrf_k,
            )

        else:

            result = run_advanced_rag(
                question=request.question,
                course_id=request.course_id,
                active_versions=active_versions,
                top_k=request.top_k,
                max_context_tokens=(
                    request.max_context_tokens
                ),
                dense_candidates=max(
                    retrieval_config.dense_candidates,
                    request.top_k,
                ),
                sparse_candidates=max(
                    retrieval_config.sparse_candidates,
                    request.top_k,
                ),
                rrf_k=retrieval_config.rrf_k,
                rerank_candidates=max(
                    retrieval_config.rerank_candidates,
                    request.top_k,
                ),
                reranker_model=(
                    retrieval_config.reranker_model
                ),
                reranker_batch_size=(
                    retrieval_config.reranker_batch_size
                ),
                reranker_max_length=(
                    retrieval_config.reranker_max_length
                ),
                reranker_normalize=(
                    retrieval_config.reranker_normalize
                ),
            )

        answer = result.answer_result

        generation = None

        if answer.generation is not None:

            generation = (
                GenerationMetadataResponse
                .model_validate(answer.generation)
            )

        return RAGAskResponse(
            status=answer.status,
            answer=answer.answer,
            reason=answer.reason,

            claims=answer.claims,

            citations=[
                CitationResponse.model_validate(
                    citation
                )
                for citation in answer.citations
            ],

            context_source_count=(
                answer.context_source_count
            ),

            retrieval_strategy=(
                result.retrieval_strategy
            ),

            metrics=RAGMetricsResponse.model_validate(
                result.metrics
            ),

            generation=generation,
        )

    except RAGConfigurationError as exc:

        logger.error(
            "RAG retrieval configuration failure: %s",
            type(exc).__name__,
        )

        raise HTTPException(
            status_code=503,
            detail="RAG retrieval strategy not properly configured",
        ) from None

    except GeminiConfigurationError as exc:

        logger.error(
            "RAG configuration failure: %s",
            type(exc).__name__,
        )

        raise HTTPException(
            status_code=503,
            detail="AI generation service not configured",
        ) from None

    except (
        GeminiServiceError,
        StructuredAnswerError,
        CitationError,
        RetrievalResultError,
        HybridRetrievalError,
        RerankerError,
    ) as exc:

        logger.error(
            "RAG dependency or validation failure: %s",
            type(exc).__name__,
        )

        raise HTTPException(
            status_code=502,
            detail="RAG processing failed",
        ) from None

    except Exception as exc:

        logger.error(
            "Unexpected RAG failure: %s",
            type(exc).__name__,
        )

        raise HTTPException(
            status_code=500,
            detail="Internal RAG service error",
        ) from None

    finally:

        rag_lock.release()