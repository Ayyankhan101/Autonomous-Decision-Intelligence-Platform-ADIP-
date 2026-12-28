# Source code package

`jevcity-adip-source.zip` is a snapshot of the project taken on 26 December 2026. It contains the files tracked in the repository only: no virtual environment, no `node_modules`, no local databases, no accounts and no passwords.

It is the code of the `main` branch without the `submission/` folder. It includes the correction of 25 December, merged on 26 December as pull request 79: the automatic path now checks that the kind of unit Laya proposes suits the incident (test file `tests/jevcity/test_automatic_unit_type.py`).

The full history, pull requests and continuous-integration runs are in the repository: <https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP->. The code is licensed under Apache 2.0 (see `LICENSE` in the archive).

## How to run it

Requirements: Python 3.11 or newer with [uv](https://docs.astral.sh/uv/), and Node with pnpm for the dashboard. Unzip, open a terminal in the `jevcity-adip` folder, and run:

```
git init                            # one test asks git which files are ignored
uv sync
cd dashboard && pnpm install && pnpm build && cd ..
uv run pytest -m 'not model'        # 1,509 tests, no model download needed
uv run ruff check                   # lint
```

Without `pnpm build`, one test is skipped. Without `git init`, one test fails, because it needs a git folder. Neither is a fault in the program.

Start the demo with simulated data and the scripted adviser:

```
uv run uvicorn jevcity.api.app:app --no-proxy-headers --port 8200
```

Then open <http://127.0.0.1:8200>. The server also serves the built dashboard. The dashboard has its own checks: `pnpm lint` and `pnpm test` in `dashboard/`.

Settings are environment variables, listed in `.env.example`. The most useful ones:

| Variable | Meaning |
| --- | --- |
| `JEVCITY_LAYA_MODE` | `mock` (scripted adviser), `cache` or `live` (the real model) |
| `JEVCITY_FEED_MODE` | `mock` or `live` (public feeds, shown as context only) |
| `JEVCITY_LOGIN` | `1` switches on sign-in with roles; it is off by default |
| `JEVCITY_OSRM_URL` | address of an own road router |
| `JEVCITY_SERVICE_RADIUS_KM` | size of the service area, 50 km by default |

The real model needs an Apple Silicon computer with MLX and a downloaded checkpoint. Everything else runs without it. The steps for live mode are in `docs/jevcity/LIVE_MODE.md` and `docs/jevcity/DEMO_RUNBOOK.md`.

## Where to look

| Topic | Location |
| --- | --- |
| The guardrail: 18 rules in fixed order | `jevcity/decision_engine/guardrail/policy.py` |
| The confidence gates | `jevcity/decision_engine/guardrail/confidence.py` |
| Choice of a unit, and the table that checks Laya's proposal | `jevcity/decision_engine/guardrail/allocate.py` |
| How Laya is asked, with time limit and circuit breaker | `jevcity/decision_engine/laya_adapter/adapter.py` |
| Service area and road time | `jevcity/geo.py`, `jevcity/routing.py` |
| Audit log: append-only, hash chain | `jevcity/audit/log.py`, `jevcity/audit/export.py` |
| Interface of the server, and who may do what | `jevcity/api/app.py`, `jevcity/api/access.py` |
| Dashboard (React, TypeScript) | `dashboard/src/` |
| Evaluation of Laya and its result files | `evals/`, `evals/results/` |
| Tests to read first | `tests/jevcity/test_guardrail_invariants.py`, `test_service_area.py`, `test_automatic_unit_type.py`, `test_audit_persistence.py`, `test_override_guard.py` |
| Design, quality and professional-practice documents | `docs/jevcity/` (`GUARDRAIL.md`, `LAYA_MODEL_CARD.md`, `PROFESSIONAL_PRACTICES.md`, `QA.md`) |

The main experiment of the final report is `../assets/guardrail_experiment.py`, with its result in `../assets/guardrail-experiment.json`. Start it from the unzipped folder with `PYTHONPATH=$PWD uv run python <path to the script>`.

## Tools used

Python, FastAPI, scikit-learn, pytest and ruff; React, TypeScript, Vite and Vitest; Playwright for browser checks; SQLite; Apple MLX for the model; OpenStreetMap data; git and GitHub Actions for version control and continuous integration. Parts of the code and documents were written with AI coding assistants under the authors' direction, then tested and reviewed. The final report says so too.

Authors: Muhammad Ayyan Khan (286 of the 333 commits up to 25 December) and Zarghuna Farman (43, mostly on the dashboard). An update tool made the other four.

## Evidence

- This package was unzipped into an empty folder on 26 December and tested after `git init`: 1,746 tests passed and one was skipped, because the dashboard was not built. That makes the 1,747 of the report dated 27 December with the dashboard built. Lint is clean. The report as revised on 28 December describes pull request 108: 1,825 tests and a newer road map, which are not in this package.
- Seven more tests need the real model and are left out by `-m 'not model'`. They passed in continuous integration on pull request 79.
- On pull request 79 all test jobs passed. The Python dependency audit did not: known issues in lightgbm and pillow have no fixed release yet, and one in transformers has a fix that is not yet adopted.

A dated test result is not proof for later code. Run the commands above to check.
