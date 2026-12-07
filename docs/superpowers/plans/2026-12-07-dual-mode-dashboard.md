# Dual-Mode Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give presenters a calm, read-only evidence walkthrough and operators a focused live workspace, backed by the same dashboard data and incident selection.

**Architecture:** Keep `activeTab` as the source of truth: `flow` is Presenter mode; every other tab belongs to Operations mode. Persist the selected mode as the `mode=operations` query parameter, add a two-button mode switch to both mode headers, and limit sidebar destinations to the selected mode. Keep API hooks and operational actions shared; clarify simulation/feed provenance, enrich the stage evidence, and make the incident queue default to unresolved incidents.

**Tech Stack:** React 19, TypeScript, existing CSS, Vitest, Playwright browser checks, existing FastAPI dashboard API.

## Global Constraints

- Keep all project changes on local `develop`; do not push or merge to `main`.
- Preserve the current API contracts and operator action callbacks.
- Presenter mode is read-only; its mode switch changes views only and grants no backend permission.
- Reuse the existing selected incident, decisions, resources, audit entries, feeds, and polling state.
- Do not imply global weather/advisory feeds are linked to an incident when the API has no such relation.
- Keep animations short and honor the existing `prefers-reduced-motion` styles.

---

## Files and Responsibilities

- Create `dashboard/src/types/dashboard.ts` and `dashboard/src/components/ExperienceModeSwitch.tsx` for the shared mode contract and accessible selector.
- Modify `dashboard/src/App.tsx` to centralize the tab-to-mode transition, pass mode callbacks, filter the operator queue to open incidents, and label global external feed status accurately.
- Modify `dashboard/src/components/AppSidebar.tsx` to show destinations for the currently selected mode.
- Modify `dashboard/src/components/Header.tsx` to expose the same Presenter / Operations switch on every Operations page and label simulation and external feed state separately.
- Modify `dashboard/src/components/DecisionFlow.tsx` and `DecisionFlow.css` to expose the Presenter mode, show simulation/data freshness, and present complete validation, model, policy, response, and audit evidence in a readable order.
- Create `dashboard/src/lib/incidents.ts` and its unit tests for unresolved queue filtering and default incident selection.
- Modify `dashboard/src/components/FlowDesignMockups.tsx` only if shared presentation copy or props require synchronization; keep its design chooser separate from product navigation.
- Modify `dashboard/e2e/functional.mjs` with read-only assertions for mode switching, active queue labeling, and presenter evidence.
- Modify `dashboard/DESIGN.md`, `docs/superpowers/specs/2026-12-07-presentation-mode-design.md`, and the root `PR-64-HANDOFF.md` to preserve the product model, API feed-link limitation, and verification evidence.

## Task 1: Mode Switch and Navigation

- [x] Add Presenter / Operations controls to `DecisionFlow` and `Header` with accessible pressed state and callbacks.
- [x] In `App.tsx`, implement one mode-change function: choosing Presenter sets `activeTab` to `flow`; choosing Operations sets it to `command` only when leaving Presenter and preserves the current Operations subpage otherwise.
- [x] In `AppSidebar.tsx`, show only Decision Flow while Presenter is active; show Operations, City Operations, What-If, Audit, and Governance destinations in Operations mode. Existing sidebar selection remains usable on desktop and mobile.
- [x] Preserve all existing command callbacks, City Operations override behavior, What-If dry-run behavior, and audit verification behavior.
- [x] Add E2E assertions that switching in either direction selects the expected tab and the mode switch stays available on Operations subpages.

## Task 2: Trustworthy Presenter Evidence

- [x] Add a visible `PRESENTER · READ ONLY` marker and a separate `SIMULATION` / external-feed status label; never use the feed mode alone to imply live incident processing.
- [x] Label incident timestamps as simulated UTC and polling freshness as elapsed wall-clock time.
- [x] Show all validation source identifiers, all recorded policy reasons, recommendation/model status, assigned resource state, and the latest related audit record. Continue to display explicit empty/unavailable states instead of fabricated values.
- [x] Keep external feeds out of Presenter mode because current feed payloads have no per-incident relation.
- [x] Verify stage navigation does not call mutation endpoints and that screen-reader stage labels continue to work.

## Task 3: Focused Operations Workspace

- [x] Label the queue `Open incidents` and exclude lifecycle `resolved` from its default list; retain all incidents in the existing decision history and audit screens.
- [x] Prefer an unresolved incident for initial selection when the current selection is missing or resolved; retain the last selected incident if it remains open.
- [x] Rename external context disclosure to `Global feed status` and state that its weather, GDACS, and ReliefWeb data is not linked to the selected incident by the current API.
- [x] Remove duplicated AI/vision status pills from the sticky header, where the Operations system-status panel already presents those values; condense each queue row to incident, zone, current state, validation, time, report count, and source count.
- [x] Keep map, response controls, What-If, audit, and governance tools in Operations mode and preserve their current callbacks and state.

## Task 4: Verification, Documentation, and Handoff

- [x] Run `cd dashboard && pnpm build`, `pnpm lint`, and `pnpm test`.
- [x] Run browser checks against the built dashboard: Presenter → Operations → Presenter; Operations mode survives reload; Operations subpage → Presenter; mobile widths; no browser errors or state-changing calls on mode/stage changes. Full functional E2E passed 58/58 on the isolated API server.
- [x] Check `git diff --check`, inspect all changes, and record existing lint/build advisories without changing unrelated code.
- [x] Update the design docs and root handoff with the mode model, feed-link limitation, commit(s), and validation. Commit changes on `develop` only.
- [x] Reopen `http://localhost:8200/dashboard` for review; keep `main` untouched pending user approval.
