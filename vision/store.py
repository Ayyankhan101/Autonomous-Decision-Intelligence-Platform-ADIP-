"""Content-addressed image storage: bytes keyed by sha256, metadata registry
capped like jevcity's sandbox_store (oldest evicted), except that an image an incident
cites is never evicted. No wall-clock timestamps — image metadata must never introduce a
host-clock time base."""
from __future__ import annotations

import base64
import binascii
import hashlib
import re
import threading
from collections.abc import Callable, Iterable
from contextlib import AbstractContextManager, nullcontext
from pathlib import Path

from pydantic import BaseModel, ConfigDict

from .schema import MAX_IMAGE_BYTES, VisionFacts

_EXT_BY_MIME = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp"}
MAX_STORE_ENTRIES = 50
_STORED_NAME = re.compile(r"^[0-9a-f]{64}\.(?:png|jpg|webp)$")


def sniff_mime(data: bytes) -> str | None:
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def decode_b64(image_b64: str) -> bytes:
    """Strict base64 decode + size cap; raises ValueError with a client-safe message."""
    if len(image_b64) > 7_000_000:
        raise ValueError("image_b64 too large")
    try:
        data = base64.b64decode(image_b64, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError("image_b64 is not valid base64") from exc
    if len(data) > MAX_IMAGE_BYTES:
        raise ValueError(f"image exceeds {MAX_IMAGE_BYTES} bytes")
    return data


class ImageMeta(BaseModel):
    model_config = ConfigDict(extra="forbid")

    image_id: str
    mime: str
    size_bytes: int
    facts: VisionFacts | None = None


class ImageStoreFull(ValueError):
    """The store is at its cap and every image in it is cited by an incident."""


class ImageStore:
    """`cited` returns the ids of the images that incidents cite now; they are never evicted.
    `guard` is held while that set is read and an image is removed, so that an image cannot
    become cited in between (pass the lock that attaching an image takes)."""

    def __init__(
        self,
        root: Path,
        max_entries: int = MAX_STORE_ENTRIES,
        *,
        cited: Callable[[], Iterable[str]] | None = None,
        guard: AbstractContextManager | None = None,
    ) -> None:
        self.root = Path(root)
        self.max_entries = max_entries
        self._meta: dict[str, ImageMeta] = {}  # insertion order = eviction order
        self._cited = cited
        self._guard = guard if guard is not None else nullcontext()
        self._put_lock = threading.Lock()

    def _file(self, image_id: str, mime: str) -> Path:
        return self.root / f"{image_id}.{_EXT_BY_MIME[mime]}"

    def put(self, data: bytes, mime: str) -> str:
        sha = hashlib.sha256(data).hexdigest()
        with self._put_lock:
            if sha not in self._meta:
                self._make_room()  # may refuse: nothing is written before it has decided
            self.root.mkdir(parents=True, exist_ok=True)
            path = self._file(sha, mime)
            if not path.exists():
                path.write_bytes(data)
            if sha not in self._meta:
                self._meta[sha] = ImageMeta(image_id=sha, mime=mime, size_bytes=len(data))
        return sha

    def _make_room(self) -> None:
        """Evict the oldest image that no incident cites until one more fits."""
        while len(self._meta) >= self.max_entries:
            with self._guard:
                cited = set(self._cited()) if self._cited is not None else set()
                victim = next((sha for sha in self._meta if sha not in cited), None)
                if victim is None:
                    raise ImageStoreFull(
                        f"image store is full: all {len(self._meta)} stored images are cited "
                        "by incidents, so none can be removed to make room")
                old = self._meta.pop(victim)  # plain dict: first key = oldest
                self._file(victim, old.mime).unlink(missing_ok=True)

    def clear_orphans(self) -> int:
        """Delete image files that have no entry, for example after a restart (the registry
        lives in memory, so nothing could ever reach them again). Only plain files named like a
        stored image (64 hex digits and png, jpg or webp) directly in this folder are touched:
        no subfolder, no symbolic link, nothing else. Call it once when the application starts,
        not from the constructor, so that merely building a store removes nothing."""
        if not self.root.is_dir():
            return 0
        removed = 0
        with self._put_lock:
            known = {self._file(sha, meta.mime).name for sha, meta in self._meta.items()}
            for path in self.root.iterdir():
                if (_STORED_NAME.match(path.name) and path.name not in known
                        and not path.is_symlink() and path.is_file()):
                    path.unlink(missing_ok=True)
                    removed += 1
        return removed

    def meta(self, image_id: str) -> ImageMeta | None:
        return self._meta.get(image_id)

    def set_facts(self, image_id: str, facts: VisionFacts) -> None:
        meta = self._meta.get(image_id)
        if meta is None:
            raise KeyError(image_id)
        meta.facts = facts

    def get_bytes(self, image_id: str) -> bytes | None:
        meta = self._meta.get(image_id)
        if meta is None:
            return None
        path = self._file(image_id, meta.mime)
        return path.read_bytes() if path.exists() else None

    def path(self, image_id: str) -> Path | None:
        meta = self._meta.get(image_id)
        if meta is None:
            return None
        p = self._file(image_id, meta.mime)
        return p if p.exists() else None
