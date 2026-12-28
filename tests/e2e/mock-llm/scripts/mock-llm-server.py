"""Mock OpenAI-compatible LLM server powered by openhands-sdk TestLLM.

Serves scripted trajectories as OpenAI /v1/chat/completions responses.
The agent-server's litellm layer talks to this instead of a real LLM provider.

Usage:
    python mock-llm-server.py [--port PORT]

The server defines a single trajectory: one terminal tool call followed by a
text reply. Extend TRAJECTORY to test richer scenarios (multi-turn, errors, etc).
"""

import json
import re
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

os.environ["OPENHANDS_SUPPRESS_BANNER"] = "1"

from openhands.sdk.llm import Message, MessageToolCall, TextContent
from openhands.sdk.llm.exceptions import (
    LLMAuthenticationError,
    LLMBadRequestError,
    LLMContextWindowExceedError,
    LLMRateLimitError,
    LLMServiceUnavailableError,
    LLMTimeoutError,
)
from openhands.sdk.testing import TestLLM, TestLLMExhaustedError

BASH_TOKEN = "MOCK_LLM_E2E_BASH_OK"
REPLY_TOKEN = "MOCK_LLM_E2E_REPLY_OK"

# SDK exception → (HTTP status, OpenAI error type)
ERROR_MAP: dict[type, tuple[int, str]] = {
    LLMAuthenticationError: (401, "invalid_api_key"),
    LLMRateLimitError: (429, "rate_limit_exceeded"),
    LLMContextWindowExceedError: (400, "context_length_exceeded"),
    LLMBadRequestError: (400, "invalid_request_error"),
    LLMTimeoutError: (408, "timeout"),
    LLMServiceUnavailableError: (503, "server_error"),
}


class CutOffResponse(Exception):
    """A {"error": "cut"} turn: the provider starts answering, then the
    connection drops half way (a cut-off body or stream)."""


# Scripted provider failures for {"error": "<kind>"} turns.
TURN_ERRORS: dict[str, type] = {
    "authentication": LLMAuthenticationError,
    "rate_limit": LLMRateLimitError,
    "context_window": LLMContextWindowExceedError,
    "bad_request": LLMBadRequestError,
    "timeout": LLMTimeoutError,
    "service_unavailable": LLMServiceUnavailableError,
    "cut": CutOffResponse,
}


def build_trajectory() -> list[Message | Exception]:
    """Build the scripted trajectory for the E2E test.

    Turn 1: Agent calls the terminal tool with a printf command.
    Turn 2: Agent replies with the expected token and finishes.
    """
    return [
        Message(
            role="assistant",
            content=[TextContent(text="")],
            tool_calls=[
                MessageToolCall(
                    id="call_mock_001",
                    name="terminal",
                    arguments=json.dumps(
                        {"command": f"printf '{BASH_TOKEN}\\n'"}
                    ),
                    origin="completion",
                )
            ],
        ),
        Message(
            role="assistant",
            content=[TextContent(text=REPLY_TOKEN)],
        ),
    ]


