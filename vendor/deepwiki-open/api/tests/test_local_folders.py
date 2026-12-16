"""A signed-in person cannot use the service to read the server's own files."""

import pytest
from fastapi.testclient import TestClient

from api.main import app
from api.repository import Repo


@pytest.fixture
def client(monkeypatch):
    monkeypatch.delenv("DEEPWIKI_ALLOW_LOCAL_REPOS")
    # The sign-in has its own tests; this is about what comes after it.
    monkeypatch.setenv("DEEPWIKI_ALLOW_ANONYMOUS", "1")
    return TestClient(app)


@pytest.mark.parametrize("kind", ["local", "github"])
@pytest.mark.parametrize("folder", ["{root}", "file://{root}", "{root}/."])
def test_a_folder_of_the_server_is_not_a_repository(client, tmp_path, kind, folder):
    (tmp_path / "environ").write_text("ANTHROPIC_API_KEY=secret")

    answer = client.get(
        "/codemap/file",
        params={
            "repo_url": folder.format(root=tmp_path),
            "type": kind,
            "file_path": "environ",
        },
    )

    assert answer.status_code == 400
    assert "secret" not in answer.text


def test_the_folder_listing_is_closed_too(client, tmp_path):
    (tmp_path / "private.txt").write_text("x")

    answer = client.get("/local_repo/structure", params={"path": str(tmp_path)})

    assert answer.status_code == 404
    assert "private.txt" not in answer.text


@pytest.mark.parametrize("address", ["https://x/..", "https://x/.", "https://x/a/.."])
def test_an_address_cannot_climb_out_of_the_clone_folder(client, address):
    with pytest.raises(ValueError):
        Repo(address, "local")


def test_local_development_can_still_open_folders(tmp_path, monkeypatch):
    monkeypatch.setenv("DEEPWIKI_ALLOW_LOCAL_REPOS", "1")

    assert Repo(str(tmp_path), "local").save_path == str(tmp_path)
