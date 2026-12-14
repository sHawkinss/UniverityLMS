from functools import lru_cache
import os
import re


MODEL_NAME = "BAAI/bge-m3"
VALID_EMBEDDING_PROVIDERS = frozenset({"local", "gemini"})


def get_embedding_provider() -> str:
    provider = os.getenv("EMBEDDING_PROVIDER", "local").strip().lower() or "local"
    if provider not in VALID_EMBEDDING_PROVIDERS:
        raise ValueError(
            f"Unsupported EMBEDDING_PROVIDER '{provider}'. Expected 'local' or 'gemini'."
        )
    return provider


class LightweightTokenizer:
    """Zero-ML-dependency tokenizer used when EMBEDDING_PROVIDER=gemini."""

    is_fast = True
    _pattern = re.compile(r"\w+|[^\w\s]", re.UNICODE)

    def num_special_tokens_to_add(self, pair: bool = False) -> int:
        return 2

    def encode(
        self,
        text: str,
        add_special_tokens: bool = False,
        truncation: bool = False,
    ) -> list[int]:
        return list(range(len(self._pattern.findall(text))))

    def __call__(
        self,
        text: str,
        add_special_tokens: bool = False,
        truncation: bool = False,
        return_offsets_mapping: bool = False,
        verbose: bool = False,
    ) -> dict:
        return {
            "offset_mapping": [
                (match.start(), match.end())
                for match in self._pattern.finditer(text)
            ]
        }


@lru_cache(maxsize=2)
def _get_tokenizer_for_provider(provider: str):
    if provider == "gemini":
        return LightweightTokenizer()

    from transformers import AutoTokenizer

    tokenizer = AutoTokenizer.from_pretrained(
        MODEL_NAME,
        use_fast=True
    )

    if not tokenizer.is_fast:
        raise RuntimeError("Fast tokenizer is required.")

    return tokenizer


def get_tokenizer():
    return _get_tokenizer_for_provider(get_embedding_provider())


get_tokenizer.cache_clear = _get_tokenizer_for_provider.cache_clear


def count_tokens(text: str) -> int:
    tokenizer = get_tokenizer()

    tokens = tokenizer.encode(
        text,
        add_special_tokens=False,
        truncation=False
    )

    return len(tokens)