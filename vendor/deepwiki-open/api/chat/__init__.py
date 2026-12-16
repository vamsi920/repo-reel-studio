from api.chat._prompts import prompt_builder
from api.chat._stream import ChatAccountError, ChatStreamer


def is_token_limit_error(exc: Exception) -> bool:
    error_message = str(exc).lower()
    return any(
        k in error_message
        for k in (
            "maximum context length",
            "token limit",
            "too many tokens",
            "prompt is too long",
        )
    )


__all__ = [
    "ChatAccountError",
    "ChatStreamer",
    "prompt_builder",
    "is_token_limit_error",
]