class MockLLMHandler(BaseHTTPRequestHandler):
    test_llm: TestLLM  # set by serve()
    # Named trajectories that tests can register via the admin API and then
    # activate with POST /admin/trajectory/activate.
    _named_trajectories: dict[str, list[Message | Exception]] = {}
    # All completion request bodies since the last /admin/reset.
    # Tests read them via GET /admin/requests to verify image / content details.
    # Stored as a list so assertions survive even when the agent-server makes
    # multiple LLM calls (e.g., internal condenser calls after the main turn).
    _completion_requests: list = []
    # Seconds every completion waits before answering (POST /admin/delay),
    # to script a provider that hangs. Cleared by /admin/reset.
    _delay_seconds: float = 0.0
    # Side scripts: a completion whose request contains `marker` is answered
    # from its own queue (POST /admin/trajectory/side), so a second
    # conversation (a bot's teammate, say) runs its own steps instead of
    # taking turns from the main script in whatever order the calls arrive.
    _side: list = []
    _lock = threading.Lock()

    def do_GET(self):
        """Health check and admin read endpoints."""
        path = self.path.rstrip("/").split("?")[0]
        if path == "/admin/requests":
            with self._lock:
                payload = list(MockLLMHandler._completion_requests)
            self._send_json(200, {"requests": payload})
            return
        # Default: health check — Playwright's webServer probes GET / to detect readiness.
        self._send_json(200, {"status": "ok", "server": "mock-llm"})

    def do_POST(self):
        path = self.path.rstrip("/")

        # ── Admin API: reset trajectory to default ──
        if path == "/admin/reset":
            with self._lock:
                MockLLMHandler.test_llm = TestLLM.from_messages(build_trajectory())
                MockLLMHandler._named_trajectories.clear()
                MockLLMHandler._completion_requests.clear()
                MockLLMHandler._delay_seconds = 0.0
                MockLLMHandler._side = []
                remaining = MockLLMHandler.test_llm.remaining_responses
            self._send_json(200, {
                "status": "reset",
                "remaining": remaining,
            })
            return

        # ── Admin API: make every completion wait (a hanging provider) ──
        if path == "/admin/delay":
            body = self._read_body()
            if body is None:
                return  # error response already sent
            seconds = float(body.get("seconds", 0) or 0)
            with self._lock:
                MockLLMHandler._delay_seconds = max(0.0, seconds)
            self._send_json(200, {"status": "delay", "seconds": seconds})
            return

        # ── Admin API: register a named trajectory ──
        if path == "/admin/trajectory/register":
            body = self._read_body()
            if body is None:
                return  # error response already sent
            name = body.get("name", "")
            raw_turns = body.get("turns", [])
            if not name or not raw_turns:
                self._send_error(400, "bad_request", "need 'name' and 'turns'")
                return
            try:
                messages = _parse_trajectory_turns(raw_turns)
            except ValueError as exc:
                self._send_error(400, "bad_request", str(exc))
                return
            with self._lock:
                MockLLMHandler._named_trajectories[name] = messages
            self._send_json(200, {"status": "registered", "name": name, "turns": len(messages)})
            return

        # ── Admin API: add a side script for requests containing a marker ──
        if path == "/admin/trajectory/side":
            body = self._read_body()
            if body is None:
                return  # error response already sent
            marker = body.get("marker", "")
            raw_turns = body.get("turns", [])
            if not marker or not raw_turns:
                self._send_error(400, "bad_request", "need 'marker' and 'turns'")
                return
            try:
                messages = _parse_trajectory_turns(raw_turns)
            except ValueError as exc:
                self._send_error(400, "bad_request", str(exc))
                return
            with self._lock:
                MockLLMHandler._side = [
                    (m, llm) for (m, llm) in MockLLMHandler._side if m != marker
                ] + [(marker, TestLLM.from_messages(messages))]
            self._send_json(200, {"status": "side", "marker": marker, "turns": len(messages)})
            return

        # ── Admin API: activate a named trajectory ──
        if path == "/admin/trajectory/activate":
            body = self._read_body()
            if body is None:
                return  # error response already sent
            name = body.get("name", "")
            with self._lock:
                msgs = MockLLMHandler._named_trajectories.get(name)
            if msgs is None:
                self._send_error(404, "not_found", f"trajectory '{name}' not registered")
                return
            with self._lock:
                MockLLMHandler.test_llm = TestLLM.from_messages(list(msgs))
                remaining = MockLLMHandler.test_llm.remaining_responses
            self._send_json(200, {
                "status": "activated",
                "name": name,
                "remaining": remaining,
            })
            return

        # ── Reject unknown paths with a clear 404 ──
        COMPLETION_PATHS = ("/v1/chat/completions", "/chat/completions", "/completions", "")
        if path not in COMPLETION_PATHS:
            self._send_error(404, "not_found", f"Unknown path: {path}")
            return

        # ── Normal chat completion ──
        length = int(self.headers.get("Content-Length", 0))
        body = json.loads(self.rfile.read(length)) if length else {}

        # Append to request history for test verification.
        # Tests can GET /admin/requests to confirm image content was included.
        with self._lock:
            MockLLMHandler._completion_requests.append(body)

        delay = MockLLMHandler._delay_seconds
        if delay:
            time.sleep(delay)

        try:
            # Threads serve requests (so /admin stays reachable while a
            # delayed call waits); scripted turns still go out one at a time.
            with self._lock:
                response = self._next_response(
                    offers_tools=bool(body.get("tools")),
                    llm=self._side_for(body),
                )
        except TestLLMExhaustedError:
            self._send_error(
                500,
                "server_error",
                f"Mock LLM exhausted after {self.test_llm.call_count} calls",
            )
            return
        except CutOffResponse:
            self._send_cut_off(streaming=bool(body.get("stream")))
            return
        except tuple(ERROR_MAP.keys()) as exc:
            status, error_type = ERROR_MAP[type(exc)]
            self._send_error(status, error_type, str(exc))
            return

        raw = _fill_from_history(response.raw_response.model_dump(), body)

        if body.get("stream"):
            stream_options = body.get("stream_options") or {}
            self._send_streaming(
                raw, include_usage=bool(stream_options.get("include_usage"))
            )
        else:
            self._send_json(200, raw)

    def _side_for(self, body: dict):
        """The side script whose marker the request carries, if any."""
        if not MockLLMHandler._side:
            return None
        text = json.dumps(body.get("messages", []))
        for marker, llm in MockLLMHandler._side:
            if marker in text:
                return llm
        return None

    def _next_response(self, offers_tools: bool, llm=None):
        """Take the next scripted turn (call with the lock held).

        A call that offers no tools (naming the chat, for one) runs at the same
        time as the agent's own call and cannot use a tool command. It used to
        take one when it came second, so the agent silently skipped a scripted
        step. It now gets an empty reply and the turn stays for the agent.
        """
        source = llm or MockLLMHandler.test_llm
        scripted = source._scripted_responses
        upcoming = scripted[0] if scripted else None
        if not offers_tools and getattr(upcoming, "tool_calls", None):
            empty = Message(role="assistant", content=[TextContent(text="")])
            return TestLLM.from_messages([empty]).completion([])
        return source.completion([])

    def _send_streaming(self, raw: dict, include_usage: bool = False):
        """SSE streaming: emit content chunk + finish chunk + [DONE]."""
        choice = raw["choices"][0]
        message = choice["message"]
        base = {
            "id": raw["id"],
            "object": "chat.completion.chunk",
            "created": raw.get("created", int(time.time())),
            "model": raw["model"],
        }

        finish_reason = "stop"
        tool_calls = message.get("tool_calls") or []
        chunks = []
        if tool_calls:
            finish_reason = "tool_calls"
            chunks.append(
                {
                    **base,
                    "choices": [
                        {
                            "index": 0,
                            "delta": {"role": message.get("role", "assistant")},
                            "finish_reason": None,
                        }
                    ],
                }
            )
            for i, tool_call in enumerate(tool_calls):
                function = tool_call.get("function", {})
                chunks.append(
                    {
                        **base,
                        "choices": [
                            {
                                "index": 0,
                                "delta": {
                                    "tool_calls": [
                                        {
                                            "index": i,
                                            "id": tool_call.get("id"),
                                            "type": tool_call.get("type", "function"),
                                            "function": {
                                                "name": function.get("name"),
                                                "arguments": "",
                                            },
                                        }
                                    ]
                                },
                                "finish_reason": None,
                            }
                        ],
                    }
                )
                if function.get("arguments"):
                    chunks.append(
                        {
                            **base,
                            "choices": [
                                {
                                    "index": 0,
                                    "delta": {
                                        "tool_calls": [
                                            {
                                                "index": i,
                                                "function": {
                                                    "arguments": function["arguments"]
                                                },
                                            }
                                        ]
                                    },
                                    "finish_reason": None,
                                }
                            ],
                        }
                    )
        else:
            chunks.append(
                {
                    **base,
                    "choices": [
                        {
                            "index": 0,
                            "delta": {
                                "role": message.get("role", "assistant"),
                                "content": message.get("content") or "",
                            },
                            "finish_reason": None,
                        }
                    ],
                }
            )

        finish_chunk = {
            **base,
            "choices": [{"index": 0, "delta": {}, "finish_reason": finish_reason}],
        }

        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        for chunk in [*chunks, finish_chunk]:
            self.wfile.write(f"data: {json.dumps(chunk)}\n\n".encode())
        if include_usage:
            usage_chunk = {
                **base,
                "choices": [],
                "usage": {
                    "prompt_tokens": 10,
                    "completion_tokens": 5,
                    "total_tokens": 15,
                },
            }
            self.wfile.write(f"data: {json.dumps(usage_chunk)}\n\n".encode())
        self.wfile.write(b"data: [DONE]\n\n")
        self.wfile.flush()

    def _send_cut_off(self, streaming: bool):
        """Start a 200 answer and drop the connection half way through it."""
        self.send_response(200)
        if streaming:
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            chunk = {
                "id": "chatcmpl-cut",
                "object": "chat.completion.chunk",
                "created": int(time.time()),
                "model": "mock",
                "choices": [
                    {"index": 0, "delta": {"role": "assistant", "content": "Half"}}
                ],
            }
            self.wfile.write(f"data: {json.dumps(chunk)}\n\n".encode())
        else:
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", "4096")
            self.end_headers()
            self.wfile.write(b'{"id": "chatcmpl-cut", "object": "chat.compl')
        self.wfile.flush()
        self.close_connection = True
        try:
            import socket

            self.connection.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass

    def _send_json(self, status: int, payload: dict):
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _send_error(self, status: int, error_type: str, message: str):
        self._send_json(
            status,
            {"error": {"message": message, "type": error_type, "code": error_type}},
        )

    def _read_body(self) -> dict | None:
        """Read and parse JSON body. Returns None (after sending 400) on parse failure."""
        length = int(self.headers.get("Content-Length", 0))
        if not length:
            return {}
        try:
            return json.loads(self.rfile.read(length))
        except json.JSONDecodeError as exc:
            self._send_error(400, "invalid_json", str(exc))
            return None

    def log_message(self, format, *args):
        print(f"[mock-llm] {args[0]}", file=sys.stderr, flush=True)


