"""Figures made from the stored history. Pure functions: rows in, `AnalyticsResponse` out.

Rules: a case with no decided priority (see `by_priority`) is not counted by priority; a value without a sample is null and its `n` is 0, never zero seconds. Times are simulated
seconds, set by the simulation, so they say nothing about a real service. A case that nobody could
read has no zone and no first report, so it is left out of every figure that needs one of them.
"""
from __future__ import annotations

import statistics
from collections import Counter, defaultdict
from collections.abc import Iterable, Mapping
from datetime import UTC, datetime

from jevcity.history.checks import CHECK_NAMES, policy_checks
from jevcity.schemas import (
    AnalyticsResponse,
    Count,
    DecisionRecord,
    Duration,
    IncidentType,
    OverrideType,
    Priority,
    UnitUse,
    Zone,
    ZoneFairness,
)
from jevcity.schemas.history import CheckCount

FAIRNESS_MINIMUM = 30
PARTS = ("report_to_decision", "decision_to_dispatch", "travel", "on_scene", "report_to_close")

Row = Mapping[str, object]
CaseKey = tuple[str, str]


def _time(text: object) -> datetime | None:
    return datetime.fromisoformat(str(text)) if text else None


def _seconds(start: datetime | None, end: datetime | None) -> float | None:
    if start is None or end is None:
        return None
    value = (end - start).total_seconds()
    return value if value >= 0 else None


def duration(key: str, values: Iterable[float | None]) -> Duration:
    sample = [v for v in values if v is not None]
    if not sample:
        return Duration(key=key, n=0)
    return Duration(
        key=key,
        n=len(sample),
        mean_s=round(statistics.fmean(sample), 1),
        median_s=round(statistics.median(sample), 1),
        min_s=round(min(sample), 1),
        max_s=round(max(sample), 1),
    )


def _counts(keys: Iterable[str], found: Counter) -> list[Count]:
    return [Count(key=key, n=found.get(key, 0)) for key in keys]


def _case_times(
    case: Row, trips: list[Row], decided: dict[str, datetime | None]
) -> dict[str, float | None]:
    """The five parts of one case that had a simulated trip. A part that the data cannot give is None."""
    first_seen = _time(case["first_seen"])
    first = {}
    for trip in trips:  # in sequence order
        first.setdefault(trip["phase"], _time(trip["time"]))
    assigned = next((t for t in trips if t["phase"] == "assigned"), None)
    decision_time = decided.get(assigned["decision_id"]) if assigned else None
    travels = []
    started: dict[str, datetime | None] = {}
    for trip in trips:
        if trip["phase"] == "travelling":
            started[trip["resource_id"]] = _time(trip["time"])  # a trip that was cancelled starts again
        elif trip["phase"] == "arrived" and trip["resource_id"] in started:
            travels.append(_seconds(started.pop(trip["resource_id"]), _time(trip["time"])))
    travels = [t for t in travels if t is not None]
    return {
        "report_to_decision": _seconds(first_seen, decision_time),
        "decision_to_dispatch": _seconds(decision_time, first.get("dispatched")),
        "travel": min(travels) if travels else None,
        "on_scene": _seconds(first.get("arrived"), first.get("resolved")),
        "report_to_close": (
            _seconds(first_seen, _time(case["closed_at"])) if case["closed"] else None
        ),
        "report_to_arrival": _seconds(first_seen, first.get("arrived")),
    }


def check_counts(records: Iterable[Row]) -> list[CheckCount]:
    """How often each of the eight checks gave each result, over the newest policy decision of
    each case. Empty when no case matches."""
    counts: list[Counter] = [Counter() for _ in CHECK_NAMES]
    ids: list[str] = []
    seen = False
    for stored in records:
        seen = True
        checks = policy_checks(DecisionRecord.model_validate_json(stored["record"]))
        ids = [c.id for c in checks]
        for found, check in zip(counts, checks, strict=True):
            found[check.result] += 1
    if not seen:
        return []
    return [
        CheckCount(
            id=id_, name=name, passed=n["passed"], review=n["review"], failed=n["failed"],
            not_applicable=n["not_applicable"],
        )
        for id_, name, n in zip(ids, CHECK_NAMES, counts, strict=True)
    ]


