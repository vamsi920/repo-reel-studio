import sys

import pytest


def test_teardown_request_reverse_order_and_exception(app, client):
    app.config["PROPAGATE_EXCEPTIONS"] = False

    error = RuntimeError("view error")
    calls = []

    @app.teardown_request
    def teardown_first(exc):
        calls.append(("first", exc))

    @app.teardown_request
    def teardown_second(exc):
        calls.append(("second", exc))

    @app.teardown_request
    def teardown_third(exc):
        calls.append(("third", exc))

    @app.route("/")
    def index():
        raise error

    rv = client.get("/")

    assert rv.status_code == 500
    # Registered first, second, third; run in reverse order, and each
    # receives the exact exception object raised by the view.
    assert calls == [("third", error), ("second", error), ("first", error)]
    assert all(exc is error for _, exc in calls)


def test_teardown_request_continues_after_error(app, client):
    app.config["PROPAGATE_EXCEPTIONS"] = False

    error = RuntimeError("view error")
    calls = []

    @app.teardown_request
    def teardown_first(exc):
        calls.append(("first", exc))

    @app.teardown_request
    def teardown_second(exc):
        calls.append(("second", exc))
        raise ValueError("teardown error")

    @app.teardown_request
    def teardown_third(exc):
        calls.append(("third", exc))

    @app.route("/")
    def index():
        raise error

    # The raising teardown is collected and re-raised only after every
    # teardown has run, so the remaining ones still execute.
    if sys.version_info >= (3, 11):
        with pytest.raises(BaseExceptionGroup, match="context teardown") as exc_info:  # noqa: F821
            client.get("/")

        (request_errors,) = exc_info.value.exceptions
        assert isinstance(request_errors, BaseExceptionGroup)  # noqa: F821
        assert request_errors.message == "Errors during request teardown"
        assert [type(e) for e in request_errors.exceptions] == [ValueError]
    else:
        with pytest.raises(ValueError, match="teardown error"):
            client.get("/")

    assert calls == [("third", error), ("second", error), ("first", error)]
    assert all(exc is error for _, exc in calls)
