import os
from abc import ABC, abstractmethod
from collections.abc import AsyncIterator
from typing import TYPE_CHECKING

import anthropic
from adalflow.core.types import ModelType

from api import providers
from api.config import (
    AWS_ACCESS_KEY_ID,
    AWS_SECRET_ACCESS_KEY,
    GOOGLE_API_KEY,
    LITELLM_API_KEY,
    OPENAI_API_KEY,
    OPENROUTER_API_KEY,
    get_model_config,
)
from api.logger import get_logger
from api.routers import llm_gateway
from api.usage import record_usage

if TYPE_CHECKING:
    from ollama import ChatResponse
    from openai import AsyncStream
    from openai.types.chat import ChatCompletionChunk

    from api.clients import OpenAIClient

MODEL_CFG = dict[str, str | int | float]

logger = get_logger("chat")

# Knowledge has its own daily stop (NEO_KT_DAILY_LIMIT_USD), kept apart from
# the gateway's: a flood of questions must not silence everybody's agents.
DEFAULT_CLAUDE_DAILY_LIMIT_USD = 10.0
claude_ledger = llm_gateway.Ledger()


class ChatProviderError(RuntimeError):
    """A provider failure in words a person can read. ``permanent``: asking
    again cannot change the answer."""

    def __init__(self, message: str, permanent: bool = False):
        super().__init__(message)
        self.permanent = permanent


class ChatAccountError(ChatProviderError):
    """The account cannot pay or sign in, so every other call fails as well."""

    def __init__(self, message: str):
        super().__init__(message, permanent=True)


class ChatStreamer(ABC):
    _registry: dict[str, type["ChatStreamer"]] = {}
    provider: str
    error_hint: str | None = None

    def __init_subclass__(cls, **kwargs) -> None:
        super().__init_subclass__(**kwargs)
        if provider := getattr(cls, "provider", None):
            ChatStreamer._registry[provider] = cls

    @classmethod
    def create(
        cls, *, provider: str, model: str | None = None, model_config: MODEL_CFG
    ) -> "ChatStreamer":
        model = model or model_config.get("model")
        logger.info("Using %s with model: %s", provider, model)
        registered = ChatStreamer._registry.get(provider, None)
        if registered:
            streamer = registered(model=model, model_config=model_config)
            if (
                provider in providers.PROVIDER_KEYS
                and provider != providers.CLAUDE
                and providers.is_usable(providers.CLAUDE)
            ):
                return _ClaudeFallbackStreamer(
                    streamer, provider, providers.claude_model(model)
                )
            return streamer
        raise RuntimeError(f"Provider {provider} not registered")

    @abstractmethod
    def respond_stream(self, prompt: str) -> AsyncIterator[str]:
        raise NotImplementedError(
            f"{type(self).__name__} does not implement `respond_stream`"
        )


class OllamaChatStreamer(ChatStreamer):
    provider = "ollama"

    def __init__(self, *, model: str, model_config: MODEL_CFG):
        from adalflow.components.model_client.ollama_client import OllamaClient

        self.client = OllamaClient()
        self.model_kwargs = {
            "model": model,
            "stream": True,
            "options": {
                "temperature": model_config["temperature"],
                "top_p": model_config["top_p"],
                "num_ctx": model_config["num_ctx"],
            },
        }

        logger.debug(f"Prompting Ollama with kwargs: {self.model_kwargs}")

    async def respond_stream(self, prompt: str) -> AsyncIterator[str]:
        api_kwargs = self.client.convert_inputs_to_api_kwargs(
            input=prompt
            + " /no_think",  # todo I think this could be added into model kwargs?
            model_kwargs=self.model_kwargs,
            model_type=ModelType.LLM,
        )

        response: "AsyncIterator[ChatResponse]" = await self.client.acall(
            api_kwargs=api_kwargs,
            model_type=ModelType.LLM,
        )

        async for chunk in response:
            if not hasattr(chunk, "message"):
                raise RuntimeError(
                    "`message` field not found in response. Wrong ollama-python version probably.",
                )
            text = chunk.message.content
            if text:
                text = text.replace("<think>", "").replace("</think>", "")
                yield text


