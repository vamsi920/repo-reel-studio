"""Sends terminal commands to the shell the way they were written.

Several lines: the terminal tool refuses more than one statement at a time
("Cannot execute multiple commands at once"), and models write several lines
all the time: a file, then the command that runs it. So most chats opened with
a red step and paid for a second try.

Here the lines go to the same shell as one ``{ ... }`` group: they run in
order, and the folder and variables they set are kept. Only what bash itself
calls complete is grouped, because an open quote or heredoc would leave the
shell waiting for the closing brace.

Escapes: the tool doubles the backslash of ``\\;``, ``\\|``, ``\\&``, ``\\<``
and ``\\>``, so ``find -exec ... \\; | head`` and ``echo a \\| b`` broke
(OpenHands/software-agent-sdk issue 7342). Only tmux needs help, and only with
a ``;`` at the very end, which it takes for the end of its own command.

Loaded with ``--import-modules``, like neodevex_bounded_close.py.
"""

from __future__ import annotations

import functools
import logging
import subprocess
from typing import Any


logger = logging.getLogger(__name__)

CHECK_SECONDS = 5


def grouped(command: str) -> str | None:
    """``command`` as one statement, or None when bash finds it incomplete."""
    group = "{\n" + command + "\n}"
    try:
        check = subprocess.run(
            ["bash", "-n"],
            input=group.encode(),
            capture_output=True,
            timeout=CHECK_SECONDS,
        )
    except (OSError, subprocess.SubprocessError):
        return None
    # An open heredoc is only a warning.
    return None if check.returncode or check.stderr.strip() else group


def install() -> None:
    from openhands.tools.terminal.terminal import terminal_session

    session = terminal_session.TerminalSession
    original = session.execute

    @functools.wraps(original)
    def execute(self: Any, action: Any) -> Any:
        command = action.command.strip()
        if (
            action.is_input
            or self.terminal.is_powershell()
            or len(terminal_session.split_bash_commands(command)) < 2
        ):
            return original(self, action)
        group = grouped(command)
        if group is None:
            return original(self, action)
        observation = original(self, action.model_copy(update={"command": group}))
        return observation.model_copy(update={"command": command})

    session.execute = execute
    terminal_session.escape_bash_special_chars = lambda command: command


def install_tmux() -> None:
    from openhands.tools.terminal.terminal import tmux_terminal

    tmux = tmux_terminal.TmuxTerminal
    original = tmux.send_keys

    @functools.wraps(original)
    def send_keys(self: Any, text: str, enter: bool = True) -> None:
        if text.endswith(";"):
            text = text[:-1] + "\\;"
        original(self, text, enter)

    tmux.send_keys = send_keys


try:
    # tmux first: without it, the doubled backslash is what saves a final ";".
    install_tmux()
    install()
except Exception as error:
    # A server without this is better than no server.
    logger.warning("neodevex: terminal commands skipped: %s", error)