_LAST_PLACEHOLDER = re.compile(r"\{\{last:([A-Za-z0-9_]+)\}\}")


def _fill_from_history(raw: dict, body: dict) -> dict:
    """Replace ``{{last:<key>}}`` in scripted tool arguments.

    A scripted agent cannot know ids the app makes up at run time (a Synth
    run id, for one). ``{{last:run_id}}`` becomes the newest ``"run_id":
    "<value>"`` found in the request's messages, as a real model would read
    it from the receipt above.
    """
    try:
        calls = raw["choices"][0]["message"].get("tool_calls") or []
    except (KeyError, IndexError, TypeError):
        return raw
    if not calls:
        return raw
    # Only what the conversation said back (user and tool messages), never
    # the system prompt, whose examples would match too.
    history = json.dumps(
        [
            m
            for m in body.get("messages") or []
            if isinstance(m, dict) and m.get("role") in ("user", "tool")
        ]
    )

    def lookup(match: re.Match) -> str:
        key = match.group(1)
        # Receipts arrive as JSON text inside a JSON message: quotes escaped.
        found = re.findall(
            r'\\*"' + re.escape(key) + r'\\*"\s*:\s*\\*"([^"\\]+)', history
        )
        return found[-1] if found else match.group(0)

    for call in calls:
        fn = call.get("function") or {}
        args = fn.get("arguments")
        if isinstance(args, str) and "{{last:" in args:
            fn["arguments"] = _LAST_PLACEHOLDER.sub(lookup, args)
    return raw