class OpenRouterChatStreamer(ChatStreamer):
    provider = "openrouter"
    error_hint = (
        "Please check that you have set the OPENROUTER_API_KEY "
        "environment variable with a valid API key."
    )

    def __init__(self, *, model: str, model_config: MODEL_CFG):
        if not OPENROUTER_API_KEY:
            logger.warning(
                "OPENROUTER_API_KEY not configured, but continuing with request"
            )
            # We'll let the OpenRouterClient handle this and return a friendly error message
        from api.clients import OpenRouterClient

        self.client = OpenRouterClient()
        self.model_kwargs = {
            "model": model,
            "stream": True,
            "temperature": model_config["temperature"],
        }
        if "top_k" in model_config:
            self.model_kwargs["top_k"] = model_config["top_k"]

    async def respond_stream(self, prompt: str) -> AsyncIterator[str]:
        api_kwargs = self.client.convert_inputs_to_api_kwargs(
            input=prompt,
            model_kwargs=self.model_kwargs,
            model_type=ModelType.LLM,
        )
        async for chunk in await self.client.acall(
            api_kwargs=api_kwargs,
            model_type=ModelType.LLM,
        ):
            yield chunk


class _OpenAICompatStreamer(ChatStreamer):
    client: "OpenAIClient"
    model_kwargs: dict

    def __init__(self, *, model: str, model_config: MODEL_CFG):
        self.client = self._build_client()
        self.model_kwargs = {
            "model": model,
            "stream": True,
            "temperature": model_config["temperature"],
        }
        # Only add top_p if it exists in the model config
        if "top_p" in model_config:
            self.model_kwargs["top_p"] = model_config["top_p"]

    @abstractmethod
    def _build_client(self) -> "OpenAIClient":
        raise NotImplementedError(
            f"{type(self).__name__} must return an `OpenAIClient` instance"
        )

    async def respond_stream(self, prompt: str) -> AsyncIterator[str]:
        api_kwargs = self.client.convert_inputs_to_api_kwargs(
            input=prompt, model_kwargs=self.model_kwargs, model_type=ModelType.LLM
        )
        response: "AsyncStream[ChatCompletionChunk]" = await self.client.acall(
            api_kwargs=api_kwargs,
            model_type=ModelType.LLM,
        )

        async for chunk in response:
            if (
                chunk.choices
                and chunk.choices[0].delta is not None
                and chunk.choices[0].delta.content is not None
            ):
                yield chunk.choices[0].delta.content


class OpenAIChatStreamer(_OpenAICompatStreamer):
    provider = "openai"
    error_hint = (
        "Please check that you have set the OPENAI_API_KEY "
        "environment variable with a valid API key."
    )

    def __init__(self, *, model: str, model_config: MODEL_CFG):
        if not OPENAI_API_KEY:
            logger.warning("OPENAI_API_KEY not configured, but continuing with request")

        super().__init__(model=model, model_config=model_config)

    def _build_client(self):
        from api.clients import OpenAIClient

        return OpenAIClient()


class AzureChatStreamer(_OpenAICompatStreamer):
    provider = "azure"
    error_hint = (
        "Please check that you have set the AZURE_OPENAI_API_KEY, "
        "AZURE_OPENAI_ENDPOINT, and AZURE_OPENAI_VERSION "
        "environment variables with valid values."
    )

    def _build_client(self):
        from api.clients import AzureAIClient

        return AzureAIClient()


