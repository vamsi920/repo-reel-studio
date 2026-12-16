"""Which model provider answers a request, and which ones are refusing us.

Claude is the default whenever the service holds ``ANTHROPIC_API_KEY`` (the
credential the LLM gateway uses). Another provider answers only when a request
names it, its key is present and it has not just refused us, so an old browser
tab that still asks for Google gets an answer instead of an error.

Keys are read from the environment at call time and never logged.
"""

import os
import time

from api.logger import get_logger

logger = get_logger(__name__)

CLAUDE = "anthropic"
CLAUDE_LIGHT_MODEL = "claude-haiku-5-5"

# Providers that cannot work without one of these. Others (ollama, bedrock)
# sign in some other way and are taken at their word.
PROVIDER_KEYS: dict[str, tuple[str, ...]] = {
    CLAUDE: ("ANTHROPIC_API_KEY",),
    "google": ("GOOGLE_API_KEY", "GEMINI_API_KEY", "VITE_GEMINI_API_KEY"),
    "openai": ("OPENAI_API_KEY",),
    "openrouter": ("OPENROUTER_API_KEY",),
    "litellm": ("LITELLM_API_KEY",),
    "dashscope": ("DASHSCOPE_API_KEY",),
    "azure": ("AZURE_OPENAI_API_KEY",),
}

# A provider or embedder that refused a call is left alone this long, so a
# dead key costs one failed call per period and not one per question.
DEFAULT_RETRY_SECONDS = 1800.0
_refused_until: dict[str, float] = {}


def _retry_seconds() -> float:
    try:
        return float(os.environ.get("DEEPWIKI_PROVIDER_RETRY_SECONDS") or DEFAULT_RETRY_SECONDS)
    except ValueError:
        return DEFAULT_RETRY_SECONDS


def mark_refused(name: str) -> None:
    _refused_until[name] = time.monotonic() + _retry_seconds()
    logger.warning("%s refused a call; not asking it again for a while", name)


def is_refused(name: str) -> bool:
    return time.monotonic() < _refused_until.get(name, 0.0)


def forget_refusals() -> None:
    _refused_until.clear()


def has_key(provider: str) -> bool:
    names = PROVIDER_KEYS.get(provider)
    return names is None or any(os.environ.get(name) for name in names)


def _configured() -> dict:
    from api.config import configs

    return configs.get("providers", {})


def is_usable(provider: str) -> bool:
    return provider in _configured() and has_key(provider) and not is_refused(provider)


def default_provider() -> str:
    for provider in (CLAUDE, "google"):
        if is_usable(provider):
            return provider
    from api.config import configs

    return configs.get("default_provider", CLAUDE)


def claude_model(model: str | None) -> str:
    """The served Claude model closest to the one asked for.

    Only listed models are served, so nobody can pick the most expensive one.
    Opus answers only when a request names it exactly.
    """
    config = _configured()[CLAUDE]
    name = (model or "").strip().lower().removeprefix(f"{CLAUDE}/")
    if name in config["models"]:
        return name
    if "haiku" in name or "flash" in name:
        return CLAUDE_LIGHT_MODEL
    return config["default_model"]


def resolve_provider(provider: str | None, model: str | None) -> tuple[str, str | None]:
    """The provider and model that will really answer this request."""
    wanted = (provider or "").strip().lower()
    chosen = wanted if wanted and is_usable(wanted) else default_provider()
    if wanted and not is_usable(chosen):
        # Nothing works; keep the request as it is so the error names it.
        return wanted, model
    if chosen == CLAUDE:
        return chosen, claude_model(model)
    return chosen, model if chosen == wanted else None
