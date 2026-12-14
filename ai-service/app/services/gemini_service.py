import os
import time

from dataclasses import dataclass

import httpx

from google import genai

from google.genai import (
    errors,
    types,
)


DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"

DEFAULT_MAX_OUTPUT_TOKENS = 2048

GEMINI_TIMEOUT_MS = 60_000


class GeminiServiceError(RuntimeError):
    pass


class GeminiConfigurationError(GeminiServiceError):
    pass


class GeminiRequestError(GeminiServiceError):

    def __init__(
        self,
        message: str,
        status_code: int | None = None,
    ):

        super().__init__(message)

        self.status_code = status_code


class GeminiResponseError(GeminiServiceError):
    pass


@dataclass(frozen=True)
class GeminiGenerationResult:

    text: str

    model: str
    model_version: str | None

    finish_reason: str

    prompt_token_count: int | None
    output_token_count: int | None
    thinking_token_count: int | None
    total_token_count: int | None

    execution_time: float


def get_gemini_model() -> str:

    model = os.getenv(
        "GEMINI_MODEL",
        DEFAULT_GEMINI_MODEL,
    ).strip()

    if not model:

        raise GeminiConfigurationError(
            "Gemini model is not configured"
        )

    return model


def create_gemini_client() -> genai.Client:

    api_key = os.getenv(
        "GEMINI_API_KEY",
        "",
    ).strip()

    if not api_key:

        raise GeminiConfigurationError(
            "GEMINI_API_KEY is not configured"
        )

    return genai.Client(
        api_key=api_key,
        vertexai=False,
        http_options=types.HttpOptions(
            timeout=GEMINI_TIMEOUT_MS,
        ),
    )


def generate_text(
    prompt: str,
    *,
    config: types.GenerateContentConfig | None = None,
) -> GeminiGenerationResult:

    # Step 1: Validate input

    if not isinstance(prompt, str) or not prompt.strip():

        raise ValueError(
            "Prompt must not be empty"
        )

    # Step 2: Resolve generation configuration

    model = get_gemini_model()

    if config is None:

        config = types.GenerateContentConfig(
            max_output_tokens=DEFAULT_MAX_OUTPUT_TOKENS,
        )

    # Step 3: Send request to Gemini API

    start_time = time.perf_counter()

    try:

        with create_gemini_client() as client:

            response = client.models.generate_content(
                model=model,
                contents=prompt,
                config=config,
            )

    except errors.APIError as exc:

        raise GeminiRequestError(
            message=f"Gemini API request failed: HTTP {exc.code}",
            status_code=exc.code,
        ) from None

    except httpx.TimeoutException:

        raise GeminiRequestError(
            "Gemini API request timed out"
        ) from None

    except httpx.RequestError:

        raise GeminiRequestError(
            "Could not connect to Gemini API"
        ) from None

    elapsed_time = time.perf_counter() - start_time

    # Step 4: Validate generated response

    if not response.candidates:

        raise GeminiResponseError(
            "Gemini returned no candidates"
        )

    finish_reason = response.candidates[0].finish_reason

    if finish_reason != types.FinishReason.STOP:

        reason = getattr(
            finish_reason,
            "value",
            finish_reason,
        )

        raise GeminiResponseError(
            f"Gemini generation did not complete: {reason}"
        )

    text = response.text

    if not isinstance(text, str) or not text.strip():

        raise GeminiResponseError(
            "Gemini returned empty text"
        )

    # Step 5: Extract usage metadata

    usage = response.usage_metadata

    return GeminiGenerationResult(
        text=text,

        model=model,
        model_version=response.model_version,

        finish_reason="STOP",

        prompt_token_count=(
            usage.prompt_token_count
            if usage is not None else None
        ),

        output_token_count=(
            usage.candidates_token_count
            if usage is not None else None
        ),

        thinking_token_count=(
            usage.thoughts_token_count
            if usage is not None else None
        ),

        total_token_count=(
            usage.total_token_count
            if usage is not None else None
        ),

        execution_time=elapsed_time,
    )