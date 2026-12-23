"""Lets people open their chats while the agent is in the middle of a step.

The agent-server holds a conversation's lock for a whole step: a command, a
browser action, the model's answer. Reading a conversation waits for that lock,
and the list waits for every conversation on it. So a page opened or reloaded
during ``npm install`` or a long test run stayed blank, chat list included,
until the command ended.

Reading changes nothing, so here a read waits only a moment and then goes on
without the lock. The step may be a few milliseconds ahead of what is read; the
socket delivers whatever comes next. Messages were always read this way.

Loaded with ``--import-modules``, like neodevex_bounded_close.py.
"""

import functools
import logging
import time
from collections.abc import Callable
from typing import Any, TypeVar


logger = logging.getLogger(__name__)

T = TypeVar("T")

WAIT_SECONDS = 0.3
ATTEMPTS = 5


def read_state(state: Any, read: Callable[[], T]) -> T:
    """``read()`` under the lock if it is free soon, without it otherwise."""
    if state.acquire(timeout=WAIT_SECONDS):
        try:
            return read()
        finally:
            state.release()
    for _ in range(ATTEMPTS):
        try:
            return read()
        except Exception:
            # The step changed a list or a dict while it was being read.
            time.sleep(0.05)
    with state:
        return read()


def install() -> None:
    from openhands.agent_server import conversation_service, event_service
    from openhands.sdk.event.conversation_state import ConversationStateUpdateEvent

    compose = conversation_service._compose_conversation_info
    original = conversation_service._compose_conversation_info_sync

    @functools.wraps(original)
    def compose_sync(stored: Any, state: Any, *args: Any, **kwargs: Any) -> Any:
        return read_state(state, lambda: compose(stored, state, *args, **kwargs))

    snapshot = event_service.EventService._create_state_update_event_sync

    @functools.wraps(snapshot)
    def snapshot_sync(self: Any) -> Any:
        if not self._conversation:
            return snapshot(self)
        state = self._conversation._state
        return read_state(
            state, lambda: ConversationStateUpdateEvent.from_conversation_state(state)
        )

    conversation_service._compose_conversation_info_sync = compose_sync
    event_service.EventService._create_state_update_event_sync = snapshot_sync


try:
    install()
except Exception as error:
    # A server without this is better than no server.
    logger.warning("neodevex: busy reads skipped: %s", error)
