"""NeoDevX LLM gateway: Claude for the agent server, without the key on it.

The agent server runs code for its users and hands saved model profiles back
to the browser in plain text, so a provider key stored there is not a secret.
This service runs neither: it holds the Anthropic key, and the agent server's
profiles carry only a gateway token, which

  * reaches the Messages API and nothing else on the account;
  * reaches only the model families listed in ``PRICES``;
  * stops at a daily spending limit;
  * can be replaced without touching the Anthropic key.

Environment (Fly secrets, set by .github/workflows/fly-deploy.yml):
  ANTHROPIC_API_KEY, NEO_LLM_GATEWAY_TOKEN, NEO_LLM_DAILY_LIMIT_USD (optional).
Without the first two the routes answer 503.
"""

import hmac
import json
import os
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Callable

import aiohttp
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, Response, StreamingResponse

from api.logger import get_logger

logger = get_logger(__name__)

router = APIRouter(prefix="/llm/anthropic", tags=["llm-gateway"])

UPSTREAM = "https://api.anthropic.com"
DEFAULT_VERSION = "2023-06-01"
DEFAULT_DAILY_LIMIT_USD = 50.0
MAX_BODY_BYTES = 32 * 1024 * 1024
# Long agent steps (a whole file written in one call) take minutes.
TIMEOUT = aiohttp.ClientTimeout(total=1200, sock_connect=20, sock_read=1200)
FORWARDED_HEADERS = ("anthropic-version", "anthropic-beta")

# USD per million tokens: input, output, cache read. A cache write is billed
# at 1.25x input (2x for the one-hour cache). Longest prefix wins.
PRICES: dict[str, tuple[float, float, float]] = {
    "claude-fable-5-2": (8.0, 40.0, 0.20),
    "claude-opus-5-5": (4.0, 20.0, 0.20),
    "claude-opus-5": (5.0, 25.0, 0.50),
    "claude-opus-4-": (5.0, 25.0, 0.50),
    "claude-sonnet-5-5": (2.0, 10.0, 0.10),
    "claude-sonnet-5": (2.0, 10.0, 0.20),
    "claude-sonnet-4-6": (3.0, 15.0, 0.30),
    "claude-haiku-5-5": (0.10, 0.50, 0.01),
    "claude-haiku-4-5": (1.0, 5.0, 0.10),
}
# These models sign each thinking block together with everything before it, and
# refuse the whole request ("bound to a different conversation") once earlier
# history looks different. The agent runtime does change it: a message that
# arrives while a tool runs is merged into an earlier turn. Asking for the
# affected blocks to be dropped keeps the conversation alive; without it one
# such message ends it for good.
BINDING_MODELS = (
    "claude-fable-5-2",
    "claude-opus-5-5",
    "claude-sonnet-5-5",
    "claude-haiku-5-5",
)
BINDING_BETA = "thinking-binding-controls-2026-08-01"

# Safety classifiers sometimes decline ordinary work (a file that mentions
# dumping the environment is enough). The answer is then empty and the agent
# goes silent, so these models hand a declined request to another Claude.
# Haiku 5.5 has no server-side fallback.
FALLBACK_MODELS = (
    "claude-fable-5-2",
    "claude-opus-5-5",
    "claude-opus-5",
    "claude-sonnet-5-5",
)
FALLBACK_BETA = "server-side-fallback-2026-07-01"

# Haiku 5.5 costs five times as much once a prompt passes 100K tokens.
HAIKU_LONG_PROMPT_TOKENS = 100_000


def price_key(model: str) -> str | None:
    matches = [prefix for prefix in PRICES if model.startswith(prefix)]
    return max(matches, key=len) if matches else None


def cost_of(model: str, usage: dict[str, Any]) -> float:
    key = price_key(model)
    if key is None:
        return 0.0
    price_in, price_out, price_read = PRICES[key]
    fresh = usage.get("input_tokens") or 0
    read = usage.get("cache_read_input_tokens") or 0
    written = usage.get("cache_creation_input_tokens") or 0
    detail = usage.get("cache_creation") or {}
    hour = min(detail.get("ephemeral_1h_input_tokens") or 0, written)
    total = (
        fresh * price_in
        + read * price_read
        + (written - hour) * price_in * 1.25
        + hour * price_in * 2
        + (usage.get("output_tokens") or 0) * price_out
    ) / 1_000_000
    if key == "claude-haiku-5-5" and fresh + read + written > HAIKU_LONG_PROMPT_TOKENS:
        total *= 5
    return total


