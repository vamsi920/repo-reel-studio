"""Stops one conversation's shutdown from freezing the whole agent-server.

The agent-server closes a conversation while it holds the lock that every
"list", "open" and "new" conversation call needs. Closing also shuts the
agent's browser down, and that sometimes never returns: on 2026-12-21 deleting
one chat that had used the browser left the server unusable until a restart.

Loaded with ``--import-modules`` (docker/entrypoint.sh, scripts/dev-safe.mjs),
which also works for the compiled server binary. A shutdown that takes too long
goes on in the background, and where it is stuck is written to the log.
"""

import functools
import logging
import sys
import threading
import traceback
from collections.abc import Callable
from typing import Any


logger = logging.getLogger(__name__)

BROWSER_CLOSE_SECONDS = 10.0
CONVERSATION_CLOSE_SECONDS = 20.0


def _finishes(close: Callable[[Any], None], owner: Any, seconds: float) -> bool:
    """Runs ``close(owner)``, waiting ``seconds`` at most. Its errors pass on."""
    errors: list[BaseException] = []

    def run() -> None:
        try:
            close(owner)
        except BaseException as error:
            errors.append(error)

    thread = threading.Thread(target=run, name="neodevex-close", daemon=True)
    thread.start()
    thread.join(seconds)
    if thread.is_alive():
        frame = sys._current_frames().get(thread.ident or 0)
        stack = "".join(traceback.format_stack(frame)) if frame else "unknown"
        logger.error(
            "neodevex: closing %s took over %ss and goes on in the background. "
            "It is at:\n%s",
            type(owner).__name__,
            seconds,
            stack,
        )
        return False
    if errors:
        raise errors[0]
    return True


def bound_close(owner_class: type, seconds: float) -> None:
    close = owner_class.close

    @functools.wraps(close)
    def bounded(self: Any) -> None:
        _finishes(close, self, seconds)

    owner_class.close = bounded


def bound_browser_close(
    executor_class: type, toolset_class: type, seconds: float
) -> None:
    """Also gives back the lock that new browsers wait for, exactly once.

    The executor keeps that lock until its browser is gone, so a stuck one
    would block every later conversation that has browser tools.
    """
    close = executor_class.close
    detach = executor_class._detach_shared_executor_for_close

    def detach_and_remember(self: Any) -> bool:
        self._neodevex_holds_creation_lock = detach(self)
        # Released below, not by the close that may never get there.
        return False

    @functools.wraps(close)
    def bounded(self: Any) -> None:
        if getattr(self, "_cleanup_initiated", False):
            return
        try:
            _finishes(close, self, seconds)
        finally:
            if getattr(self, "_neodevex_holds_creation_lock", False):
                self._neodevex_holds_creation_lock = False
                toolset_class._shared_executor_creation_lock.release()

    executor_class._detach_shared_executor_for_close = detach_and_remember
    executor_class.close = bounded


def install() -> None:
    from openhands.sdk.conversation.impl.local_conversation import LocalConversation
    from openhands.tools.browser_use.definition import BrowserToolSet
    from openhands.tools.browser_use.impl import BrowserToolExecutor

    bound_browser_close(BrowserToolExecutor, BrowserToolSet, BROWSER_CLOSE_SECONDS)
    bound_close(LocalConversation, CONVERSATION_CLOSE_SECONDS)


try:
    install()
except Exception as error:
    # A server without this protection is better than no server.
    logger.warning("neodevex: bounded close skipped: %s", error)
