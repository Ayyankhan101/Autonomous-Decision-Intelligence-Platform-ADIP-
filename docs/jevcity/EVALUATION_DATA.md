# JevCity Laya evaluation data

The existing `fixtures/jevcity_decisions.jsonl` is a **regression set for policy agreement**. Its 84 states come from seven simulator sessions, and its labels are derived from JevCity policy. Development has already used its results. It is neither an untouched test set nor independent evidence of incident outcomes.

## Collecting new data

Use separate development, calibration, and test sets. Keep every record from an incident or simulator session in one set. Assign a stable `source_group` to that incident/session and a unique `record_id` to each state. A test set must be collected and sealed before prompts, state rendering, calibration, or weights are selected. Repeatedly inspecting its scores makes it a development set.

For real incident quality claims, a qualified reviewer should label each question using a fixed rubric without seeing Laya predictions. Record reviewer identity or an auditable reference, disagreements, and final adjudication outside the scored JSONL. Policy-generated labels can support policy-agreement experiments only. New simulator seeds can test variation within the simulator, not real-world validity.

Each scored JSONL row has `record_id`, `source_group`, `state` (a valid `LayaState`), and `expected` with exactly `priority`, `needs_human_review` (JSON boolean), and `recommended_resource_type`. Unlabeled drafts must be kept outside the manifest.

The manifest names one or more sets, with paths relative to the manifest:

```json
{
  "datasets": [
    {
      "role": "development",
      "path": "development.jsonl",
      "label_provenance": "independent_expert_review",
      "source_kind": "incident_records"
    },
    {
      "role": "calibration",
      "path": "calibration.jsonl",
      "label_provenance": "independent_expert_review",
      "source_kind": "incident_records"
    },
    {
      "role": "test",
      "path": "test.jsonl",
      "label_provenance": "independent_expert_review",
      "source_kind": "incident_records"
    }
  ]
}
```

Run `uv run python evals/run_jevcity_eval.py --manifest /path/to/manifest.json --role development --strict`. The validator rejects missing labels, invalid answer types/classes, duplicate records or inputs, and source groups shared across roles before loading the checkpoint. Reports record data and manifest hashes, provenance, question version/hash, checkpoint, and renderer hash. The legacy `--file` command remains a regression run.

The validator checks only sets named in the manifest. Provenance fields are declarations, not proof that reviewers were independent. Exact duplicate checks do not catch related incidents whose identifiers or details changed. Source grouping and an external review record remain necessary. A legacy `--file` run on any file other than the known fixture reports unspecified label provenance and source kind.

Use development results to choose question/state changes or training candidates. Fit confidence calibration on calibration data only. Evaluate one selected candidate on the sealed test set against the frozen accuracy ≥ 0.70 and ECE ≤ 0.15 gates; report per-question errors and critical-case recall as well. A passing synthetic policy-agreement score must retain that narrower description.
