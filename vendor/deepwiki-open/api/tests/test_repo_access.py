"""Stored content of a repository is only for people who can read it now.

GitHub is a local stand-in that counts questions; the sign-in has its own tests.
"""

import asyncio
import json
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from api import repo_access
from api.main import app
from api.repository import Repo
from api.routers import chat, codemap, repo
from api.schemas import WikiTaskRequest
from api.services.wiki import io, registry, WikiTask
from api.sign_in import require_person

SHA = "abc123"
HEADER = "x-repository-token"
PRIVATE = {"repo_url": "https://github.com/acme/secret", "type": "github"}
TASK = {**PRIVATE, "owner": "acme", "repo": "secret", "commit_sha": SHA}
CHAT = {**PRIVATE, "messages": [{"role": "user", "content": "hi"}]}


@pytest.fixture
def github(monkeypatch):
    class State:
        limited = None
        redirects = {}

    state = State()
    state.seen = []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            token = self.headers.get("authorization", "").removeprefix("Bearer ")
            state.seen.append((self.path, token))
            status, headers, body = 404, {}, {}
            if state.limited:
                status, headers, body = state.limited
            elif token == "revoked":
                status = 401
            elif self.path in state.redirects:
                status, headers = 301, {"location": state.redirects[self.path]}
            elif self.path.lower() == "/repos/acme/open":
                status, body = 200, {"private": False}
            elif self.path.lower() == "/repos/acme/secret" and token == "reader":
                status, body = 200, {"private": True}
            data = json.dumps(body).encode()
            self.send_response(status)
            for name, value in headers.items():
                self.send_header(name, value)
            self.send_header("content-length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    state.url = f"http://127.0.0.1:{server.server_port}"
    monkeypatch.setattr(repo_access, "GITHUB_API", state.url)
    monkeypatch.delenv("DEEPWIKI_ALLOW_ANONYMOUS", raising=False)
    monkeypatch.delenv("DEEPWIKI_ALLOW_LOCAL_REPOS", raising=False)
    repo_access.forget_readers()
    yield state
    server.shutdown()


@pytest.fixture
def client(monkeypatch, tmp_path):
    """Signed in, with one private and one public wiki stored."""
    monkeypatch.setattr(io, "WIKI_CACHE_DIR", str(tmp_path / "wikicache"))
    (tmp_path / "wikicache").mkdir()
    for name, kind in (("secret", "github"), ("open", "github"), ("secret", "local"), ("secret", "gitlab")):
        (tmp_path / "wikicache" / f"deepwiki_cache_{kind}_acme_{name}_en_{SHA}.json").write_text(
            json.dumps({
                "wiki_structure": {"id": "w", "title": f"About {name}", "description": "", "pages": []},
                "generated_pages": {},
            })
        )
    app.dependency_overrides[require_person] = lambda: None
    yield TestClient(app)
    app.dependency_overrides.clear()


def read(client, name="secret", token=None, **changes):
    params = {"owner": "acme", "repo": name, "repo_type": "github", "language": "en", "commit_sha": SHA}
    headers = {HEADER: token} if token else {}
    return client.get("/api/wiki_cache", params={**params, **changes}, headers=headers)


def check(url="https://github.com/acme/secret", kind="github", token=None):
    asyncio.run(repo_access.require_repository(url, kind, token))


def refusal(*args, **kwargs):
    with pytest.raises(HTTPException) as caught:
        check(*args, **kwargs)
    return caught.value.status_code


@pytest.mark.parametrize("token", [None, "stranger", "revoked", "bad\u00e9"])
def test_a_private_wiki_is_not_shown_without_access(client, github, token):
    headers = {HEADER: token.encode("latin-1")} if token else {}
    answer = client.get(
        f"/api/wiki_cache?owner=acme&repo=secret&repo_type=github&language=en&commit_sha={SHA}",
        headers=headers,
    )
    assert answer.status_code == 404
    assert "About" not in answer.text
    # Whether a wiki is stored is not given away either.
    assert read(client, "nothing-here").json() == answer.json()


def test_a_private_wiki_is_shown_to_its_reader(client, github):
    assert read(client, token="reader").json()["wiki_structure"]["title"] == "About secret"


@pytest.mark.parametrize("token", [None, "stranger", "revoked"])
def test_a_public_wiki_is_open_even_to_an_old_site_or_a_dead_token(client, github, token):
    assert read(client, "open", token).json()["wiki_structure"]["title"] == "About open"


@pytest.mark.parametrize("kind", ["local", "gitlab", "bitbucket", "other"])
def test_what_cannot_be_checked_stays_closed(client, github, kind):
    answer = read(client, token="reader", repo_type=kind)
    assert answer.status_code == 403
    assert github.seen == []


def test_tasks_are_closed_without_access(client, github):
    assert client.post("/wiki/tasks", json=TASK).status_code == 404
    answer = client.post("/wiki/tasks", json={**TASK, "token": "reader"})
    assert answer.json()["from_cache"] is True


def test_a_task_cannot_be_filed_under_another_repository(client, github):
    body = {**TASK, "repo_url": "https://github.com/acme/open", "force": True}
    assert client.post("/wiki/tasks", json=body).status_code == 400


@pytest.mark.parametrize("suffix", ["", "/stream"])
def test_a_running_task_is_shown_only_to_readers(client, github, monkeypatch, suffix):
    task = WikiTask(request=WikiTaskRequest(**TASK, token="reader"), status="completed")
    monkeypatch.setitem(registry._tasks, task.repo_key, task)
    path = f"/wiki/tasks/{task.repo_key}{suffix}"

    refused = client.get(path)
    assert (refused.status_code, refused.json()) == (404, {"detail": "Task not found"})
    assert client.get(path, headers={HEADER: "reader"}).status_code == 200


@pytest.fixture
def untouched(monkeypatch):
    """Fails the test if an index or a clone is opened."""
    def opened(*args, **kwargs):
        raise AssertionError("stored code was opened")

    monkeypatch.setattr(chat, "research_chat", opened)
    monkeypatch.setattr(codemap, "generate_codemap", opened)
    monkeypatch.setattr(codemap, "read_repo_file", opened)
    monkeypatch.setattr(repo, "repo_index_exist", opened)


@pytest.mark.parametrize(
    ("path", "body"),
    [
        ("/chat/completions/stream", CHAT),
        ("/codemap/stream", {**PRIVATE, "question": "how"}),
        ("/repo/prepare", PRIVATE),
    ],
)
def test_the_index_is_closed_without_access(client, github, untouched, path, body):
    assert client.post(path, json={**body, "token": "stranger"}).status_code == 404


def test_files_are_closed_without_access(client, github, monkeypatch):
    monkeypatch.setattr(codemap, "read_repo_file", lambda *args: "code")
    params = {**PRIVATE, "file_path": "a.py"}
    assert client.get("/codemap/file", params=params).status_code == 404
    assert client.get("/codemap/file", params=params, headers={HEADER: "reader"}).json()["content"] == "code"


@pytest.mark.parametrize(("path", "body"), [("/ws/chat", CHAT), ("/ws/codemap", {**PRIVATE, "question": "how"})])
def test_sockets_are_closed_without_access(client, github, untouched, path, body):
    with client.websocket_connect(path) as socket:
        socket.send_json(body)
        assert "do not have access" in socket.receive_text()


@pytest.mark.parametrize(
    "url",
    [
        "https://gitlab.com/acme/open",
        "https://github.com.evil.example/acme/open",
        "https://evil.example/https://github.com/acme/open",
        "https://me@github.com/acme/open",
        # Stored under acme_secret, while a lenient check would ask about acme/open.
        "https://github.com/acme/open?x=/acme/secret",
        "https://github.com/acme/open#/acme/secret",
        "https://github.com/acme/open/acme/secret",
        "https://github.com/acme/..",
        "https://github.com/acme/open\n",
    ],
)
def test_only_a_plain_github_address_is_asked_about(github, url):
    assert refusal(url, token="reader") == 403
    assert github.seen == []


@pytest.mark.parametrize("url", ["https://github.com/Acme/Open", "https://github.com/acme/open.git", "https://github.com/acme/open/"])
def test_ordinary_spellings_work(github, url):
    check(url)
    assert github.seen[0][0].lower() == "/repos/acme/open"


@pytest.mark.parametrize(
    "limited",
    [
        (403, {"x-ratelimit-remaining": "0"}, {}),
        (403, {"retry-after": "60"}, {}),
        (403, {}, {"message": "You have exceeded a secondary rate limit"}),
        (429, {}, {}),
        (502, {}, {}),
    ],
)
def test_a_busy_github_is_not_a_refusal(github, limited):
    github.limited = limited
    assert refusal(token="reader") == 503
    assert len(github.seen) == 1


def test_an_unreachable_github_keeps_it_closed(github, monkeypatch):
    monkeypatch.setattr(repo_access, "GITHUB_API", "http://127.0.0.1:1")
    assert refusal(token="reader") == 503


def test_follows_a_renamed_repository_but_never_to_another_host(github):
    github.redirects = {
        "/repos/acme/old": f"{github.url}/repos/acme/secret",
        "/repos/acme/away": github.url.replace("127.0.0.1", "localhost") + "/repos/acme/open",
    }
    check("https://github.com/acme/old", token="reader")
    github.seen.clear()
    assert refusal("https://github.com/acme/away", token="reader") == 404
    assert github.seen == [("/repos/acme/away", "reader")]


def test_remembers_a_reader_briefly_and_only_that_reader(github, monkeypatch):
    now = [time.time()]
    monkeypatch.setattr(repo_access, "_now", lambda: now[0])
    check(token="reader"), check(token="reader")
    assert len(github.seen) == 1
    assert refusal(token="stranger") == 404
    assert refusal() == 404
    now[0] += 61
    check(token="reader")
    assert len(github.seen) == 4
    assert not any("reader" in key for key in repo_access._readers)


def test_a_public_answer_serves_everybody_and_memory_is_bounded(github, monkeypatch):
    check("https://github.com/acme/open", token="stranger")
    check("https://github.com/acme/open")
    assert len(github.seen) == 1
    monkeypatch.setattr(repo_access, "MAX_REMEMBERED", 1)
    check(token="reader")
    assert len(repo_access._readers) == 1


def test_local_development_stays_open(client, github, monkeypatch):
    monkeypatch.setenv("DEEPWIKI_ALLOW_ANONYMOUS", "1")
    assert read(client, repo_type="gitlab").json()["wiki_structure"]["title"] == "About secret"
    assert github.seen == []


def test_folders_stay_open_where_the_server_allows_them(client, github, monkeypatch):
    monkeypatch.setenv("DEEPWIKI_ALLOW_LOCAL_REPOS", "1")
    assert read(client, repo_type="local").status_code == 200


def test_browsers_may_send_the_repository_header(client):
    answer = client.options(
        "/api/wiki_cache",
        headers={
            "origin": "https://neo.neodevx.com",
            "access-control-request-method": "GET",
            "access-control-request-headers": HEADER,
        },
    )
    assert HEADER in answer.headers["access-control-allow-headers"]


@pytest.mark.parametrize(
    "bad",
    [
        {"owner": ".."}, {"owner": "a/../.."}, {"owner": "/a"}, {"owner": ""},
        {"repo": "../x"}, {"repo": ".."}, {"repo": "a\\b"}, {"repo": "a\0b"},
        {"repo_type": "../x"}, {"commit_sha": "/../../x"}, {"commit_sha": "--upload-pack=x"},
    ],
)
def test_names_cannot_leave_the_cache_folder(client, github, monkeypatch, bad):
    monkeypatch.setenv("DEEPWIKI_ALLOW_ANONYMOUS", "1")
    assert read(client, **bad).status_code == 400
    if "repo_type" not in bad:
        assert client.post("/wiki/tasks", json={**TASK, **bad}).status_code == 400


def test_a_tasks_language_is_a_name_too(client, github, monkeypatch):
    monkeypatch.setenv("DEEPWIKI_ALLOW_ANONYMOUS", "1")
    assert client.post("/wiki/tasks", json={**TASK, "language": "../en"}).status_code == 400


def test_real_names_keep_their_files(client, tmp_path):
    folder = tmp_path / "wikicache"
    assert io.get_wiki_cache_path("acme", "my_repo.js", "github", "zh-tw", SHA) == str(
        folder / f"deepwiki_cache_github_acme_my_repo.js_zh-tw_{SHA}.json"
    )
    for owner, name in (("group/sub", "api"), ("octo_corp", "x"), ("octo", "corp_x"), ("local", "my project")):
        path = io.get_wiki_cache_path(owner, name, "gitlab", "en", SHA)
        assert path.startswith(f"{folder}/deepwiki_cache_")
        assert "/" not in path.removeprefix(f"{folder}/")
        open(path, "w").close()
    listed = {(wiki.owner, wiki.repo) for wiki in asyncio.run(io.list_wiki_cache())}
    assert {("group/sub", "api"), ("octo_corp", "x"), ("octo", "corp_x"), ("local", "my project")} <= listed


def test_two_repositories_never_share_a_clone():
    one = Repo("https://github.com/octo_corp/x", "github")
    other = Repo("https://github.com/octo/corp_x", "github")
    assert one.save_path != other.save_path


def test_the_clones_own_settings_are_not_readable(tmp_path, monkeypatch):
    # .git/config holds the repository token the clone was made with.
    (tmp_path / ".git").mkdir()
    (tmp_path / ".git" / "config").write_text("url = https://token@github.com/a/b")
    (tmp_path / "link").symlink_to(tmp_path / ".git" / "config")
    from api.services.codemap import read_repo_file

    for path in (".git/config", "x/../.git/config", "link"):
        with pytest.raises(FileNotFoundError):
            read_repo_file(str(tmp_path), "local", path)
