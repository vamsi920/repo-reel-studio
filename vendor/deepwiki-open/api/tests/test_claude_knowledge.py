"""Knowledge, Ask and KT on Claude, with no working Google key.

Claude is a local stand-in HTTP server and Google is a stub that counts calls,
so nothing here reaches a real model.
"""

import asyncio
import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api import providers
from api import config as api_config
from api.chat import _stream
from api.clients import GoogleEmbedderClient
from api.rag.lexical import rank
from api.rag.pipeline import get_repo_db
from api.repository import Repo
from api.routers import chat, llm_gateway as gw
from api.schemas import ChatCompletionRequest
from adalflow.core.types import Document

KEY = "real-provider-key"
SONNET, HAIKU, OPUS = "claude-sonnet-5-5", "claude-haiku-5-5", "claude-opus-5-5"


def sse(text="Claude says hi", stop="end_turn"):
    events = [
        {"type": "message_start", "message": {
            "id": "m", "type": "message", "role": "assistant", "content": [],
            "model": SONNET, "stop_reason": None, "stop_sequence": None,
            "usage": {"input_tokens": 1000, "output_tokens": 1}}},
        {"type": "content_block_start", "index": 0, "content_block": {"type": "thinking", "thinking": "", "signature": ""}},
        {"type": "content_block_delta", "index": 0, "delta": {"type": "thinking_delta", "thinking": "SECRET THOUGHT"}},
        {"type": "content_block_stop", "index": 0},
    ]
    if text:
        events += [
            {"type": "content_block_start", "index": 1, "content_block": {"type": "text", "text": ""}},
            {"type": "content_block_delta", "index": 1, "delta": {"type": "text_delta", "text": text}},
            {"type": "content_block_stop", "index": 1},
        ]
    events += [
        {"type": "message_delta", "delta": {"stop_reason": stop, "stop_sequence": None}, "usage": {"output_tokens": 1000}},
        {"type": "message_stop"},
    ]
    return "".join(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n" for e in events).encode()


@pytest.fixture
def claude(monkeypatch):
    """Stand-in for api.anthropic.com. ``seen`` holds requests, ``plan`` the answer."""

    class State:
        seen: list = []
        status = 200
        body = sse()

    state = State()
    state.seen = []

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["content-length"])))
            state.seen.append({"headers": {k.lower(): v for k, v in self.headers.items()}, "body": body})
            self.send_response(state.status)
            self.send_header("content-type", "text/event-stream" if state.status == 200 else "application/json")
            self.send_header("content-length", str(len(state.body)))
            self.end_headers()
            self.wfile.write(state.body)

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setattr(gw, "UPSTREAM", f"http://127.0.0.1:{server.server_port}")
    yield state
    server.shutdown()


@pytest.fixture(autouse=True)
def world(monkeypatch, tmp_path):
    for names in providers.PROVIDER_KEYS.values():
        for name in names:
            monkeypatch.delenv(name, raising=False)
    monkeypatch.delenv("NEO_KT_DAILY_LIMIT_USD", raising=False)
    # Who may ask is test_sign_in.py.
    monkeypatch.setenv("DEEPWIKI_ALLOW_ANONYMOUS", "1")
    monkeypatch.setenv("ANTHROPIC_API_KEY", KEY)
    monkeypatch.setattr(api_config, "EMBEDDER_TYPE", "none")
    monkeypatch.setattr(_stream, "claude_ledger", gw.Ledger())
    monkeypatch.setattr(Repo.__init__, "__defaults__", (str(tmp_path / "index"), None))
    providers.forget_refusals()
    yield
    providers.forget_refusals()


@pytest.fixture
def repo(tmp_path):
    root = tmp_path / "shop"
    (root / "src").mkdir(parents=True)
    (root / "README.md").write_text("# Shop\n\nA small online shop.\n")
    (root / "src/pricing.py").write_text(
        "def applyLoyaltyDiscount(total):\n    return total * 0.9\n"
    )
    (root / "src/mail.py").write_text("def send_receipt(order):\n    return 'sent'\n")
    return root


@pytest.fixture
def client():
    app = FastAPI()
    app.include_router(chat.router)
    with TestClient(app) as test_client:
        yield test_client


def ask(client, repo, question="How is the loyalty discount applied?", **body):
    return client.post(
        "/chat/completions/stream",
        json={
            "repo_url": str(repo),
            "type": "local",
            "messages": [{"role": "user", "content": question}],
            **body,
        },
    )


class BrokenGoogle:
    """A Google account that refuses every call, embeddings and chat alike."""

    def __init__(self, monkeypatch):
        self.embeddings = self.chats = 0
        monkeypatch.setenv("GOOGLE_API_KEY", "dead-key")

        def embed(_self, api_kwargs={}, model_type=None):
            self.embeddings += 1
            raise RuntimeError("429 credits are depleted")

        async def respond(_self, prompt):
            self.chats += 1
            raise RuntimeError("429 credits are depleted")
            yield

        monkeypatch.setattr(GoogleEmbedderClient, "call", embed)
        monkeypatch.setattr(_stream.GoogleGenerativeChatStreamer, "respond_stream", respond)


