# ADIP Evidence Workbench

A research-first, local, read-only presentation of actual JevCity execution. The original ADIP and JevCity API, model wrappers, guardrails, 3D dashboard, and audit implementation remain intact. This is an incremental repository refactor, not a production rewrite. No remote branch is created automatically.

## Start the demo

From the repository root:

```sh
uv sync --frozen
uv run python evidence_workbench/run_demo.py
```

Open http://127.0.0.1:8210. The runner replays the repository's existing 11 synthetic reports (8 distinct incidents), injects additional emergency scenarios and out-of-range data, runs a What-If scenario, verifies audit integrity and displays the resulting records. It uses an isolated in-memory audit database and mock feeds, not a live dispatch service. Default Laya mode is MOCK. The UI serves a completed proof snapshot rather than continuous telemetry. To generate a new snapshot, restart the runner. To evaluate the real Laya checkpoint on Apple Silicon instead:

```sh
uv run python evidence_workbench/run_demo.py --mode live
```

Use `--no-serve` to export a proof file and get a nonzero exit status when any check fails. Proof files are saved in `evidence_workbench/proof-output/`. Do not confuse proof of software behavior with accuracy against independent labels.

## External real-data experiment

In a second terminal at the repository root:

```sh
uv run --with pandas python evidence_workbench/benchmark.py
```

The script downloads UK Department for Transport STATS19 collision files (2023 train, 2024 held-out test), validates years and collision IDs, excludes direct outcome fields, fits a majority baseline and balanced logistic regression, and reports accuracy, macro F1, balanced accuracy, log loss, ECE and confusion matrices. No results are shown until the benchmark completes. The files are historical, police-recorded personal injury collisions in Great Britain, not Peshawar or emergency dispatch outcomes. Their recording may contain retrospective information; this is not prospective clinical or operational validation. The experiment does not modify JevCity's deployed models.

Official data source: https://www.gov.uk/government/statistical-data-sets/road-safety-open-data (Open Government Licence v3.0). CSV downloads:
- https://data.dft.gov.uk/road-accidents-safety-data/dft-road-casualty-statistics-collision-2023.csv
- https://data.dft.gov.uk/road-accidents-safety-data/dft-road-casualty-statistics-collision-2024.csv

If downloading fails, download both CSV files manually from the official page, then pass `--train /path/to/2023.csv --test /path/to/2024.csv`. The result labels manually supplied files as unverified. Keep original files and hashes for reproducibility. Reload the Research benchmark tab after the benchmark completes. Raw CSVs are not bundled or tracked in Git.

## Independent Laya review

First generate a proof run, preferably with `--mode live` for actual model evaluation. Replace `PROOF_FILE.json` below with the exact proof file path printed in Terminal. Export cases with blank labels:

```sh
uv run python evidence_workbench/annotations.py PROOF_FILE.json reviewer-labels.csv
```

Ask a domain reviewer who has not seen model outputs to label priority (LOW, MEDIUM, HIGH, CRITICAL), resource (ambulance, fire_truck, police_unit, flood_response_unit, traffic_management_unit, none), and human_review (true/false). Enter a reviewer identifier, preserve report content and do not fill labels from policy outputs. Reviewer independence cannot be authenticated by the script. Do not upload identifying incident information. Score after the labels are filled:

```sh
uv run python evidence_workbench/annotations.py PROOF_FILE.json reviewer-labels.csv --score
```

Reviewer agreement on synthetic scenarios is still not real-world validation. Keep mock and live evaluations separate. The reviewer and external research reports can be loaded by the UI's Research benchmark tab. Neither is used to change deployed thresholds.

## Verification

```sh
uv run --with pandas pytest -q evidence_workbench/tests
uv run ruff check .
uv run pytest -q
cd dashboard && pnpm install --frozen-lockfile && pnpm lint && pnpm test && pnpm build
```

The package's seven tests cover temporal holdout evaluation, duplicate/wrong-year rejection, blind-label export, invalid labels and missing predictions. They use synthetic fixtures, not the official CSVs. Full repository tests and real MLX inference must be run on the target Mac. A failed gate must remain visible; no fabricated results or lowered thresholds. For production use, independent emergency-response data, domain review, calibration, prospective safety validation and operational authorization are still necessary.
