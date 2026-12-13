# V5 Milestone 2B — hybrid intelligence research

Additive, offline research code. No policy, runtime checkpoint, simulation server, dashboard, or dispatch changes. No real emergency use.

## Immediate external benchmark

From repo root:

```sh
uv run --with pandas --with catboost python -m evidence_workbench.benchmark_v5
```

Reuses cached 2023/2024 DfT STATS19 collision CSVs. Matched CatBoost configuration compares original features against a fixed allowlist of additional fields available in both years: first road class, junction detail/control, day of week, cyclic hour/month and two context interactions. Train-only validation chooses the feature set. The 2024 result is retrospective because it was examined in previous milestones. The source is police-recorded injury collisions, not dispatch labels. DfT notes coding changes around junction variables during the 2024 specification transition; this is a possible dataset shift. Source: https://www.gov.uk/government/statistical-data-sets/road-safety-open-data and https://www.gov.uk/government/publications/stats19-collection-and-use-impacts-of-the-2024-specification/stats19-collection-and-use-initial-impacts-of-transition-to-the-2024-specification . No outcome fields or IDs as features. Output: `proof-output/benchmark-v5.json`. Existing report is not overwritten. Model training is research-only.

## Fresh synthetic evaluation

```sh
uv run python -m evidence_workbench.hybrid collect evidence_workbench/proof-output/intelligence-m2b --per-split 36
```

108 seeded synthetic cases, 36 each in development/calibration/test. These seeds are distinct from 2A. Do not repeatedly collect with the same seeds and call it independent. The simulation state was captured under mock policy, not live policy. Collect once; have two different reviewers independently label their CSVs using the rubric in `INTELLIGENCE.md`. Use exact existing CSV columns and permitted enum values; don't disclose cases.json or predictions. Reviewers must not copy model outputs. Their qualifications and independence are not authenticated. No fabricated labels. Then:

```sh
uv run python -m evidence_workbench.hybrid freeze evidence_workbench/proof-output/intelligence-m2b
uv run python -m evidence_workbench.hybrid evaluate evidence_workbench/proof-output/intelligence-m2b
```

`freeze` must succeed before `evaluate`. It retains disagreements. Task-specific scoring uses agreements on each individual task; missing model responses count as incorrect. Minimum eight agreed cases per task per split is a software floor, not a statistical adequacy claim. Compare original questions, single-task changes, existing severity signal, compatibility heuristic, and conservative review. Choose each task on development only, fit priority temperature on calibration only (if Laya selected), then evaluate the frozen choices on held-out cases. Conservative review selection prioritizes missed review requirements; may choose always-review behavior. Resource compatibility only recommends a type; current captured state has ambulance availability, not other resource counts, which remain unknown. All outputs are shadow research, never actual assignments. No promotion to production. Report: `proof-output/intelligence-m2b/hybrid-evaluation.json`.

## Verification

```sh
uv run --with pandas --with catboost python -m pytest -q evidence_workbench/test_hybrid.py evidence_workbench/test_benchmark_v5.py
uv run python -m pytest -q evidence_workbench/test_intelligence.py
uv run pytest -q tests/jevcity
```

The packaged local tests use synthetic fixtures; actual external-data performance and live MLX inference require execution on the target Mac. No web dashboard integration yet. Reviewers should use a documented rubric and adjudicate disagreement independently before real validation. The examined 2A results are historical only; no claims of improved accuracy until measured.
