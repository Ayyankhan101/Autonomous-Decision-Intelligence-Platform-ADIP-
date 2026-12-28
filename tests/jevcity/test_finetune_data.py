"""The cases that Laya learned from must not be the cases that it is scored on."""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "evals"))

from gen_finetune_data import FIXED, content  # noqa: E402

DATA = "datasets/jevcity/laya-finetune-v1"


def _inputs(path: str) -> set[str]:
    return {content(json.loads(line)["state"]) for line in (ROOT / path).read_text().splitlines() if line}


def test_no_scored_case_was_used_for_training():
    learned = _inputs(f"{DATA}/train.jsonl") | _inputs(f"{DATA}/calibration.jsonl")
    assert len(learned) > 2000
    for path in [*FIXED, f"{DATA}/test.jsonl"]:
        assert not learned & _inputs(path), path
