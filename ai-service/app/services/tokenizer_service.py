from functools import lru_cache

from transformers import AutoTokenizer


MODEL_NAME = "BAAI/bge-m3"


@lru_cache(maxsize=1)
def get_tokenizer():
    tokenizer = AutoTokenizer.from_pretrained(
        MODEL_NAME,
        use_fast=True
    )

    if not tokenizer.is_fast:
        raise RuntimeError("Fast tokenizer is required.")

    return tokenizer


def count_tokens(text: str) -> int:
    tokenizer = get_tokenizer()

    tokens = tokenizer.encode(
        text,
        add_special_tokens=False,
        truncation=False
    )

    return len(tokens)