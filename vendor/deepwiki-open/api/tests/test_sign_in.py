"""Nobody spends the Claude key, or reads a repository, without a sign-in.

Supabase is a local stand-in that counts questions; no model is called.
"""

import asyncio
import base64
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from api import sign_in
from api.main import app
from api.routers import chat, codemap, repo, wiki

ORIGIN = "https://neo.neodevx.com"
PERSON = {"id": "u1", "email": "a@b.co", "email_confirmed_at": "2026-01-01", "is_anonymous": False}

# Everything that can reach a paid model or repository content.
GUARDED = [
    ("POST", "/chat/completions/stream"),
    ("POST", "/wiki/tasks"),
    ("POST", "/codemap/stream"),
    ("POST", "/repo/prepare"),
    ("GET", "/codemap/file?repo_url=/etc&type=local&file_path=hosts"),
    ("GET", "/local_repo/structure?path=/etc"),
    ("GET", "/api/wiki_cache?owner=a&repo=b&repo_type=github&language=en"),
    ("DELETE", "/api/wiki_cache?owner=a&repo=b&repo_type=github&language=en"),
    ("GET", "/api/processed_projects"),
    ("GET", "/wiki/tasks"),
    ("GET", "/wiki/tasks/x"),
    ("GET", "/wiki/tasks/x/stream"),
]
OPEN = {
    ("GET", "/"), ("GET", "/health"), ("GET", "/lang/config"), ("GET", "/models/config"),
    ("GET", "/auth/status"), ("POST", "/auth/validate"), ("GET", "/repo/index/status"),
    ("POST", "/export/wiki"),
    # Their own token, see test_llm_gateway.py.
    ("GET", "/llm/anthropic/usage"), ("POST", "/llm/anthropic/v1/messages"),
    ("POST", "/llm/anthropic/v1/messages/count_tokens"),
}


def token(seconds=3600, name="t"):
    part = lambda value: base64.urlsafe_b64encode(json.dumps(value).encode()).decode().rstrip("=")
    return f"{part({'alg': 'x'})}.{part({'exp': time.time() + seconds, 'n': name})}.sig"