# --- Which provider answers --------------------------------------------------


@pytest.mark.parametrize(
    "sent, expected",
    [
        ({}, ("anthropic", SONNET)),
        ({"provider": "google", "model": "gemini-2.5-pro"}, ("anthropic", SONNET)),
        ({"provider": "google", "model": "gemini-2.5-flash"}, ("anthropic", HAIKU)),
        ({"provider": "openai", "model": "gpt-5"}, ("anthropic", SONNET)),
        ({"provider": "made-up"}, ("anthropic", SONNET)),
        ({"provider": "anthropic", "model": OPUS}, ("anthropic", OPUS)),
        ({"provider": "anthropic", "model": f"anthropic/{HAIKU}"}, ("anthropic", HAIKU)),
        # Not on the list: too expensive for this service.
        ({"provider": "anthropic", "model": "claude-fable-5-2"}, ("anthropic", SONNET)),
    ],
)
def test_requests_without_a_usable_provider_go_to_claude(sent, expected):
    request = ChatCompletionRequest(repo_url="/x", type="local", messages=[], **sent)
    assert (request.provider, request.model) == expected


def test_google_is_used_when_asked_for_and_keyed(monkeypatch):
    monkeypatch.setenv("GOOGLE_API_KEY", "k")
    asked = ChatCompletionRequest(repo_url="/x", messages=[], provider="google", model="gemini-2.5-pro")
    unasked = ChatCompletionRequest(repo_url="/x", messages=[])
    assert (asked.provider, asked.model) == ("google", "gemini-2.5-pro")
    assert unasked.provider == "anthropic"