class LiteLLMChatStreamer(_OpenAICompatStreamer):
    provider = "litellm"
    error_hint = (
        "Please check that you have set the LITELLM_API_KEY "
        "environment variable with a valid API key."
    )

    def __init__(self, *, model: str, model_config: MODEL_CFG):
        if not LITELLM_API_KEY:
            logger.warning(
                "LITELLM_API_KEY not configured, but continuing with request"
            )
            # We'll let the OpenAIClient handle this and return an error message

        super().__init__(model=model, model_config=model_config)

    def _build_client(self):
        from api.clients import LiteLLMClient

        return LiteLLMClient()


class BedrockChatStreamer(ChatStreamer):
    provider = "bedrock"
    error_hint = (
        "Please check that you have set the AWS_ACCESS_KEY_ID "
        "and AWS_SECRET_ACCESS_KEY environment variables with valid credentials."
    )

    def __init__(self, *, model: str, model_config: MODEL_CFG):
        if not AWS_ACCESS_KEY_ID or not AWS_SECRET_ACCESS_KEY:
            logger.warning(
                "AWS_ACCESS_KEY_ID or AWS_SECRET_ACCESS_KEY not configured, but continuing with request"
            )
            # We'll let the BedrockClient handle this and return an error message
        from api.clients import BedrockClient

        self.client = BedrockClient()
        self.model_kwargs = {"model": model}

        for key in (
            "temperature",
            "top_p",
        ):
            if key in model_config:
                self.model_kwargs[key] = model_config[key]

    async def respond_stream(self, prompt: str) -> AsyncIterator[str]:
        api_kwargs = self.client.convert_inputs_to_api_kwargs(
            input=prompt,
            model_kwargs=self.model_kwargs,
            model_type=ModelType.LLM,
        )
        response = await self.client.acall(
            api_kwargs=api_kwargs,
            model_type=ModelType.LLM,
        )
        if not isinstance(response, str):
            response = str(response)
        yield response


class DashScopeChatStreamer(ChatStreamer):
    provider = "dashscope"
    error_hint = (
        "Please check that you have set the DASHSCOPE_API_KEY (and optionally "
        "DASHSCOPE_WORKSPACE_ID) environment variables with valid values."
    )

    def __init__(self, *, model: str, model_config: MODEL_CFG):
        from api.clients import DashscopeClient

        self.client = DashscopeClient()
        self.model_kwargs = {
            "model": model,
            "stream": True,
            "temperature": model_config["temperature"],
            "top_p": model_config["top_p"],
        }

    async def respond_stream(self, prompt: str) -> AsyncIterator[str]:
        api_kwargs = self.client.convert_inputs_to_api_kwargs(
            input=prompt,
            model_kwargs=self.model_kwargs,
            model_type=ModelType.LLM,
        )
        response = await self.client.acall(
            api_kwargs=api_kwargs,
            model_type=ModelType.LLM,
        )
        async for text in response:
            if text:
                yield text


class GoogleGenerativeChatStreamer(ChatStreamer):
    provider = "google"

    def __init__(self, *, model: str, model_config: MODEL_CFG):
        import google.generativeai as genai
        from google.generativeai.types import GenerationConfig

        genai.configure(api_key=GOOGLE_API_KEY)

        self.model_name = model
        self.client = genai.GenerativeModel(
            model_name=model,
            generation_config=GenerationConfig(
                temperature=model_config.get("temperature"),
                top_p=model_config.get("top_p"),
                top_k=model_config.get("top_k"),
                # Without a cap, a degenerate/repetitive stream (a known LLM
                # failure mode) runs until the API's own default limit —
                # observed producing single pages over 1M characters that
                # corrupt surrounding markdown tables and Mermaid blocks.
                max_output_tokens=model_config.get("max_output_tokens", 8192),
            ),
        )

    async def respond_stream(self, prompt: str) -> AsyncIterator[str]:
        response = await self.client.generate_content_async(prompt, stream=True)
        usage = None
        async for chunk in response:
            # Gemini reports cumulative usage on streamed chunks; the last
            # one carries the final totals for the call.
            usage = getattr(chunk, "usage_metadata", None) or usage
            # `chunk.text` is a property that RAISES (not just absent) when a
            # chunk has no valid Part -- a known Gemini streaming quirk, seen
            # even on a normal finish_reason. `hasattr` does not protect
            # against this: it only swallows AttributeError, and this raises
            # ValueError, which previously propagated out of the whole
            # stream and got woven into page content as literal error text
            # by research.py's catch-all fallback. Skip the malformed chunk
            # and keep streaming instead.
            try:
                text = chunk.text
            except ValueError:
                continue
            if text:
                yield text
        if usage is not None:
            prompt = getattr(usage, "prompt_token_count", 0) or 0
            output = getattr(usage, "candidates_token_count", 0) or 0
            # The legacy google.generativeai SDK has no thoughts_token_count
            # field, but total_token_count still includes billed thinking
            # tokens, so derive them from the remainder.
            total = getattr(usage, "total_token_count", 0) or 0
            thinking = getattr(usage, "thoughts_token_count", 0) or max(
                0, total - prompt - output
            )
            record_usage(
                self.model_name,
                prompt_tokens=prompt,
                output_tokens=output,
                thinking_tokens=thinking,
            )


