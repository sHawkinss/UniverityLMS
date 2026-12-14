import re
from typing import Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    field_validator,
    model_validator,
)


class GroundedClaim(BaseModel):
    """
    One claim supported by one or more context sources.
    """

    model_config = ConfigDict(
        extra="forbid",
        strict=True,
    )

    text: str = Field(
        description=(
            "A substantive statement supported by the provided "
            "sources, without inline citation markers."
        )
    )

    source_ids: list[str] = Field(
        min_length=1,
        description=(
            "The source IDs supporting this statement. "
            "Use only source IDs from the supplied context."
        ),
    )

    @field_validator("text")
    @classmethod
    def validate_text(cls, value: str) -> str:

        value = value.strip()

        if not value:
            raise ValueError(
                "Claim text must not be empty"
            )

        if re.search(r"\[\s*[sS][0-9]", value):
            raise ValueError(
                "Claim text must not contain inline citations"
            )

        return value

    @field_validator("source_ids")
    @classmethod
    def validate_source_ids(
        cls,
        value: list[str],
    ) -> list[str]:

        for source_id in value:

            if not re.fullmatch(
                r"S[1-9][0-9]*",
                source_id,
            ):
                raise ValueError(
                    "Invalid source ID format"
                )

        if len(value) != len(set(value)):
            raise ValueError(
                "Duplicate source IDs within a claim"
            )

        return value


class GroundedAnswerPayload(BaseModel):
    """
    Structured response returned by Gemini.
    """

    model_config = ConfigDict(
        extra="forbid",
        strict=True,
    )

    status: Literal[
        "answered",
        "insufficient_context",
    ]

    claims: list[GroundedClaim] = Field(
        description=(
            "Grounded claims answering the question. "
            "Must be empty if context is insufficient."
        )
    )

    @model_validator(mode="after")
    def validate_answer_state(self):

        if (
            self.status == "answered"
            and not self.claims
        ):
            raise ValueError(
                "An answered response requires at least one claim"
            )

        if (
            self.status == "insufficient_context"
            and self.claims
        ):
            raise ValueError(
                "An insufficient response must not contain claims"
            )

        return self