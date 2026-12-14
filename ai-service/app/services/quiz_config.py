import os

from dataclasses import dataclass


DEFAULT_QUIZ_MAX_CONTEXT_TOKENS = 4096
MIN_QUIZ_MAX_CONTEXT_TOKENS = 512
MAX_QUIZ_MAX_CONTEXT_TOKENS = 16384

DEFAULT_QUIZ_BATCH_SIZE = 5
MIN_QUIZ_BATCH_SIZE = 1
MAX_QUIZ_BATCH_SIZE = 10

DEFAULT_QUIZ_MAX_RETRIES_PER_BATCH = 1
MIN_QUIZ_MAX_RETRIES_PER_BATCH = 0
MAX_QUIZ_MAX_RETRIES_PER_BATCH = 3

DEFAULT_QUIZ_MAX_OUTPUT_TOKENS = 4096
MIN_QUIZ_MAX_OUTPUT_TOKENS = 512
MAX_QUIZ_MAX_OUTPUT_TOKENS = 8192

DEFAULT_QUIZ_MAX_RETRIEVAL_CANDIDATES = 40
MIN_QUIZ_MAX_RETRIEVAL_CANDIDATES = 5
MAX_QUIZ_MAX_RETRIEVAL_CANDIDATES = 100

DEFAULT_QUIZ_REPRESENTATIVE_POOL_LIMIT = 60
MIN_QUIZ_REPRESENTATIVE_POOL_LIMIT = 5
MAX_QUIZ_REPRESENTATIVE_POOL_LIMIT = 200

DEFAULT_QUIZ_SCROLL_SCAN_LIMIT = 400
MIN_QUIZ_SCROLL_SCAN_LIMIT = 20
MAX_QUIZ_SCROLL_SCAN_LIMIT = 2000


class QuizConfigurationError(ValueError):
    """
    Raised when server-side AI Quiz Generator configuration is invalid.
    """

    pass


@dataclass(frozen=True)
class QuizGenerationConfig:
    """
    Server-side configuration controlling quiz generation context budgets,
    batching, bounded retries, retrieval pools, and Gemini output budgets.
    """

    max_context_tokens: int = DEFAULT_QUIZ_MAX_CONTEXT_TOKENS
    batch_size: int = DEFAULT_QUIZ_BATCH_SIZE
    max_retries_per_batch: int = DEFAULT_QUIZ_MAX_RETRIES_PER_BATCH
    max_output_tokens: int = DEFAULT_QUIZ_MAX_OUTPUT_TOKENS
    max_retrieval_candidates: int = DEFAULT_QUIZ_MAX_RETRIEVAL_CANDIDATES
    representative_pool_limit: int = DEFAULT_QUIZ_REPRESENTATIVE_POOL_LIMIT
    scroll_scan_limit: int = DEFAULT_QUIZ_SCROLL_SCAN_LIMIT


def _parse_int_env(
    env_name: str,
    default: int,
    *,
    minimum: int,
    maximum: int,
) -> int:
    raw = os.getenv(env_name)

    if raw is None or not raw.strip():
        return default

    try:
        value = int(raw.strip())
    except ValueError:
        raise QuizConfigurationError(
            f"{env_name} must be an integer"
        ) from None

    if value < minimum:
        raise QuizConfigurationError(
            f"{env_name} must be >= {minimum}"
        )

    if value > maximum:
        raise QuizConfigurationError(
            f"{env_name} must be <= {maximum}"
        )

    return value


def get_quiz_generation_config() -> QuizGenerationConfig:
    """
    Load and validate server-side AI Quiz Generator configuration
    from environment variables.
    """

    return QuizGenerationConfig(
        max_context_tokens=_parse_int_env(
            "QUIZ_MAX_CONTEXT_TOKENS",
            DEFAULT_QUIZ_MAX_CONTEXT_TOKENS,
            minimum=MIN_QUIZ_MAX_CONTEXT_TOKENS,
            maximum=MAX_QUIZ_MAX_CONTEXT_TOKENS,
        ),
        batch_size=_parse_int_env(
            "QUIZ_BATCH_SIZE",
            DEFAULT_QUIZ_BATCH_SIZE,
            minimum=MIN_QUIZ_BATCH_SIZE,
            maximum=MAX_QUIZ_BATCH_SIZE,
        ),
        max_retries_per_batch=_parse_int_env(
            "QUIZ_MAX_RETRIES_PER_BATCH",
            DEFAULT_QUIZ_MAX_RETRIES_PER_BATCH,
            minimum=MIN_QUIZ_MAX_RETRIES_PER_BATCH,
            maximum=MAX_QUIZ_MAX_RETRIES_PER_BATCH,
        ),
        max_output_tokens=_parse_int_env(
            "QUIZ_MAX_OUTPUT_TOKENS",
            DEFAULT_QUIZ_MAX_OUTPUT_TOKENS,
            minimum=MIN_QUIZ_MAX_OUTPUT_TOKENS,
            maximum=MAX_QUIZ_MAX_OUTPUT_TOKENS,
        ),
        max_retrieval_candidates=_parse_int_env(
            "QUIZ_MAX_RETRIEVAL_CANDIDATES",
            DEFAULT_QUIZ_MAX_RETRIEVAL_CANDIDATES,
            minimum=MIN_QUIZ_MAX_RETRIEVAL_CANDIDATES,
            maximum=MAX_QUIZ_MAX_RETRIEVAL_CANDIDATES,
        ),
        representative_pool_limit=_parse_int_env(
            "QUIZ_REPRESENTATIVE_POOL_LIMIT",
            DEFAULT_QUIZ_REPRESENTATIVE_POOL_LIMIT,
            minimum=MIN_QUIZ_REPRESENTATIVE_POOL_LIMIT,
            maximum=MAX_QUIZ_REPRESENTATIVE_POOL_LIMIT,
        ),
        scroll_scan_limit=_parse_int_env(
            "QUIZ_SCROLL_SCAN_LIMIT",
            DEFAULT_QUIZ_SCROLL_SCAN_LIMIT,
            minimum=MIN_QUIZ_SCROLL_SCAN_LIMIT,
            maximum=MAX_QUIZ_SCROLL_SCAN_LIMIT,
        ),
    )