def claude_daily_limit() -> float:
    try:
        return float(os.environ.get("NEO_KT_DAILY_LIMIT_USD") or DEFAULT_CLAUDE_DAILY_LIMIT_USD)
    except ValueError:
        return DEFAULT_CLAUDE_DAILY_LIMIT_USD


class AnthropicChatStreamer(ChatStreamer):
    """Claude through the Messages API, with the key the LLM gateway holds."""

    provider = "anthropic"

    def __init__(self, *, model: str, model_config: MODEL_CFG):
        # No temperature, top_p, top_k or thinking budget: these models answer
        # 400 to all of them. ``effort`` is the one control, and max_tokens
        # includes the thinking.
        self.model = model
        self.max_tokens = int(model_config["max_tokens"])
        self.effort = str(model_config.get("effort", "low"))

    async def respond_stream(self, prompt: str) -> AsyncIterator[str]:
        key = os.environ.get("ANTHROPIC_API_KEY")
        if not key:
            raise ChatAccountError("ANTHROPIC_API_KEY is not set.")
        limit = claude_daily_limit()
        if claude_ledger.spent() >= limit:
            raise ChatAccountError(
                f"Knowledge reached its daily Claude spending limit (${limit:g}). "
                "It resets at midnight UTC."
            )

        # The gateway's own rule: another Claude takes over a declined request.
        extra = {"model": self.model}
        headers: dict[str, str] = {}
        llm_gateway.fall_back_when_declined(extra, headers)
        del extra["model"]

        served, stop_reason, used = self.model, None, {}
        try:
            async with anthropic.AsyncAnthropic(
                api_key=key, base_url=llm_gateway.UPSTREAM, timeout=600
            ) as client:
                events = await client.messages.create(
                    model=self.model,
                    max_tokens=self.max_tokens,
                    messages=[{"role": "user", "content": prompt}],
                    output_config={"effort": self.effort},
                    stream=True,
                    extra_headers=headers,
                    extra_body=extra,
                )
                async for event in events:
                    if event.type == "message_start":
                        served = event.message.model or served
                        used.update(event.message.usage.model_dump(exclude_none=True))
                    elif event.type == "message_delta":
                        stop_reason = event.delta.stop_reason
                        used.update(event.usage.model_dump(exclude_none=True))
                    elif (
                        event.type == "content_block_delta"
                        and event.delta.type == "text_delta"
                    ):
                        yield event.delta.text
        except anthropic.APIStatusError as error:
            message = _claude_error_text(error)
            if error.status_code in (401, 403) or "credit balance" in message:
                raise ChatAccountError(message) from None
            raise ChatProviderError(
                message, permanent=error.status_code in (400, 404, 413)
            ) from None
        except anthropic.APIConnectionError:
            raise ChatProviderError("Claude could not be reached.") from None
        finally:
            # Also when the reader hangs up: those tokens are billed.
            if used:
                self._record(served, used)

        if stop_reason == "refusal":
            raise ChatProviderError(
                "Claude's safety filter declined this request.", permanent=True
            )
        if stop_reason == "max_tokens":
            logger.warning("%s stopped at its %d token limit", served, self.max_tokens)

    @staticmethod
    def _record(model: str, used: dict) -> None:
        claude_ledger.add(model, used)
        prompt_tokens = sum(
            used.get(name) or 0
            for name in (
                "input_tokens",
                "cache_read_input_tokens",
                "cache_creation_input_tokens",
            )
        )
        # Claude counts its thinking inside output_tokens.
        record_usage(
            model, prompt_tokens=prompt_tokens, output_tokens=used.get("output_tokens") or 0
        )


