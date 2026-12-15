import json

import pytest

from evals.finetune_jevcity import FROZEN, SPLITS, validate_splits


def test_finetuning_excludes_frozen_and_cross_split_rendered_inputs(tmp_path):
    frozen = json.loads(FROZEN.read_text().splitlines()[0])

    def example(group, report, incident):
        return {
            "source_group": group, "record_id": f"{group}-{report}",
            "state": {**frozen["state"], "incident_id": incident}, "expected": frozen["expected"],
        }

    paths = {split: tmp_path / f"{split}.jsonl" for split in SPLITS}
    examples = {
        "train": [
            example("sim-100-101", "frozen", frozen["state"]["incident_id"]),
            example("sim-100-101", "cross", "inc-cross"),
            example("sim-100-101", "keep", "inc-train"),
            example("sim-100-101", "duplicate", "inc-train"),
        ],
        "validation": [
            example("sim-200-201", "cross", "inc-cross"),
            example("sim-200-201", "keep", "inc-validation"),
        ],
        "calibration": [example("sim-300-301", "keep", "inc-calibration")],
    }
    for split, rows in examples.items():
        paths[split].write_text("".join(json.dumps(row) + "\n" for row in rows))
    filtered = validate_splits(paths, FROZEN)
    assert {split: [row["state"]["incident_id"] for row in rows] for split, rows in filtered.items()} == {
        "train": ["inc-train"], "validation": ["inc-validation"], "calibration": ["inc-calibration"],
    }

    paths["calibration"].write_text(json.dumps(example("sim-42-7", "frozen-group", "inc-unique")))
    with pytest.raises(ValueError, match="overlaps calibration and C4"):
        validate_splits(paths, FROZEN)