def _today() -> str:
    return datetime.now(timezone.utc).date().isoformat()


@dataclass
class Ledger:
    """Spend since midnight UTC. In memory: a restart starts a new count."""

    today: Callable[[], str] = _today
    day: str = ""
    usd: float = 0.0
    calls: int = 0
    by_model: dict[str, float] = field(default_factory=dict)

    def _roll(self) -> None:
        day = self.today()
        if day != self.day:
            self.day, self.usd, self.calls, self.by_model = day, 0.0, 0, {}

    def add(self, model: str, usage: dict[str, Any]) -> None:
        self._roll()
        cost = cost_of(model, usage)
        self.usd += cost
        self.calls += 1
        key = price_key(model) or model
        self.by_model[key] = self.by_model.get(key, 0.0) + cost

    def spent(self) -> float:
        self._roll()
        return self.usd


ledger = Ledger()


def daily_limit() -> float:
    try:
        return float(os.environ.get("NEO_LLM_DAILY_LIMIT_USD") or DEFAULT_DAILY_LIMIT_USD)
    except ValueError:
        return DEFAULT_DAILY_LIMIT_USD


def _error(status: int, kind: str, message: str) -> JSONResponse:
    """Anthropic's own error shape, so every client shows the message."""
    return JSONResponse(
        {"type": "error", "error": {"type": kind, "message": message}},
        status_code=status,
    )


def _refuse(request: Request) -> JSONResponse | None:
    token = os.environ.get("NEO_LLM_GATEWAY_TOKEN", "")
    if not token or not os.environ.get("ANTHROPIC_API_KEY"):
        return _error(503, "api_error", "The Claude gateway is not configured.")
    sent = request.headers.get("x-api-key") or request.headers.get(
        "authorization", ""
    ).removeprefix("Bearer ")
    if not hmac.compare_digest(sent.encode(), token.encode()):
        return _error(401, "authentication_error", "Invalid gateway token.")
    return None


def _headers(request: Request) -> dict[str, str]:
    headers = {
        "x-api-key": os.environ["ANTHROPIC_API_KEY"],
        "content-type": "application/json",
        "anthropic-version": DEFAULT_VERSION,
    }
    for name in FORWARDED_HEADERS:
        if request.headers.get(name):
            headers[name] = request.headers[name]
    return headers


def _add_beta(headers: dict[str, str], beta: str) -> None:
    betas = [b.strip() for b in headers.get("anthropic-beta", "").split(",") if b.strip()]
    if beta not in betas:
        headers["anthropic-beta"] = ",".join([*betas, beta])


def fall_back_when_declined(payload: dict[str, Any], headers: dict[str, str]) -> bool:
    """Asks for another model when the first one declines. True when changed."""
    if "fallbacks" in payload or not str(payload.get("model", "")).startswith(FALLBACK_MODELS):
        return False
    payload["fallbacks"] = "default"
    _add_beta(headers, FALLBACK_BETA)
    return True


def declined(answer: dict[str, Any]) -> bool:
    return answer.get("stop_reason") == "refusal" and not answer.get("content")


def tolerate_edited_history(payload: dict[str, Any], headers: dict[str, str]) -> bool:
    """Asks for mismatched thinking blocks to be dropped. True when changed."""
    # Thinking is on when the field is left out on these models; any other
    # type ("disabled", "between_tools") does not take the setting.
    thinking = payload.get("thinking") or {"type": "adaptive"}
    if (
        not str(payload.get("model", "")).startswith(BINDING_MODELS)
        or not isinstance(thinking, dict)
        or thinking.get("type") != "adaptive"
        or "block_binding" in thinking
    ):
        return False
    payload["thinking"] = {
        **thinking,
        "block_binding": {"prefix_mismatch_behavior": "drop_block"},
    }
    _add_beta(headers, BINDING_BETA)
    return True