def _claude_error_text(error: anthropic.APIStatusError) -> str:
    """Anthropic's own sentence, which names neither the key nor the prompt."""
    body = error.body if isinstance(error.body, dict) else {}
    detail = body.get("error")
    message = detail.get("message") if isinstance(detail, dict) else None
    return f"{error.status_code} {message or 'Claude refused the request.'}"


class _ClaudeFallbackStreamer(ChatStreamer):
    """Another provider, with Claude standing in when it fails before answering."""

    def __init__(self, first: ChatStreamer, name: str, model: str):
        self.first = first
        self.provider = name
        self.error_hint = first.error_hint
        self.claude_model = model

    async def respond_stream(self, prompt: str) -> AsyncIterator[str]:
        sent = False
        if not providers.is_refused(self.provider):
            try:
                async for chunk in self.first.respond_stream(prompt):
                    sent = True
                    yield chunk
                return
            except Exception as error:  # noqa: BLE001 - every SDK has its own types
                if sent:
                    raise
                logger.warning(
                    "%s failed (%s), answering with Claude", self.provider, type(error).__name__
                )
                providers.mark_refused(self.provider)
        self.provider = providers.CLAUDE
        self.error_hint = None
        model_config = get_model_config(providers.CLAUDE, self.claude_model)["model_kwargs"]
        claude = AnthropicChatStreamer(model=self.claude_model, model_config=model_config)
        async for chunk in claude.respond_stream(prompt):
            yield chunk


class AnthropicBedrockChatStreamer(ChatStreamer):
    provider = "anthropic_bedrock"

    def __init__(self, *, model: str, model_config: MODEL_CFG):
        from api.config import (
            AWS_ACCESS_KEY_ID,
            AWS_REGION,
            AWS_SECRET_ACCESS_KEY,
            AWS_SESSION_TOKEN,
        )

        from ..clients.anthropic import AnthropicBedrockClient

        self.client = AnthropicBedrockClient(
            aws_access_key_id=AWS_ACCESS_KEY_ID,
            aws_session_token=AWS_SESSION_TOKEN,
            aws_secret_access_key=AWS_SECRET_ACCESS_KEY,
            aws_region=AWS_REGION,
        )

        self.model_kwargs = {
            "model": model,
            "stream": True,
            "max_tokens": model_config["max_tokens"],  # max_tokens must exist
        }
        for key in (
            "temperature",
            "top_p",
        ):
            if key in model_config:
                self.model_kwargs[key] = model_config[key]

    async def respond_stream(self, prompt: str) -> AsyncIterator[str]:
        api_kwargs = self.client.convert_inputs_to_api_kwargs(
            input=prompt,
            model_kwargs=self.model_kwargs,
            model_type=ModelType.LLM,
        )

        response = await self.client.acall(
            api_kwargs=api_kwargs,
            model_type=ModelType.LLM,
        )
        async for chunk in response:
            if chunk.type == "content_block_delta" and chunk.delta.type == "text_delta":
                yield chunk.delta.text