def test_without_an_anthropic_key_a_keyed_google_still_serves(monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY")
    monkeypatch.setenv("GOOGLE_API_KEY", "k")
    request = ChatCompletionRequest(repo_url="/x", messages=[], provider="anthropic", model=SONNET)
    assert (request.provider, request.model) == ("google", None)


# --- Asking a question -------------------------------------------------------


def test_answers_from_the_code_with_no_google_key(client, repo, claude):
    response = ask(client, repo)

    assert response.status_code == 200
    assert response.text == "Claude says hi"
    planner, answer = claude.seen
    assert planner["body"]["model"] == HAIKU
    assert answer["body"]["model"] == SONNET
    assert answer["headers"]["x-api-key"] == KEY
    assert "applyLoyaltyDiscount" in answer["body"]["messages"][0]["content"]


def test_sends_nothing_newer_models_reject(client, repo, claude):
    ask(client, repo)

    for call in claude.seen:
        body = call["body"]
        assert not {"temperature", "top_p", "top_k"} & set(body)
        assert "budget_tokens" not in json.dumps(body.get("thinking", {}))
        assert body["max_tokens"] > 8000
    assert claude.seen[1]["body"]["fallbacks"] == "default"
    assert gw.FALLBACK_BETA in claude.seen[1]["headers"]["anthropic-beta"]


def test_an_open_tab_asking_a_dead_google_gets_claude(client, repo, claude, monkeypatch):
    google = BrokenGoogle(monkeypatch)

    first = ask(client, repo, provider="google", model="gemini-2.5-pro")
    second = ask(client, repo, provider="google", model="gemini-2.5-pro")

    assert first.text == second.text == "Claude says hi"
    assert google.chats == 1


def test_provider_errors_are_readable_and_never_show_the_key(client, repo, claude, caplog):
    claude.status = 400
    claude.body = json.dumps(
        {"type": "error", "error": {"type": "invalid_request_error", "message": "Your credit balance is too low"}}
    ).encode()

    response = ask(client, repo)

    assert "Your credit balance is too low" in response.text
    assert KEY not in response.text + caplog.text
    # Planner once, answer once: asking again cannot change a 400.
    assert len(claude.seen) == 2


def test_a_declined_answer_is_an_error_not_silence(client, repo, claude):
    claude.body = sse(text="", stop="refusal")
    assert "declined" in ask(client, repo).text


def test_the_daily_limit_is_ten_dollars_unless_set():
    assert _stream.claude_daily_limit() == 10


def test_stops_at_its_own_daily_limit(client, repo, claude, monkeypatch):
    monkeypatch.setenv("NEO_KT_DAILY_LIMIT_USD", "0.001")
    before = gw.ledger.spent()

    ask(client, repo)
    calls = len(claude.seen)
    stopped = ask(client, repo)

    assert "daily Claude spending limit" in stopped.text
    assert len(claude.seen) == calls
    # Knowledge must not use up the agents' budget.
    assert gw.ledger.spent() == before


# --- Retrieval without embeddings --------------------------------------------


def test_a_refused_embedder_is_asked_once_and_leaves_a_usable_index(client, repo, claude, monkeypatch):
    google = BrokenGoogle(monkeypatch)
    monkeypatch.setattr(api_config, "EMBEDDER_TYPE", "google")

    answers = [ask(client, repo).text for _ in range(3)]

    assert answers == ["Claude says hi"] * 3
    assert google.embeddings == 1
    assert "applyLoyaltyDiscount" in claude.seen[-1]["body"]["messages"][0]["content"]


def working_embedder(monkeypatch):
    """Embeds by one keyword so nearest-neighbour results are predictable."""
    calls = []
    monkeypatch.setenv("GOOGLE_API_KEY", "k")
    monkeypatch.setattr(api_config, "EMBEDDER_TYPE", "google")

    def embed(_self, api_kwargs={}, model_type=None):
        texts = api_kwargs.get("contents") or [api_kwargs["content"]]
        calls.append(texts)
        return {"embedding": [[1.0, 0.0] if "receipt" in t else [0.0, 1.0] for t in texts]}

    monkeypatch.setattr(GoogleEmbedderClient, "call", embed)
    return calls


def prepared(repo):
    from api.rag import RAG

    rag = RAG(provider="anthropic", model=SONNET)
    rag.prepare_retriever(str(repo), "local")
    return rag


def paths(rag, question):
    return [d.meta_data["file_path"] for d in rag(question)[0].documents]


def test_good_indexes_keep_working_and_survive_losing_the_embedder(repo, monkeypatch):
    calls = working_embedder(monkeypatch)
    assert paths(prepared(repo), "receipt")[0] == "src/mail.py"
    indexing_calls = len(calls)

    # Cached: only the question is embedded.
    assert paths(prepared(repo), "receipt")[0] == "src/mail.py"
    assert len(calls) == indexing_calls + 1

    google = BrokenGoogle(monkeypatch)
    assert paths(prepared(repo), "loyalty discount")[0] == "src/pricing.py"
    asked = google.embeddings
    assert paths(prepared(repo), "loyalty discount")[0] == "src/pricing.py"
    assert google.embeddings == asked


def test_an_index_built_without_embeddings_is_upgraded_once_they_work(repo, monkeypatch):
    prepared(repo)
    assert get_repo_db(Repo(str(repo), "local"))

    calls = working_embedder(monkeypatch)
    rag = prepared(repo)

    assert calls
    assert all(len(d.vector) == 2 for d in rag.transformed_docs)


def test_a_half_embedded_repository_is_not_kept(repo, monkeypatch):
    monkeypatch.setenv("GOOGLE_API_KEY", "k")
    monkeypatch.setattr(api_config, "EMBEDDER_TYPE", "google")
    monkeypatch.setitem(api_config.configs["embedder_google"], "batch_size", 1)
    seen = []

    def embed(_self, api_kwargs={}, model_type=None):
        seen.append(1)
        if len(seen) > 2:
            raise RuntimeError("429")
        return {"embedding": [1.0, 0.0]}

    monkeypatch.setattr(GoogleEmbedderClient, "call", embed)

    assert len({d.meta_data["file_path"] for d in prepared(repo).transformed_docs}) == 3


def docs(**files):
    return [Document(text=text, meta_data={"file_path": path.replace("__", "/")}) for path, text in files.items()]


def test_keyword_ranking_reads_identifiers_and_paths_and_is_stable():
    corpus = docs(
        a="the the the order total",
        b="class UserSessionStore: pass",
        auth__session="def load(): pass",
        c="unrelated words",
    )
    first = rank("Where is the user session stored?", corpus, 20)

    assert first == rank("Where is the user session stored?", corpus, 20)
    assert first[0][0] == 1
    assert [i for i, _ in first] == [1, 2]


def test_a_question_without_keywords_still_gets_the_readme():
    corpus = docs(src="x = 1") + [Document(text="# Shop", meta_data={"file_path": "README.md"})]
    assert rank("What is this?", corpus, 20)[0][0] == 1


@pytest.mark.parametrize(
    "error, kept",
    [
        (_stream.ChatAccountError("credit balance is too low"), False),
        (RuntimeError("stream dropped"), True),
    ],
)
def test_a_wiki_is_not_saved_full_of_billing_errors(monkeypatch, error, kept):
    from api.services.wiki import tasks
    from api.schemas import WikiPage

    async def fail(task, page):
        raise error

    monkeypatch.setattr(tasks, "_generate_page", fail)
    monkeypatch.setattr(tasks, "WIKI_PAGE_RETRIES", 0)
    page = WikiPage(id="p", title="P", content="", filePaths=[], importance="high", relatedPages=[])

    if kept:
        assert "stream dropped" in asyncio.run(tasks._generate_page_with_retry(None, page)).content
    else:
        with pytest.raises(_stream.ChatAccountError):
            asyncio.run(tasks._generate_page_with_retry(None, page))
