import pytest


def test_teardown_request_reverse_order_and_exception(app, client):
    # Explicitly disable propagation so the view exception becomes a 500
    # response instead of being re-raised, and teardown still runs with it.
    app.config["PROPAGATE_EXCEPTIONS"] = False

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
    def failing_view():
        raise RuntimeError("boom")

    rv = client.get("/")

    assert rv.status_code == 500
    # Reverse registration order.
    assert [name for name, _exc in calls] == ["third", "second", "first"]
    # Every teardown received the exception the view raised.
    assert all(type(exc) is RuntimeError and str(exc) == "boom" for _name, exc in calls)
    # All teardown functions received the same exception instance.
    assert len({id(exc) for _name, exc in calls}) == 1


def test_teardown_request_raising_does_not_stop_remaining(app, client):
    app.config["PROPAGATE_EXCEPTIONS"] = False

    calls = []

    @app.teardown_request
    def teardown_first(exc):
        calls.append(("first", exc))

    @app.teardown_request
    def teardown_middle(exc):
        calls.append(("middle", exc))
        raise ValueError("teardown failure")

    @app.teardown_request
    def teardown_last(exc):
        calls.append(("last", exc))

    @app.route("/")
    def failing_view():
        raise RuntimeError("boom")

    # A failing teardown is collected and re-raised after all teardown
    # functions have run, so the client call itself raises. The exact
    # exception type depends on the Python version (BaseExceptionGroup on
    # 3.11+, the first error on older versions), so only check that the
    # teardown error surfaces somewhere in the raised exception(s).
    with pytest.raises(BaseException) as exc_info:
        client.get("/")

    # The remaining teardown functions still ran, in reverse registration
    # order, and all of them received the view's exception.
    assert [name for name, _exc in calls] == ["last", "middle", "first"]
    assert all(type(exc) is RuntimeError and str(exc) == "boom" for _name, exc in calls)
    assert len({id(exc) for _name, exc in calls}) == 1

    # The teardown error is reported, either directly or inside a group.
    raised = exc_info.value
    if hasattr(raised, "exceptions"):
        leaves = []
        stack = list(raised.exceptions)
        while stack:
            item = stack.pop()
            if hasattr(item, "exceptions"):
                stack.extend(item.exceptions)
            else:
                leaves.append(item)
    else:
        leaves = [raised]

    assert any(
        type(error) is ValueError and str(error) == "teardown failure"
        for error in leaves
    )
