# Source code package

`jevcity-adip-source.zip` is a snapshot of the project taken on 28 December 2026 (commit `4a00485`). It contains the files tracked in the repository only: no virtual environment, no `node_modules`, no local databases, no accounts and no passwords.

It is the code of the `main` branch without the `submission/` folder. The program is the one that the final report describes, up to pull request 108. It replaces the package of 26 December. New since then: the new road map, the simpler screens, the real public feeds beside the simulation, and the code that trained Laya and runs it on AWS. The weights of the trained Laya are not in the package and are not public.

The full history, pull requests and continuous-integration runs are in the repository: <https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP->. The code is licensed under Apache 2.0 (see `LICENSE` in the archive).

## How to run it

Requirements: Python 3.11 or newer with [uv](https://docs.astral.sh/uv/), and Node with pnpm for the dashboard. Unzip, open a terminal in the `jevcity-adip` folder, and run:

```
git init                            # one test asks git which files are ignored
uv sync
cd dashboard && pnpm install && pnpm build && cd ..
uv run pytest -m 'not model'        # 1,825 tests, no model download needed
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
| `JEVCITY_FEED_MODE` | `mock` (simulated cases) or `live` (public feeds, shown as context only) |
| `JEVCITY_CONTEXT_FEEDS` | `1` shows the real public feeds beside the simulated cases, for information only |
| `JEVCITY_LOGIN` | `1` switches on sign-in with roles; it is off by default |
| `JEVCITY_OSRM_URL` | address of an own road router |
| `JEVCITY_SERVICE_RADIUS_KM` | size of the service area, 50 km by default |

On your own computer the real model needs Apple Silicon with MLX and a downloaded checkpoint, which is the original Laya. Everything else runs without it. The online demo runs the trained Laya on AWS; that setup is in `deploy/aws/`, and it needs an AWS account and the weights. The steps for live mode are in `docs/jevcity/LIVE_MODE.md` and `docs/jevcity/DEMO_RUNBOOK.md`.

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
| Training of Laya: the simulated cases and the script | `evals/gen_finetune_data.py`, `datasets/jevcity/laya-finetune-v1/`, `evals/finetune_laya.py` |
| Real public feeds | `jevcity/feeds/public_context.py`; sources in the main `README.md` |
| Server and trained Laya of the online demo | `deploy/aws/`, `vercel.json` |
| Tests to read first | `tests/jevcity/test_guardrail_invariants.py`, `test_service_area.py`, `test_automatic_unit_type.py`, `test_audit_persistence.py`, `test_override_guard.py` |
| Design, quality and professional-practice documents | `docs/jevcity/` (`GUARDRAIL.md`, `LAYA_MODEL_CARD.md`, `PROFESSIONAL_PRACTICES.md`, `QA.md`) |

The main experiment of the final report is `../assets/guardrail_experiment.py`, with its results in `../assets/guardrail-experiment.json` and, for the trained Laya, `../assets/guardrail-experiment-trained-laya.json`. These files are in the `submission/` folder of the repository, not in this package. Start it from the unzipped folder with `PYTHONPATH=$PWD uv run python <path to the script>`.

## Tools used

Python, FastAPI, scikit-learn, pytest and ruff; React, TypeScript, Vite and Vitest; Playwright for browser checks; SQLite; Apple MLX for the model on a Mac, ONNX Runtime for the trained one on AWS; OpenStreetMap data; git and GitHub Actions for version control and continuous integration. Parts of the code and documents were written with AI coding assistants under the authors' direction, then tested and reviewed. The final report says so too.

Authors: Muhammad Ayyan Khan (393 of the 442 commits up to pull request 108) and Zarghuna Farman (45, mostly on the dashboard). An update tool made the other four.

## Evidence

- This package was unzipped into an empty folder on 28 December, on a Mac, and tested with the commands above: 1,825 backend tests passed, and `ruff` is clean. In the dashboard 779 tests in 60 files passed, the build works, and `pnpm lint` ends without errors, with a few warnings. The final report has the same numbers.
- Seven more backend tests need a real model and are left out by `-m 'not model'`. On pull request 108 five of them passed in continuous integration, and the two for the image model were skipped.
- On pull request 108 all test jobs passed. The Python dependency audit did not: known issues in lightgbm and pillow have no fixed release yet.

A dated test result is not proof for later code. Run the commands above to check.
