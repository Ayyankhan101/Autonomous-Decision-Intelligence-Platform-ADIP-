import hashlib
import json

import pytest

from evals.jevcity_dataset import load_manifest


def row(record_id):
    return {
        "record_id": record_id,
        "source_group": f"group-{record_id}",
        "state": {
            "incident_id": record_id, "incident_type": "accident", "zone": "north",
            "simulated_time": "2026-09-27T10:00:01Z", "data_quality_score": 0.1,
            "available_ambulances": 2, "active_competing_incidents": 0,
        },
        "expected": {
            "priority": "HIGH", "needs_human_review": False,
            "recommended_resource_type": "ambulance",
        },
    }


def manifest(tmp_path, splits):
    datasets = []
    for role, records in splits.items():
        path = tmp_path / f"{role}.jsonl"
        path.write_text("".join(json.dumps(record) + "\n" for record in records))
        datasets.append({
            "role": role, "path": path.name, "source_kind": "synthetic",
            "label_provenance": "Test fixture",
        })
    path = tmp_path / "manifest.json"
    path.write_text(json.dumps({"datasets": datasets}))
    return path


def test_valid_manifest_resolves_paths_and_hashes_exact_bytes(tmp_path, monkeypatch):
    splits = {role: [row(role)] for role in ("development", "calibration", "test")}
    extra = row("extra")
    extra["source_group"] = splits["test"][0]["source_group"]
    splits["test"].append(extra)
    path = manifest(tmp_path, splits)
    monkeypatch.chdir(tmp_path.parent)
    result = load_manifest(path)
    assert result["manifest_sha256"] == hashlib.sha256(path.read_bytes()).hexdigest()
    assert result["datasets"].keys() == splits.keys()
    for role, records in splits.items():
        source = tmp_path / f"{role}.jsonl"
        assert result["datasets"][role] == {
            "path": source, "rows": records, "sha256": hashlib.sha256(source.read_bytes()).hexdigest(),
            "label_provenance": "Test fixture", "source_kind": "synthetic",
        }


@pytest.mark.parametrize(("key", "value"), [
    ("priority", "high"), ("priority", 1), ("recommended_resource_type", "other"),
    ("recommended_resource_type", []), ("needs_human_review", 0), ("needs_human_review", "false"),
])
def test_invalid_labels(tmp_path, key, value):
    record = row("one")
    record["expected"][key] = value
    with pytest.raises(ValueError, match=rf"test.jsonl:1: {key}"):
        load_manifest(manifest(tmp_path, {"test": [record]}))


@pytest.mark.parametrize("labels", [None, {}, {"priority": "LOW"}, {**row("x")["expected"], "other": 1}])
def test_requires_exactly_three_labels(tmp_path, labels):
    record = row("one")
    record.pop("expected")
    if labels is not None:
        record["expected"] = labels
    with pytest.raises(ValueError, match="expected must contain exactly"):
        load_manifest(manifest(tmp_path, {"development": [record]}))


@pytest.mark.parametrize(("key", "value", "error"), [
    ("record_id", "", "record_id"), ("source_group", " ", "source_group"),
    ("source_group", None, "source_group"), ("state", {"incident_type": "??? "}, "invalid state"),
])
def test_invalid_records(tmp_path, key, value, error):
    record = {**row("one"), key: value}
    with pytest.raises(ValueError, match=error):
        load_manifest(manifest(tmp_path, {"calibration": [record]}))


@pytest.mark.parametrize(("key", "error"), [
    ("record_id", "duplicate record_id"), ("state", "duplicate state"),
    ("source_group", "overlaps roles"),
])
def test_rejects_leakage_across_roles(tmp_path, key, error):
    first, second = row("one"), row("two")
    second[key] = first[key]
    if key == "state":
        second[key] = {**second[key], "weather": None}
    with pytest.raises(ValueError, match=error):
        load_manifest(manifest(tmp_path, {"development": [first], "test": [second]}))


@pytest.mark.parametrize(("key", "error"), [("record_id", "duplicate record_id"), ("state", "duplicate state")])
def test_rejects_duplicates_within_role(tmp_path, key, error):
    first, second = row("one"), row("two")
    second[key] = first[key]
    with pytest.raises(ValueError, match=error):
        load_manifest(manifest(tmp_path, {"test": [first, second]}))


@pytest.mark.parametrize(("splits", "error"), [
    ({}, "nonempty array"), ({"test": []}, "dataset is empty"),
    ({"train": [row("one")]}, "invalid or duplicate role"),
])
def test_invalid_splits(tmp_path, splits, error):
    with pytest.raises(ValueError, match=error):
        load_manifest(manifest(tmp_path, splits))


@pytest.mark.parametrize("field", ["label_provenance", "source_kind", "path"])
def test_requires_dataset_metadata(tmp_path, field):
    path = manifest(tmp_path, {"test": [row("one")]})
    config = json.loads(path.read_text())
    del config["datasets"][0][field]
    path.write_text(json.dumps(config))
    with pytest.raises(ValueError, match=field):
        load_manifest(path)


def test_rejects_duplicate_role(tmp_path):
    path = manifest(tmp_path, {"test": [row("one")]})
    config = json.loads(path.read_text())
    config["datasets"] *= 2
    path.write_text(json.dumps(config))
    with pytest.raises(ValueError, match="duplicate role"):
        load_manifest(path)


def test_malformed_json_reports_file_and_line(tmp_path):
    path = manifest(tmp_path, {"test": [row("one")]})
    with (tmp_path / "test.jsonl").open("a") as dataset:
        dataset.write('{"expected": null, "expected": {}}\n')
    with pytest.raises(ValueError, match="test.jsonl:2: duplicate JSON key 'expected'"):
        load_manifest(path)
