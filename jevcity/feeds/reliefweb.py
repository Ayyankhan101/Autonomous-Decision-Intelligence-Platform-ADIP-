"""ReliefWeb disasters feed (free, no API key). Situational context, NOT incidents.

Returns `FeedAdvisory` records for the dashboard context strip. It never emits an
EventEnvelope — a disaster listing is not a triageable incident in this system,
and inventing one would misrepresent the data. Surfaced via FeedsResponse.advisories.
"""
from __future__ import annotations

import os
from datetime import datetime
from urllib.parse import quote

from jevcity.schemas import FeedAdvisory

from .base import FeedError, clip, unique_advisories
from .public_context import _url

URL = (
    "https://api.reliefweb.int/v2/disasters"
    "?appname={appname}"
    "&filter[field][0]=country&filter[value][0]=Pakistan"
    "&limit=5&fields[include][]=name&fields[include][]=url"
    "&fields[include][]=date&sort[]=date:desc"
)


class ReliefWebFeed:
    name = "reliefweb"

    def __init__(self, client) -> None:
        self._client = client
        self.advisories: list[FeedAdvisory] = []

    def poll(self) -> list[FeedAdvisory]:
        try:
            appname = os.environ.get("RELIEFWEB_APPNAME", "").strip()
            if not appname:
                raise FeedError("ReliefWeb requires an approved appname")
            resp = self._client.get(URL.format(appname=quote(appname, safe="")))
            resp.raise_for_status()
            payload = resp.json()
        except Exception as exc:
            raise FeedError(f"reliefweb: {type(exc).__name__}") from exc
        if not isinstance(payload, dict) or not isinstance(payload.get("data"), list):
            raise FeedError("reliefweb: invalid data collection")
        out: list[FeedAdvisory] = []
        for row in payload["data"]:
            try:
                out.append(self._record(row))
            except (ValueError, TypeError, AttributeError, OverflowError):
                continue  # one malformed record never fails the poll
        out = unique_advisories(out)
        self.advisories = out
        return out

    @staticmethod
    def _record(row: dict) -> FeedAdvisory:
        fields = row.get("fields") or {}
        title = fields.get("name") or "untitled advisory"
        if not isinstance(title, str):
            raise TypeError("title is not text")
        url = None
        url_field = fields.get("url")
        if isinstance(url_field, dict):
            url = url_field.get("url")
        elif isinstance(url_field, str):
            url = url_field
        published = None
        date_field = fields.get("date")
        if isinstance(date_field, dict) and date_field.get("created"):
            try:
                published = datetime.fromisoformat(
                    str(date_field["created"]).replace("Z", "+00:00")
                )
            except ValueError:
                published = None
        # Only plain web links are kept, as in the other feeds.
        return FeedAdvisory(title=clip(title), url=_url(url), published=published)