def summarise(
    data: Mapping[str, list[Row]], units_now: list[UnitUse], now: datetime | None = None
) -> AnalyticsResponse:
    rows, cases = data["rows"], {(c["run"], c["incident_id"]): c for c in data["cases"]}
    decided: dict[CaseKey, dict[str, datetime | None]] = defaultdict(dict)
    policy_rows: dict[CaseKey, list[Row]] = defaultdict(list)
    for d in data["decisions"]:
        key = (d["run"], d["incident_id"])
        decided[key][d["decision_id"]] = _time(d["decided_at"])
        if d["override_type"] is None:
            policy_rows[key].append(d)
    trips: dict[CaseKey, list[Row]] = defaultdict(list)
    for trip in sorted(data["trips"], key=lambda t: t["sequence"]):
        trips[(trip["run"], trip["incident_id"])].append(trip)

    # --- counts over the rows that match the filters ---------------------
    keys = {(r["run"], r["incident_id"]) for r in rows}
    newest: dict[CaseKey, Row] = {}
    for r in sorted(rows, key=lambda r: r["rid"]):
        newest[(r["run"], r["incident_id"])] = r
    # A rejected report has the priority LOW as a filler. So has a case that policy held because
    # the severity model failed. When only the traffic or the anomaly model failed, policy keeps the
    # classifier's priority, so a stored priority above LOW there was decided. A signed override
    # keeps the filler unless a person set a priority (below).
    unprioritised = {
        k for k, ds in policy_rows.items()
        if ds[-1]["state"] == "REJECTED_INPUT"
        or (ds[-1]["state"] == "MODEL_DEGRADED" and ds[-1]["policy_result"] == "held"
            and ds[-1]["priority"] == "LOW")
    }
    person_set = {
        (d["run"], d["incident_id"]) for d in data["decisions"] if d["override_type"] == "CHANGE_PRIORITY"
    }
    decided_priority = {k for k in keys if k not in unprioritised or k in person_set}
    recorded = [t for t in (_time(r["recorded_at"]) for r in rows) if t]
    by_origin = Counter(newest[k]["origin"] for k in keys)
    # from every policy decision of the case: a filter that keeps only the signed rows must not
    # make a held case look as if it was never held
    held = {k for k in keys if any(d["policy_result"] == "held" for d in policy_rows.get(k, []))}
    changed = {(r["run"], r["incident_id"]) for r in rows if r["override_type"] is not None}
    per_day = Counter(str(r["recorded_at"])[:10] for r in rows)

    # --- times, over the cases that had a simulated trip ------------------
    times = {k: _case_times(cases[k], trips[k], decided[k]) for k in keys if k in cases and trips.get(k)}
    parts = [duration(p, (t[p] for t in times.values())) for p in PARTS]
    travel_by_zone = [
        duration(z.value, (times[k]["travel"] for k in times if cases[k]["zone"] == z.value))
        for z in Zone
    ]

    # --- counts per zone, for the cases that could be read -----------------
    rejected = {k for k, ds in policy_rows.items() if any(d["policy_result"] == "rejected" for d in ds)}
    fairness = []
    for zone in Zone:
        mine = [k for k in keys if k in cases and cases[k]["zone"] == zone.value and k not in rejected]
        arrivals = [
            _case_times(cases[k], trips[k], decided[k])["report_to_arrival"]
            for k in mine
            if any(t["phase"] == "arrived" for t in trips.get(k, []))
        ]
        measured = duration(zone.value, arrivals)
        fairness.append(
            ZoneFairness(
                zone=zone,
                cases=len(mine),
                held=sum(1 for k in mine if k in held),
                responses=len(arrivals),
                mean_response_s=measured.mean_s,
                enough_data=len(arrivals) >= FAIRNESS_MINIMUM,
            )
        )

    case_type = Counter(c["incident_type"] for k, c in cases.items() if k in keys and c["incident_type"])
    case_zone = Counter(c["zone"] for k, c in cases.items() if k in keys and c["zone"])
    return AnalyticsResponse(
        generated_at=now or datetime.now(UTC),
        decisions=len(rows),
        cases=len(keys),
        runs=len({r["run"] for r in rows}),
        by_origin=_counts(("demo", "live_feed", "entered"), by_origin),
        first_recorded_at=min(recorded) if recorded else None,
        last_recorded_at=max(recorded) if recorded else None,
        parts=parts,
        travel_by_zone=travel_by_zone,
        policy_results=_counts(
            ("allowed", "held", "escalated", "rejected"),
            Counter(r["policy_result"] for r in rows if r["override_type"] is None),
        ),
        policy_checks=check_counts(data.get("policy_records", [])),
        human_actions=_counts(
            [o.value for o in OverrideType], Counter(r["override_type"] for r in rows if r["override_type"])
        ),
        cases_held=len(held),
        cases_changed_by_person=len(changed),
        by_type=_counts([t.value for t in IncidentType], case_type),
        by_priority=_counts(
            [p.value for p in Priority],
            Counter(newest[k]["priority"] for k in keys if k in decided_priority),
        ),
        by_zone=_counts([z.value for z in Zone], case_zone),
        per_day=[Count(key=day, n=n) for day, n in sorted(per_day.items())],
        units_now=units_now,
        fairness=fairness,
        fairness_minimum=FAIRNESS_MINIMUM,
    )
