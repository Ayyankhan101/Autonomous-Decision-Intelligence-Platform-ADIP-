from __future__ import annotations

import hashlib
import json
from pathlib import Path

from pydantic import ValidationError

from jevcity.decision_engine.laya_adapter.questions import QUESTIONS
from jevcity.decision_engine.laya_adapter.state_text import render_state
from jevcity.schemas import LayaState


def _read(path: Path) -> tuple[str, str]:
    try:
        data = path.read_bytes()
        return data.decode("utf-8"), hashlib.sha256(data).hexdigest()
    except (OSError, UnicodeError) as exc:
        raise ValueError(f"{path}: {exc}") from exc


def _object(text: str, where: str) -> dict:
    def unique_keys(pairs: list[tuple]) -> dict:
        result = {}
        for key, value in pairs:
            if key in result:
                raise ValueError(f"duplicate JSON key {key!r}")
            result[key] = value
        return result

    try:
        obj = json.loads(text, object_pairs_hook=unique_keys)
    except ValueError as exc:
        raise ValueError(f"{where}: {exc}") from exc
    if not isinstance(obj, dict):
        raise ValueError(f"{where}: expected a JSON object")
    return obj


def _string(obj: dict, key: str, where: str) -> str:
    value = obj.get(key)
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{where}: {key} must be a nonempty string")
    return value.strip()


def _check_labels(labels: object, where: str) -> None:
    if not isinstance(labels, dict) or labels.keys() != QUESTIONS.keys():
        raise ValueError(f"{where}: expected must contain exactly {', '.join(QUESTIONS)}")
    for key, question in QUESTIONS.items():
        value = labels[key]
        if question.type == "choice":
            if not isinstance(value, str) or value not in question.criteria:
                raise ValueError(f"{where}: {key} must be one of {', '.join(question.criteria)}")
        elif not isinstance(value, bool):
            raise ValueError(f"{where}: {key} must be a JSON boolean")


def load_manifest(path: Path) -> dict:
    path = Path(path).resolve()
    text, manifest_sha256 = _read(path)
    entries = _object(text, str(path)).get("datasets")
    if not isinstance(entries, list) or not entries:
        raise ValueError(f"{path}: datasets must be a nonempty array")
    datasets = {}
    ids = set()
    states = set()
    group_roles = {}
    for index, entry in enumerate(entries):
        where = f"{path}: datasets[{index}]"
        if not isinstance(entry, dict):
            raise ValueError(f"{where}: expected an object")
        role = _string(entry, "role", where)
        if role not in {"development", "calibration", "test"} or role in datasets:
            raise ValueError(f"{where}: invalid or duplicate role {role!r}")
        dataset_path = (path.parent / _string(entry, "path", where)).resolve()
        provenance = _string(entry, "label_provenance", where)
        source_kind = _string(entry, "source_kind", where)
        data, sha256 = _read(dataset_path)
        rows = []
        for line_number, line in enumerate(data.splitlines(), 1):
            if not line.strip():
                continue
            where = f"{dataset_path}:{line_number}"
            row = _object(line, where)
            record_id = _string(row, "record_id", where)
            group = _string(row, "source_group", where)
            if record_id in ids:
                raise ValueError(f"{where}: duplicate record_id {record_id!r}")
            if group in group_roles and group_roles[group] != role:
                raise ValueError(f"{where}: source_group {group!r} overlaps roles "
                                 f"{group_roles[group]!r} and {role!r}")
            try:
                state = LayaState.model_validate(row.get("state"))
            except ValidationError as exc:
                raise ValueError(f"{where}: invalid state: {exc}") from exc
            state_key = hashlib.sha256(render_state(state).encode()).digest()
            if state_key in states:
                raise ValueError(f"{where}: duplicate state for record_id {record_id!r}")
            _check_labels(row.get("expected"), where)
            ids.add(record_id)
            group_roles[group] = role
            states.add(state_key)
            rows.append({**row, "record_id": record_id, "source_group": group})
        if not rows:
            raise ValueError(f"{dataset_path}: dataset is empty")
        datasets[role] = {
            "path": dataset_path, "rows": rows, "sha256": sha256,
            "label_provenance": provenance, "source_kind": source_kind,
        }
    return {"manifest_sha256": manifest_sha256, "datasets": datasets}
