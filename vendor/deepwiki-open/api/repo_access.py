"""Who may read what is stored about a repository: people who can read it now.

Signing in (``api/sign_in.py``) says who is asking. Indexes, clones and wikis are
shared by everybody who uses the service, so before any of them is opened GitHub
is asked whether the caller can see the repository: with the repository token
from the request (``token`` in a body, ``X-Repository-Token`` on a GET), or
without one for a public repository. A host that cannot be asked stays closed.
DEEPWIKI_ALLOW_ANONYMOUS=1 (local development) turns this off with the sign-in.
"""

import asyncio
import hashlib
import os
import re
import time

import aiohttp
from fastapi import Header, HTTPException, status
from yarl import URL

from api.logger import get_logger
from api.repository import local_folders_allowed

logger = get_logger(__name__)

GITHUB_API = "https://api.github.com"
REMEMBER_SECONDS = 60.0
MAX_REMEMBERED = 5000
MAX_REDIRECTS = 2
TIMEOUT = aiohttp.ClientTimeout(total=8)

# Nothing else may follow: the clone's folder is named after the last two parts
# of the address, so it must be the very repository GitHub is asked about.
_GITHUB_URL = re.compile(r"https://github\.com/([A-Za-z0-9_-]+)/([A-Za-z0-9._-]+?)(?:\.git)?/?")
_TOKEN = re.compile(r"[\x21-\x7e]{1,1024}")

RepositoryToken = Header(None, alias="X-Repository-Token")

# sha256 of token and repository -> until when (epoch seconds) it may be read.
_readers: dict[str, float] = {}
_now = time.time


def forget_readers() -> None:
    _readers.clear()


def _unchecked() -> HTTPException:
    return HTTPException(
        status.HTTP_503_SERVICE_UNAVAILABLE,
        "GitHub could not be asked about this repository. Try again in a few minutes.",
    )


def github_name(repo_url: str) -> str | None:
    """``owner/repo`` in lower case, or None for any other kind of address."""
    match = _GITHUB_URL.fullmatch(repo_url)
    if not match or match[2] in {".", ".."}:
        return None
    return f"{match[1]}/{match[2]}".lower()


def _key(name: str, token: str) -> str:
    return hashlib.sha256(f"{token}\n{name}".encode()).hexdigest()


def _remember(key: str) -> None:
    _readers.pop(key, None)
    while len(_readers) >= MAX_REMEMBERED:
        _readers.pop(next(iter(_readers)))
    _readers[key] = _now() + REMEMBER_SECONDS


async def _ask_github(name: str, token: str) -> int:
    """GitHub's status for the repository; remembers a yes."""
    headers = {"accept": "application/vnd.github+json", "user-agent": "neo-knowledge"}
    if token:
        headers["authorization"] = f"Bearer {token}"
    url = URL(f"{GITHUB_API}/repos/{name}")
    home = url.origin()
    try:
        async with aiohttp.ClientSession(timeout=TIMEOUT, headers=headers) as session:
            for _ in range(MAX_REDIRECTS + 1):
                async with session.get(url, allow_redirects=False) as response:
                    if response.status in (301, 302, 307, 308):
                        # A renamed repository. The token stays with GitHub.
                        url = url.join(URL(response.headers.get("location", "")))
                        if url.origin() != home:
                            return 404
                        continue
                    if response.status == 200:
                        _remember(_key(name, token))
                        if (await response.json(content_type=None)).get("private") is False:
                            _remember(_key(name, ""))
                    elif response.status == 429 or response.status >= 500:
                        raise _unchecked()
                    elif response.status == 403 and (
                        response.headers.get("x-ratelimit-remaining") == "0"
                        or "retry-after" in response.headers
                        or "rate limit" in (await response.text()).lower()
                    ):
                        raise _unchecked()
                    return response.status
    except (aiohttp.ClientError, asyncio.TimeoutError, ValueError, AttributeError) as error:
        logger.warning("GitHub could not be asked: %s", type(error).__name__)
        raise _unchecked() from None
    return 404


async def require_repository(repo_url: str, repo_type: str | None, token: str | None) -> None:
    """Returns when the caller can read the repository, raises otherwise."""
    if os.environ.get("DEEPWIKI_ALLOW_ANONYMOUS") == "1":
        return
    if repo_type == "local" and "://" not in repo_url and local_folders_allowed():
        return
    name = github_name(repo_url) if repo_type == "github" else None
    if name is None:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "Only repositories on github.com can be opened on this server.",
        )
    token = token if token and _TOKEN.fullmatch(token) else ""
    if any(_readers.get(_key(name, known), 0.0) > _now() for known in {token, ""}):
        return
    answer = await _ask_github(name, token)
    if token and answer in (401, 403):
        # A revoked token is refused even for a public repository.
        answer = await _ask_github(name, "")
    if answer != 200:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND,
            "This repository does not exist, or you do not have access to it.",
        )


async def require_stored_wiki(owner: str, repo: str, repo_type: str, token: str | None) -> None:
    """The same for a stored wiki, which is named by its parts."""
    address = f"https://github.com/{owner}/{repo}" if repo_type == "github" else ""
    await require_repository(address, repo_type, token)


async def require_task_repository(request) -> None:
    """The same for a generation, which is also filed under ``owner`` and ``repo``."""
    await require_repository(request.repo_url, request.type, request.token)
    name = github_name(request.repo_url) if request.type == "github" else None
    if (
        os.environ.get("DEEPWIKI_ALLOW_ANONYMOUS") != "1"
        and name
        and name != f"{request.owner}/{request.repo}".lower()
    ):
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, "The owner and name do not match the address."
        )
