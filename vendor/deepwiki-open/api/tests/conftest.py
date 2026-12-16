import pytest


@pytest.fixture(autouse=True)
def local_folders(monkeypatch):
    """Tests use temporary folders as repositories; a server never does."""
    monkeypatch.setenv("DEEPWIKI_ALLOW_LOCAL_REPOS", "1")
