# JevCity: Kanban board

![Board with the 55 main pieces of work in nine phases, from 23 Sep to 28 Dec 2026, two tasks in progress and four open tasks. The tables below hold the same cards.](kanban.svg)

This board shows how JevCity was built. It was put together on 26 December 2026 from the history of this repository, and updated on 28 December. It has the main pieces
of work, not every commit. A date is the day on which the pull request was merged, or the day of the commit where there was no pull request,
in Pakistan time. Number 88 is an issue: its dates are the day on which it was opened and the day on which the work was finished. Each card links to its source. There are no commits between 24 October and 1 December 2026.

## 1. Plan and first evaluation

| Work | Kind | First commit | Done | Source |
|---|---|---|---|---|
| Project idea and plan written | Docs and release | 23 Sep | 23 Sep | [55fb667](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/commit/55fb667) |
| Speed of the local AI model measured | AI | 23 Sep | 23 Sep | [9f65fdf](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/commit/9f65fdf) |
| Test set filled to 50 labelled cases | Testing | 23 Sep | 23 Sep | [1168fc7](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/commit/1168fc7) |
| First serving pipeline built | Backend | 23 Sep | 23 Sep | [d63c013](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/commit/d63c013) |
| All 9 quality gates passed | Testing | 26 Sep | 26 Sep | [ae1b4c3](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/commit/ae1b4c3) |

## 2. Simulation and models