@pytest.fixture
def supabase(monkeypatch):
    class State:
        status, user = 200, PERSON

    state = State()
    state.seen = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            state.seen.append((self.path, self.headers["apikey"], self.headers["authorization"]))
            body = json.dumps(state.user).encode()
            self.send_response(state.status)
            self.send_header("content-length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setenv("SUPABASE_URL", f"http://127.0.0.1:{server.server_port}/")
    monkeypatch.setenv("SUPABASE_PUBLISHABLE_KEY", "public")
    monkeypatch.delenv("DEEPWIKI_ALLOW_ANONYMOUS", raising=False)
    sign_in.forget_people()
    yield state
    server.shutdown()


@pytest.fixture
def client():
    return TestClient(app)


def verify(value):
    return asyncio.run(sign_in.verify(value))


def refusal(value):
    with pytest.raises(HTTPException) as caught:
        verify(value)
    return caught.value.status_code


@pytest.mark.parametrize("method, path", GUARDED)
def test_is_closed_without_a_sign_in(client, supabase, method, path):
    assert client.request(method, path, json={}).status_code == 401
    assert client.request(method, path, json={}, headers={"authorization": "Bearer nonsense"}).status_code == 401
    assert supabase.seen == []


def test_every_route_is_guarded_or_listed_as_open():
    def routes(module):
        return {(m, r.path) for r in module.router.routes for m in (getattr(r, "methods", None) or {"WS"})}

    guarded = {(m, p.split("?")[0].replace("/x", "/{task_id}")) for m, p in GUARDED}
    sockets = {("WS", "/ws/chat"), ("WS", "/ws/codemap")}
    for module in (chat, codemap, repo, wiki):
        assert routes(module) <= guarded | sockets | OPEN


@pytest.mark.parametrize("path", ["/ws/chat", "/ws/codemap"])
def test_sockets_are_closed_without_a_sign_in(client, supabase, path):
    with pytest.raises(WebSocketDisconnect) as closed, client.websocket_connect(path):
        pass
    assert closed.value.code == 1008


def test_a_signed_in_person_gets_through(client, supabase):
    person = token()
    headers = {"authorization": f"Bearer {person}"}

    # Past the door: the request itself is now what is wrong.
    body = {"repo_url": "/x", "type": "local", "token": "repo-token", "messages": []}
    response = client.post("/chat/completions/stream", json=body, headers=headers)
    assert (response.status_code, response.json()["detail"]) == (400, "No messages provided")
    with client.websocket_connect("/ws/chat", headers=headers) as socket:
        socket.send_json(body)
        assert "No messages" in socket.receive_text()

    # Asked once, about the person's token and never the repository's.
    assert supabase.seen == [("/auth/v1/user", "public", f"Bearer {person}")]


def test_a_repository_token_is_not_a_sign_in(client, supabase):
    body = {"repo_url": "/x", "type": "local", "token": token(), "messages": []}
    assert client.post("/chat/completions/stream", json=body).status_code == 401


@pytest.mark.parametrize(
    "user",
    [
        {**PERSON, "is_anonymous": True},
        {**PERSON, "email": ""},
        {**PERSON, "email_confirmed_at": None},
        [],
    ],
)
def test_refuses_accounts_without_a_confirmed_address(supabase, user):
    supabase.user = user
    assert refusal(token()) == 401


def test_refuses_what_supabase_refuses_and_expired_tokens(supabase):
    assert refusal(token(-1)) == 401
    assert supabase.seen == []
    supabase.status = 403
    assert refusal(token()) == 401


def test_stays_closed_when_the_sign_in_cannot_be_checked(supabase, monkeypatch):
    supabase.status = 500
    assert refusal(token()) == 503
    monkeypatch.setenv("SUPABASE_URL", "http://127.0.0.1:1")
    assert refusal(token()) == 503
    monkeypatch.delenv("SUPABASE_URL")
    assert refusal(token()) == 503


def test_remembers_a_person_briefly_and_never_past_the_token(supabase, monkeypatch):
    now = [time.time()]
    monkeypatch.setattr(sign_in, "_now", lambda: now[0])
    long, short = token(3600, "long"), token(20, "short")

    verify(long), verify(long), verify(short)
    assert len(supabase.seen) == 2
    now[0] += 30
    verify(long)
    assert refusal(short) == 401
    now[0] += 60
    verify(long)
    assert len(supabase.seen) == 3
    assert not any(long in str(key) for key in sign_in._people)


def test_memory_is_bounded(supabase, monkeypatch):
    monkeypatch.setattr(sign_in, "MAX_REMEMBERED", 2)
    for name in "abc":
        verify(token(name=name))
    assert len(sign_in._people) == 2


@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("GET", "/api/processed_projects"),
        ("GET", "/wiki/tasks"),
        ("GET", "/wiki/tasks?status=completed"),
        ("DELETE", "/api/wiki_cache?owner=a&repo=b&repo_type=github&language=en"),
    ],
)
def test_a_signed_in_person_cannot_list_or_delete_everybodys_wikis(client, supabase, method, path):
    headers = {"authorization": f"Bearer {token()}"}
    assert client.request(method, path, headers=headers).status_code == 403


def test_local_development_can_opt_out(client, supabase, monkeypatch):
    monkeypatch.setenv("DEEPWIKI_ALLOW_ANONYMOUS", "1")
    assert client.get("/wiki/tasks/x").status_code == 404


def test_browsers_may_send_the_header_and_read_the_refusal(client, supabase):
    preflight = client.options(
        "/chat/completions/stream",
        headers={
            "origin": ORIGIN,
            "access-control-request-method": "POST",
            "access-control-request-headers": "authorization,content-type",
        },
    )
    assert preflight.status_code == 200
    assert "authorization" in preflight.headers["access-control-allow-headers"]
    refused = client.post("/chat/completions/stream", json={}, headers={"origin": ORIGIN})
    assert refused.status_code == 401
    assert refused.headers["access-control-allow-origin"]