class StreamUsage:
    """Collects the usage fields out of a server-sent event stream."""

    def __init__(self) -> None:
        self.usage: dict[str, Any] = {}
        self.model = ""
        self._tail = b""

    def feed(self, chunk: bytes) -> None:
        *lines, self._tail = (self._tail + chunk).split(b"\n")
        for line in lines:
            if not line.startswith(b"data:") or b'"usage"' not in line:
                continue
            try:
                event = json.loads(line[5:])
            except ValueError:
                continue
            message = event.get("message") or {}
            self.model = message.get("model") or self.model
            found = event.get("usage") or message.get("usage")
            if found:
                self.usage.update({k: v for k, v in found.items() if v is not None})


@router.get("/usage")
async def usage(request: Request) -> Response:
    if refusal := _refuse(request):
        return refusal
    return JSONResponse(
        {
            "day": _today(),
            "spent_usd": round(ledger.spent(), 4),
            "limit_usd": daily_limit(),
            "calls": ledger.calls,
            "by_model": {k: round(v, 4) for k, v in ledger.by_model.items()},
        }
    )


@router.post("/v1/messages")
@router.post("/v1/messages/count_tokens")
async def messages(request: Request) -> Response:
    if refusal := _refuse(request):
        return refusal
    body = await request.body()
    if len(body) > MAX_BODY_BYTES:
        return _error(413, "request_too_large", "Request exceeds 32 MB.")
    try:
        payload = json.loads(body)
        model = str(payload.get("model") or "")
    except (ValueError, AttributeError):
        return _error(400, "invalid_request_error", "Body must be a JSON object.")
    if price_key(model) is None:
        return _error(400, "invalid_request_error", f"Model not available here: {model!r}.")

    counting = request.url.path.endswith("/count_tokens")
    limit = daily_limit()
    if not counting and ledger.spent() >= limit:
        # 400, like Anthropic's own "credit balance is too low": a 429 would
        # make clients retry for minutes before anyone sees the reason.
        return _error(
            400,
            "invalid_request_error",
            f"Neo's daily Claude spending limit (${limit:g}) is reached. "
            "It resets at midnight UTC.",
        )

    headers = _headers(request)
    if not counting and (
        tolerate_edited_history(payload, headers)
        | fall_back_when_declined(payload, headers)
    ):
        body = json.dumps(payload).encode()

    path = "/v1/messages/count_tokens" if counting else "/v1/messages"
    session = aiohttp.ClientSession(timeout=TIMEOUT)
    try:
        upstream = await session.post(UPSTREAM + path, data=body, headers=headers)
    except (aiohttp.ClientError, TimeoutError) as error:
        await session.close()
        logger.warning("Claude gateway: upstream unreachable: %s", type(error).__name__)
        return _error(502, "api_error", "Claude could not be reached.")

    passed = {
        name: value
        for name, value in upstream.headers.items()
        if name.lower() in ("retry-after", "request-id")
        or name.lower().startswith("anthropic-ratelimit")
    }
    media_type = upstream.headers.get("content-type", "application/json")

    if payload.get("stream") and upstream.status == 200:

        async def relay():
            seen = StreamUsage()
            try:
                async for chunk in upstream.content.iter_any():
                    seen.feed(chunk)
                    yield chunk
            finally:
                # Also when the client hangs up: those tokens are billed.
                ledger.add(seen.model or model, seen.usage)
                upstream.release()
                await session.close()

        return StreamingResponse(relay(), headers=passed, media_type=media_type)

    try:
        answer = await upstream.read()
    except (aiohttp.ClientError, TimeoutError):
        return _error(502, "api_error", "Claude closed the connection early.")
    finally:
        upstream.release()
        await session.close()
    if upstream.status == 200 and not counting:
        try:
            parsed = json.loads(answer)
            # A fallback is billed at the rate of the model that answered.
            ledger.add(parsed.get("model") or model, parsed.get("usage") or {})
        except (ValueError, AttributeError):
            logger.warning("Claude gateway: answer without usage")
            parsed = {}
        if declined(parsed):
            return _error(
                400,
                "invalid_request_error",
                "Claude's safety filter declined this request, so there is no answer. "
                "Rephrase it, or switch this chat to another model.",
            )
    return Response(answer, status_code=upstream.status, headers=passed, media_type=media_type)
