"""Who may use this service: people signed in to Neo.

Every path that can call a paid model or show repository content takes the
person's Supabase access token as ``Authorization: Bearer``. Supabase itself is
asked about it, with the same rules as the agent server's door
(``scripts/agent-access/identity.mjs``), so a signed-out, deleted or banned
account stops working. The ``token`` field in a request body is something else:
access to the repository, which is never read here.

Environment: SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY, both public. Without
them, or when Supabase cannot be asked, nobody gets in. DEEPWIKI_ALLOW_ANONYMOUS=1
turns the check off for local development; never set it on a public server.
"""

import asyncio
import base64
import hashlib
import json
import os
import time

import aiohttp
from fastapi import HTTPException, WebSocketException, status
from starlette.requests import HTTPConnection

from api.logger import get_logger

logger = get_logger(__name__)

REMEMBER_SECONDS = 60.0
MAX_REMEMBERED = 5000
MAX_TOKEN_LENGTH = 8192
TIMEOUT = aiohttp.ClientTimeout(total=8)

# sha256 of the token -> until when (epoch seconds) it counts as verified.
_people: dict[str, float] = {}
_now = time.time


def forget_people() -> None:
    _people.clear()


def _refused() -> HTTPException:
    return HTTPException(
        status.HTTP_401_UNAUTHORIZED,
        "Sign in to use Neo.",
        headers={"WWW-Authenticate": "Bearer"},
    )


def _unchecked() -> HTTPException:
    return HTTPException(
        status.HTTP_503_SERVICE_UNAVAILABLE, "Sign-in could not be checked."
    )


def _expiry(token: str) -> float:
    """The unverified ``exp`` claim: only skips nonsense and caps the memory."""
    try:
        _, claims, _ = token.split(".")
        padded = claims + "=" * (-len(claims) % 4)
        return float(json.loads(base64.urlsafe_b64decode(padded))["exp"])
    except (ValueError, KeyError, TypeError):
        return 0.0


async def verify(token: str) -> None:
    """Returns for a signed-in person, raises ``HTTPException`` otherwise."""
    if not token or len(token) > MAX_TOKEN_LENGTH:
        raise _refused()
    expires_at = _expiry(token)
    if not expires_at > _now():
        raise _refused()

    key = hashlib.sha256(token.encode()).hexdigest()
    if _people.get(key, 0.0) > _now():
        return

    url = os.environ.get("SUPABASE_URL", "").rstrip("/")
    publishable_key = os.environ.get("SUPABASE_PUBLISHABLE_KEY", "")
    if not url or not publishable_key:
        logger.error("SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY are not set: nobody is let in")
        raise _unchecked()
    try:
        async with (
            aiohttp.ClientSession(timeout=TIMEOUT) as session,
            session.get(
                f"{url}/auth/v1/user",
                headers={"apikey": publishable_key, "Authorization": f"Bearer {token}"},
                allow_redirects=False,
            ) as response,
        ):
            if response.status >= 500 or response.status == 429:
                raise _unchecked()
            user = await response.json(content_type=None) if response.status == 200 else None
    except (aiohttp.ClientError, asyncio.TimeoutError) as error:
        logger.warning("Supabase could not be asked: %s", type(error).__name__)
        raise _unchecked() from None
    except ValueError:
        user = None
    if (
        not isinstance(user, dict)
        or not user.get("id")
        or not user.get("email")
        or user.get("is_anonymous")
        or not (user.get("email_confirmed_at") or user.get("confirmed_at"))
    ):
        raise _refused()

    _people.pop(key, None)
    while len(_people) >= MAX_REMEMBERED:
        _people.pop(next(iter(_people)))
    _people[key] = min(expires_at, _now() + REMEMBER_SECONDS)


async def require_person(connection: HTTPConnection) -> None:
    """Route dependency. A WebSocket is closed before it is accepted."""
    if os.environ.get("DEEPWIKI_ALLOW_ANONYMOUS") == "1":
        return
    scheme, _, token = connection.headers.get("authorization", "").partition(" ")
    try:
        await verify(token.strip() if scheme.lower() == "bearer" else "")
    except HTTPException as refusal:
        if connection.scope["type"] == "websocket":
            raise WebSocketException(
                status.WS_1008_POLICY_VIOLATION, refusal.detail
            ) from None
        raise


async def require_operator(connection: HTTPConnection) -> None:
    """Route dependency for what covers everybody's stored wikis at once.

    Listing them names other people's private repositories and deleting one
    takes away their work. Neo uses neither, so a public server refuses both;
    they work in local development.
    """
    await require_person(connection)
    if os.environ.get("DEEPWIKI_ALLOW_ANONYMOUS") != "1":
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, "Not available on this server."
        )