def _parse_trajectory_turns(raw_turns: list[dict]) -> list[Message | Exception]:
    """Convert JSON turn descriptors into Message objects.

    Each turn is a dict with either:
      - {"tool_call": {"name": ..., "arguments": ...}}  → tool-call message
      - {"text": "..."}  → text reply message
      - {"error": "<kind>"}  → the provider fails that call; kinds are the
        keys of TURN_ERRORS (rate_limit, service_unavailable, timeout, ...)
    """
    messages: list[Message | Exception] = []
    for i, turn in enumerate(raw_turns):
        if "tool_call" in turn:
            tc = turn["tool_call"]
            messages.append(
                Message(
                    role="assistant",
                    content=[TextContent(text="")],
                    tool_calls=[
                        MessageToolCall(
                            id=f"call_dyn_{i:03d}",
                            name=tc["name"],
                            arguments=(
                                json.dumps(tc["arguments"])
                                if isinstance(tc["arguments"], dict)
                                else tc["arguments"]
                            ),
                            origin="completion",
                        )
                    ],
                )
            )
        elif "text" in turn:
            messages.append(
                Message(
                    role="assistant",
                    content=[TextContent(text=turn["text"])],
                )
            )
        elif "error" in turn:
            kind = turn["error"]
            if kind not in TURN_ERRORS:
                raise ValueError(
                    f"[mock-llm] turn {i}: unknown error {kind!r}; "
                    f"use one of {sorted(TURN_ERRORS)}"
                )
            messages.append(TURN_ERRORS[kind](f"[mock-llm] scripted {kind}"))
        else:
            raise ValueError(
                f"[mock-llm] turn {i} has neither 'tool_call', 'text' nor 'error': {turn!r}"
            )
    return messages


def serve(port: int = 9999):
    test_llm = TestLLM.from_messages(build_trajectory())
    MockLLMHandler.test_llm = test_llm

    server = ThreadingHTTPServer(("127.0.0.1", port), MockLLMHandler)
    print(f"Mock LLM server ready on http://127.0.0.1:{port}", flush=True)
    print(f"Trajectory: {test_llm.remaining_responses} scripted turns", flush=True)

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="Mock OpenAI LLM server")
    parser.add_argument("--port", type=int, default=9999)
    args = parser.parse_args()
    serve(args.port)
