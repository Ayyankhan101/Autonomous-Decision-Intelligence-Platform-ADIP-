from pathlib import Path

from vision.schema import DamageSeverity, SceneType, VisionFacts, VisionMode
from vision.store import ImageStore, sniff_mime

PNG = Path("fixtures/vision/scene.png").read_bytes()
NOT_IMAGE = Path("fixtures/vision/not-image.txt").read_bytes()


def test_sniff_mime():
    assert sniff_mime(PNG) == "image/png"
    assert sniff_mime(NOT_IMAGE) is None
    assert sniff_mime(b"\xff\xd8\xff\xe0rest") == "image/jpeg"
    assert sniff_mime(b"RIFFxxxxWEBP") == "image/webp"


def test_put_is_content_addressed_and_idempotent(tmp_path):
    store = ImageStore(tmp_path)
    sha1 = store.put(PNG, "image/png")
    sha2 = store.put(PNG, "image/png")
    assert sha1 == sha2  # same bytes -> same id
    assert store.get_bytes(sha1) == PNG
    assert (tmp_path / f"{sha1}.png").is_file()


def test_set_and_get_facts(tmp_path):
    store = ImageStore(tmp_path)
    sha = store.put(PNG, "image/png")
    assert store.meta(sha).facts is None
    facts = VisionFacts(
        image_sha256=sha, scene=SceneType.FIRE, objects=["flames"],
        damage_severity=DamageSeverity.HIGH, injuries_visible=None,
        confidence={"scene": 0.8}, model_id="mock-vlm", model_version="0.1.0",
        mode=VisionMode.MOCK, latency_ms=1.0,
    )
    store.set_facts(sha, facts)
    assert store.meta(sha).facts == facts
    assert store.meta("0" * 64) is None
    assert store.get_bytes("0" * 64) is None


def test_evicts_oldest_beyond_cap(tmp_path):
    store = ImageStore(tmp_path, max_entries=2)
    shas = [store.put(bytes([i]) * 4, "image/png") for i in range(3)]
    assert store.meta(shas[0]) is None  # oldest evicted
    assert not (tmp_path / f"{shas[0]}.png").exists()
    assert store.meta(shas[1]) is not None
    assert store.meta(shas[2]) is not None


# --- evidence is never evicted; stray files are cleared (platform-11, platform-12) ---------

import threading  # noqa: E402

import pytest  # noqa: E402

from vision.store import ImageStoreFull  # noqa: E402


def _image(i: int) -> bytes:
    return b"\x89PNG\r\n\x1a\n" + bytes([i]) * 16


def test_an_image_that_is_cited_is_never_evicted(tmp_path):
    cited: set[str] = set()
    store = ImageStore(tmp_path, max_entries=2, cited=lambda: cited)
    first = store.put(_image(1), "image/png")
    second = store.put(_image(2), "image/png")
    cited.add(first)

    third = store.put(_image(3), "image/png")

    assert store.meta(first) is not None and store.get_bytes(first) == _image(1)
    assert store.meta(second) is None  # the oldest image that nothing cites
    assert not (tmp_path / f"{second}.png").exists()
    assert store.meta(third) is not None


def test_the_upload_is_refused_when_every_stored_image_is_cited(tmp_path):
    store = ImageStore(tmp_path, max_entries=2, cited=lambda: set(store._meta))
    a = store.put(_image(1), "image/png")
    b = store.put(_image(2), "image/png")

    with pytest.raises(ImageStoreFull, match="cited"):
        store.put(_image(3), "image/png")

    assert store.meta(a) and store.meta(b)
    assert sorted(p.name for p in tmp_path.iterdir()) == sorted([f"{a}.png", f"{b}.png"])


def test_putting_a_stored_image_again_is_not_refused_when_the_store_is_full(tmp_path):
    store = ImageStore(tmp_path, max_entries=1, cited=lambda: set(store._meta))
    a = store.put(_image(1), "image/png")

    assert store.put(_image(1), "image/png") == a


def test_the_cited_set_is_read_when_room_is_needed(tmp_path):
    cited: set[str] = set()
    store = ImageStore(tmp_path, max_entries=1, cited=lambda: cited)
    a = store.put(_image(1), "image/png")
    cited.add(a)
    with pytest.raises(ImageStoreFull):
        store.put(_image(2), "image/png")

    cited.clear()  # the incident was reset

    store.put(_image(2), "image/png")
    assert store.meta(a) is None


def test_the_guard_is_held_while_the_cited_set_is_read_and_an_image_removed(tmp_path):
    events: list[str] = []

    class Guard:
        def __enter__(self):
            events.append("enter")

        def __exit__(self, *exc):
            events.append("exit")

    def cited():
        events.append("read")
        return set()

    store = ImageStore(tmp_path, max_entries=1, cited=cited, guard=Guard())
    store.put(_image(1), "image/png")
    assert events == []  # room was free: no lock taken
    store.put(_image(2), "image/png")
    assert events == ["enter", "read", "exit"]


def _hex(i: int) -> str:
    return f"{i:064x}"


def test_clear_orphans_removes_only_stray_image_files_in_the_folder(tmp_path):
    store = ImageStore(tmp_path)
    kept = store.put(_image(1), "image/png")
    strays = [tmp_path / f"{_hex(1)}.png", tmp_path / f"{_hex(2)}.jpg", tmp_path / f"{_hex(3)}.webp"]
    others = [
        tmp_path / "README.md", tmp_path / ".gitkeep", tmp_path / f"{_hex(4)}.gif",
        tmp_path / f"{_hex(5)}.png.bak", tmp_path / ("A" * 64 + ".png"),
        tmp_path / ("a" * 63 + ".png"),
    ]
    for path in [*strays, *others]:
        path.write_bytes(b"x")
    nested = tmp_path / "sub"
    nested.mkdir()
    (nested / f"{_hex(6)}.png").write_bytes(b"x")
    (tmp_path / f"{_hex(7)}.png").mkdir()  # a folder with an image name
    outside = tmp_path.parent / f"{tmp_path.name}-outside.png"
    outside.write_bytes(b"x")
    (tmp_path / f"{_hex(8)}.png").symlink_to(outside)

    removed = store.clear_orphans()

    assert removed == 3
    assert not any(p.exists() for p in strays)
    assert all(p.exists() for p in others)
    assert (nested / f"{_hex(6)}.png").exists()
    assert (tmp_path / f"{_hex(7)}.png").is_dir()
    assert outside.exists() and (tmp_path / f"{_hex(8)}.png").is_symlink()
    assert (tmp_path / f"{kept}.png").exists()  # it has an entry


def test_building_a_store_removes_nothing(tmp_path):
    stray = tmp_path / f"{_hex(1)}.png"
    stray.write_bytes(b"x")

    ImageStore(tmp_path)

    assert stray.exists()


def test_clear_orphans_on_a_folder_that_does_not_exist(tmp_path):
    assert ImageStore(tmp_path / "nowhere").clear_orphans() == 0


def test_concurrent_puts_never_pass_the_cap(tmp_path):
    store = ImageStore(tmp_path, max_entries=5)
    threads = [threading.Thread(target=store.put, args=(_image(i), "image/png"))
               for i in range(40)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()

    assert len(store._meta) == 5
    assert len(list(tmp_path.iterdir())) == 5