| Work | Kind | First commit | Done | Source |
|---|---|---|---|---|
| Replay of recorded incidents | Backend | 28 Sep | 28 Sep | [ac190d4](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/commit/ac190d4) |
| Data generator for training | AI | 30 Sep | 30 Sep | [36bfa72](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/commit/36bfa72) |
| Severity model | AI | 30 Sep | 30 Sep | [62310e6](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/commit/62310e6) |
| Traffic model | AI | 30 Sep | 30 Sep | [012ac7e](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/commit/012ac7e) |
| Data quality and anomaly models | AI | 30 Sep | 30 Sep | [7936290](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/commit/7936290) |
| Stricter automatic checks (CI) | Testing | 30 Sep | 30 Sep | [#5](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/5) |

## 3. AI proposal, policy, audit

| Work | Kind | First commit | Done | Source |
|---|---|---|---|---|
| Live Laya model and fixed policy rules | AI | 30 Sep | 30 Sep | [#6](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/6) |
| Human override and audit log | Backend | 30 Sep | 30 Sep | [#7](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/7) |
| Command Center dashboard | Frontend | 8 Oct | 8 Oct | [#8](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/8) |
| Integration tests and benchmark | Testing | 9 Oct | 9 Oct | [#9](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/9) |
| Demo runbook and demo steps | Docs and release | 10 Oct | 10 Oct | [#16](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/16) |

## 4. Trust features

| Work | Kind | First commit | Done | Source |
|---|---|---|---|---|
| Audit records that explain a decision | Backend | 9 Oct | 9 Oct | [#11](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/11) |
| Overrides that ask more when the impact is higher | Backend | 9 Oct | 9 Oct | [#12](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/12) |
| Choice between three policies | Backend | 9 Oct | 9 Oct | [#13](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/13) |
| Trust score for each report source | Security | 10 Oct | 10 Oct | [#15](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/15) |
| Photos as evidence | AI | 10 Oct | 10 Oct | [#24](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/24) |
| User guide | Docs and release | 12 Oct | 12 Oct | [#29](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/29) |

## 5. Map, live feeds, security

| Work | Kind | First commit | Done | Source |
|---|---|---|---|---|
| Live map of Peshawar | Frontend | 12 Oct | 12 Oct | [#34](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/34) |
| Live public data feeds | Backend | 13 Oct | 13 Oct | [#37](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/37) |
| 3D view of the agents | Frontend | 13 Oct | 13 Oct | [#41](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/41) |
| Dead code removed, decisions faster | Backend | 20 Oct | 20 Oct | [#44](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/44) |
| Access token for the API | Security | 22 Oct | 22 Oct | [#45](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/45) |
| Limits on request rate and size | Security | 23 Oct | 23 Oct | [#47](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/47) |

## 6. 3D city and research

| Work | Kind | First commit | Done | Source |
|---|---|---|---|---|
| Clean-up of build, CI and overrides | Testing | 2 Dec | 3 Dec | [#48](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/48) |
| Command center redesign, 3D city | Frontend | 5 Dec | 6 Dec | [#64](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/64) |
| Presenter and Operations modes | Frontend | 6 Dec | 8 Dec | [#66](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/66) |
| Laya measured on separate test data | AI | 8 Dec | 8 Dec | [#67](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/67) |
| Research application joined | AI | 13 Dec | 13 Dec | [#69](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/69) |
| Units chosen by road time | Backend | 17 Dec | 17 Dec | [#75](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/75) |

## 7. Product interface

| Work | Kind | First commit | Done | Source |
|---|---|---|---|---|
| Dashboard layout and landing page | Frontend | 8 Dec | 25 Dec | [#68](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/68) |
| Live mode made safer | Backend | 12 Dec | 25 Dec | [#76](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/76) |
| Product interface, history and sign-in | Frontend | 8 Dec | 25 Dec | [#77](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/77) |
| Light and dark mode | Frontend | 25 Dec | 25 Dec | [#78](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/78) |
| Public demo on Vercel | Docs and release | 25 Dec | 25 Dec | [86278f3](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/commit/86278f3) |

## 8. Audit and delivery

| Work | Kind | First commit | Done | Source |
|---|---|---|---|---|
| Reports, slides and submission files | Docs and release | 25 Dec | 26 Dec | [#80](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/80) |
| Unit type checked on the automatic path | Backend | 26 Dec | 26 Dec | [#79](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/79) |
| Fixes for the December audit | Security | 26 Dec | 26 Dec | [#81](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/81) |
| Short slides | Docs and release | 26 Dec | 26 Dec | [#82](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/82) |
| 3D vehicles, free camera, connected roads | Frontend | 26 Dec | 26 Dec | [#83](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/83) |
| Camera that follows a vehicle in 3D | Frontend | 26 Dec | 26 Dec | [#85](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/85) |

## 9. Public demo and real feeds

| Work | Kind | First commit | Done | Source |
|---|---|---|---|---|
| One-press start and a plain decision form | Frontend | 26 Dec | 26 Dec | [#86](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/86) |
| Plain words on every page | Frontend | 27 Dec | 27 Dec | [#95](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/95) |
| Stations on the 2D and the 3D map | Frontend | 27 Dec | 27 Dec | [#96](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/96) |
| One server keeps the state of the public demo | Backend | 27 Dec | 27 Dec | [#97](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/97) |
| Demo server moved to AWS | Docs and release | 27 Dec | 27 Dec | [#99](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/99) |
| Fine-tuned Laya model on AWS | AI | 28 Dec | 28 Dec | [#100](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/100) |
| 3D map and pages on a phone | Frontend | 28 Dec | 28 Dec | [#102](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/102) |
| At least twenty open cases for the demo | Backend | 28 Dec | 28 Dec | [#103](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/103) |
| Six real public feeds beside the simulation | Backend | 28 Dec | 28 Dec | [#104](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/104) |
| Project demonstration prepared | Docs and release | 27 Dec | 28 Dec | [#88](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/issues/88) |

## In progress

- Update the Python packages that the dependency audit names: transformers is done ([#105](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/105)); lightgbm and pillow wait for a fixed version
- Prepare project slides: the first version is done ([#82](https://github.com/Ayyankhan101/Autonomous-Decision-Intelligence-Platform-ADIP-/pull/82))

## Still to do

- Final Project Report Presentation
- Give the project demonstration
- Run the road-route browser test with a local router in CI
- Keep the state of the public demo when the server restarts
