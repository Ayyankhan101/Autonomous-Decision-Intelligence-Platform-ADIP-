from datetime import UTC, datetime, timedelta

import pytest

from tools.check_live_feeds import PUBLIC_SOURCES, passed, summarize


@pytest.mark.parametrize(("fields", "outcome"), [
    ({}, "ok"),
    ({"ok": False, "consecutive_failures": 1}, "failed"),
    ({"ok": False, "last_poll": None}, "pending"),
    ({"last_poll": "2026-01-01T11:49:00Z"}, "stale"),
    ({"ok": False, "detail": "not_configured", "last_poll": None}, "not_configured"),
])
def test_source_status_from_last_poll(fields, outcome):
    now = datetime(2026, 1, 1, 12, tzinfo=UTC)
    report = summarize({
        "name": "weather", "ok": True, "consecutive_failures": 0,
        "last_poll": (now - timedelta(seconds=20)).isoformat(),
        "events_last_poll": 0, **fields,
    }, now)
    assert report["status"] == outcome
    assert report["records_after_filter"] == (0 if outcome == "ok" else None)


def test_only_optional_reliefweb_can_be_unconfigured():
    sources = [{"source": source, "status": "ok"} for source in PUBLIC_SOURCES]
    assert passed(sources + [{"source": "reliefweb", "status": "not_configured"}])
    assert not passed(sources + [{"source": "reliefweb", "status": "failed"}])
    assert not passed(sources[1:])
    assert not passed(sources[1:] + [{"source": "weather", "status": "not_configured"}])
