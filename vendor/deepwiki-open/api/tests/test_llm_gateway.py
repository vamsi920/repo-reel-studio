"""The Claude gateway against a local stand-in for api.anthropic.com."""

import asyncio
import json

import pytest
from aiohttp import web
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.routers import llm_gateway as gw

TOKEN = "gateway-token"
KEY = "real-provider-key"
USAGE = {"input_tokens": 1000, "output_tokens": 1000}


@pytest.fixture
def seen():
    return []


@pytest.fixture
def client(monkeypatch, seen):
    """Starts the stand-in inside the app's own event loop."""

    async def answer(request: web.Request):
        body = await request.json()
        seen.append({"path": request.path, "headers": dict(request.headers), "body": body})
        if body.get("fail"):
            return web.json_response(
                {"type": "error", "error": {"type": "rate_limit_error", "message": "slow"}},
                status=429,
                headers={"retry-after": "7"},
            )
        if body.get("stream"):
            response = web.StreamResponse(headers={"content-type": "text/event-stream"})
            await response.prepare(request)
            first = {"type": "message_start", "message": {"usage": {"input_tokens": 1000}}}
            last = {"type": "message_delta", "usage": {"output_tokens": 1000}}
            raw = "".join(f"data: {json.dumps(e)}\n\n" for e in (first, last)).encode()
            await response.write(raw[:50])
            await asyncio.sleep(0.01)
            await response.write(raw[50:])
            return response
        if body.get("decline"):
            return web.json_response({"content": [], "stop_reason": "refusal", "usage": {}})
        return web.json_response({"content": [], "usage": USAGE, "model": body.get("served", body["model"])})

    app = FastAPI()
    app.include_router(gw.router)

    async def start():
        stand_in = web.Application()
        stand_in.router.add_post("/{tail:.*}", answer)
        app.state.runner = web.AppRunner(stand_in)
        await app.state.runner.setup()
        site = web.TCPSite(app.state.runner, "127.0.0.1", 0)
        await site.start()
        port = site._server.sockets[0].getsockname()[1]
        monkeypatch.setattr(gw, "UPSTREAM", f"http://127.0.0.1:{port}")

    async def stop():
        await app.state.runner.cleanup()

    app.router.on_startup.append(start)
    app.router.on_shutdown.append(stop)
    monkeypatch.setenv("ANTHROPIC_API_KEY", KEY)
    monkeypatch.setenv("NEO_LLM_GATEWAY_TOKEN", TOKEN)
    monkeypatch.delenv("NEO_LLM_DAILY_LIMIT_USD", raising=False)
    monkeypatch.setattr(gw, "ledger", gw.Ledger())
    with TestClient(app) as test_client:
        yield test_client


def send(client, token=TOKEN, path="/v1/messages", **body):
    return client.post(
        f"/llm/anthropic{path}",
        headers={"x-api-key": token},
        json={"model": "claude-opus-5-5", "messages": [], **body},
    )


def test_swaps_the_token_for_the_key_and_records_the_spend(client, seen):
    response = send(client)

    assert response.status_code == 200
    assert seen[0]["headers"]["x-api-key"] == KEY
    assert TOKEN not in json.dumps(seen)
    assert KEY not in response.text
    assert gw.ledger.spent() == pytest.approx(0.024)


def test_a_wrong_token_never_reaches_the_provider(client, seen):
    assert send(client, token="nope").status_code == 401
    assert send(client, token="").status_code == 401
    assert seen == []


def test_refuses_unlisted_models(client, seen):
    assert send(client, model="some-other-model").status_code == 400
    assert seen == []


def test_stops_at_the_daily_limit_with_a_reason_a_person_can_read(client, seen, monkeypatch):
    monkeypatch.setenv("NEO_LLM_DAILY_LIMIT_USD", "0.02")

    assert send(client).status_code == 200
    stopped = send(client)

    assert stopped.status_code == 400
    assert "daily Claude spending limit ($0.02)" in stopped.json()["error"]["message"]
    assert len(seen) == 1


def test_the_limit_resets_on_a_new_day():
    day = ["2026-01-01"]
    ledger = gw.Ledger(today=lambda: day[0])
    ledger.add("claude-opus-5-5", USAGE)
    day[0] = "2026-01-02"

    assert ledger.spent() == 0


def test_streams_through_and_counts_usage_split_across_chunks(client):
    response = send(client, stream=True)

    assert response.headers["content-type"].startswith("text/event-stream")
    assert "message_delta" in response.text
    assert gw.ledger.spent() == pytest.approx(0.024)


def test_provider_errors_pass_through_with_retry_after(client):
    response = send(client, fail=True)

    assert response.status_code == 429
    assert response.headers["retry-after"] == "7"
    assert gw.ledger.spent() == 0


def test_counting_tokens_is_free(client, seen):
    assert send(client, path="/v1/messages/count_tokens").status_code == 200
    assert seen[0]["path"] == "/v1/messages/count_tokens"
    assert gw.ledger.spent() == 0


def test_prices_cache_reads_writes_and_long_haiku_prompts():
    cached = {
        "input_tokens": 0,
        "cache_read_input_tokens": 1_000_000,
        "cache_creation_input_tokens": 1_000_000,
    }
    assert gw.cost_of("claude-opus-5-5", cached) == pytest.approx(0.20 + 5.0)
    assert gw.cost_of("claude-haiku-5-5", {"input_tokens": 100_000}) == pytest.approx(0.01)
    assert gw.cost_of("claude-haiku-5-5", {"input_tokens": 200_000}) == pytest.approx(0.10)


def test_is_off_until_both_secrets_are_set(client, monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY")
    assert send(client).status_code == 503


def test_a_changed_history_costs_the_reasoning_not_the_conversation(client, seen):
    client.post(
        "/llm/anthropic/v1/messages",
        headers={"x-api-key": TOKEN, "anthropic-beta": "other-beta"},
        json={"model": "claude-fable-5-2", "messages": [], "thinking": {"type": "adaptive", "display": "omitted"}},
    )
    send(client, model="claude-sonnet-5-5")

    with_thinking, without = seen
    drop = {"prefix_mismatch_behavior": "drop_block"}
    assert with_thinking["body"]["thinking"] == {"type": "adaptive", "display": "omitted", "block_binding": drop}
    assert with_thinking["headers"]["anthropic-beta"].startswith(f"other-beta,{gw.BINDING_BETA}")
    assert without["body"]["thinking"] == {"type": "adaptive", "block_binding": drop}


@pytest.mark.parametrize(
    "body",
    [
        {"model": "claude-opus-4-8"},
        {"model": "claude-haiku-5-5", "thinking": {"type": "between_tools"}},
        {"model": "claude-haiku-5-5", "thinking": {"type": "disabled"}},
    ],
)
def test_leaves_requests_alone_that_do_not_take_the_setting(client, seen, body):
    send(client, **body)

    assert seen[0]["body"] == {"messages": [], **body}
    assert "anthropic-beta" not in seen[0]["headers"]


def test_a_declined_request_goes_to_another_model_at_that_models_price(client, seen):
    send(client, model="claude-fable-5-2", served="claude-opus-4-8")
    send(client, model="claude-haiku-5-5")

    assert seen[0]["body"]["fallbacks"] == "default"
    assert gw.FALLBACK_BETA in seen[0]["headers"]["anthropic-beta"]
    assert "fallbacks" not in seen[1]["body"]
    assert gw.ledger.by_model["claude-opus-4-"] == pytest.approx(0.03)


def test_a_request_every_model_declined_is_an_error_people_can_read(client):
    response = send(client, decline=True)

    assert response.status_code == 400
    assert "safety filter declined" in response.json()["error"]["message"]
