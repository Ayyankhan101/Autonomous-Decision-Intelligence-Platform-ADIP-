"""ADIP Phase 0 serving pipeline (blueprint section 3/4, stage budgets in section 10).

Six stages, each a pure-ish function over an explicit state dict; DecisionService
orchestrates, times every stage, and writes a replayable audit record to SQLite
(WAL). Model loading is lazy and shared; the model call is the only impure stage.

Design contract (blueprint section 3):
  privacy scan -> fairness screen -> typed decision -> policy router ->
  explanation -> audit (async-capable, off the latency-critical path in prod;
  inline in Phase 0 and reported separately).
"""

from __future__ import annotations

import json
import re
import sqlite3
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path

from adip.config import (
    BATCH_SIZE,
    CHECKPOINT,
    CHECKPOINT_REVISION,
    CONF_AUTO,
    CONF_REVIEW,
    DEPT_TEMPERATURE,
    DTYPE,
    REFUND_REVIEW_HI,
    REFUND_TEMPERATURE,
    REFUND_THRESHOLD,
)
from adip.decisions import urgency_level
from adip.questions import PAYLOAD_VERSION, QUESTIONS, question_set_sha256
from adip.stats import apply_temperature, apply_temperature_dist, percentile

# --------------------------------------------------------------------------
# Stage 1: privacy scan (v0: regex redaction; Presidio swap-in is Phase 1)
# --------------------------------------------------------------------------

_PATTERNS = [
    ("EMAIL", re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")),
    ("PHONE", re.compile(r"(?<!\w)(?:\+?1[-. ]?)?\(?\d{3}\)?[-. ]?\d{3}[-. ]?\d{4}(?!\w)")),
    ("CARD", re.compile(r"\b(?:\d[ -]?){13,16}\b")),
    ("ORDER", re.compile(r"\b(?:order|invoice|ticket)\s*#?\s*([A-Z0-9-]{4,})\b", re.I)),
    ("PERSON", re.compile(r"\b(?:I'?m|I am|this is)\s+([A-Z][a-z]+ [A-Z][a-z]+)\b")),
]


def privacy_scan(state: dict) -> dict:
    text = state["text"]
    redactions = []
    for name, pat in _PATTERNS:
        text, n = pat.subn(f"[{name}]", text)
        if n:
            redactions.append(f"{name}x{n}")
    # light language sniff for Router evidence logging (blueprint section 8.10)
    non_ascii = sum(1 for ch in text if ord(ch) > 127)
    state["text_redacted"] = text
    state["privacy"] = {
        "redactions": redactions,
        "non_ascii_ratio": round(non_ascii / max(len(text), 1), 4),
        "method": "regex-v0",
    }
    return state


# --------------------------------------------------------------------------
# Stage 2: fairness screen (Phase 0: non-ASCII route-evidence + null screen)
# --------------------------------------------------------------------------

def fairness_screen(state: dict) -> dict:
    # Phase 0 screen: log language evidence (Router hook point, section 8.10);
    # counterfactual probes and group fairness land in Phase 1 (section 4.5).
    pr = state["privacy"]
    lang = "undecided"
    if pr["non_ascii_ratio"] > 0.15:
        lang = "non-en"
    state["fairness"] = {"lang_evidence": lang, "screen": "pass"}
    return state


# --------------------------------------------------------------------------
# Stage 3: typed decision (the only model-touching stage)
# --------------------------------------------------------------------------

_AGENT = None
_AGENT_LOCK = threading.Lock()


def _get_agent():
    global _AGENT
    if _AGENT is None:
        with _AGENT_LOCK:
            if _AGENT is None:
                import laya_mlx as laya
                _AGENT = laya.load(
                    CHECKPOINT, revision=CHECKPOINT_REVISION, dtype=DTYPE, batch_size=BATCH_SIZE
                )
    return _AGENT


def typed_decision(state: dict) -> dict:
    agent = _get_agent()
    result = agent.predict(state["text_redacted"], QUESTIONS)
    a = result["answers"]

    dep = a["department"]
    dist_raw = dep.get("probabilities") or {}
    # Same rule as the eval gate: department_conf ships calibrated by
    # adip.config.DEPT_TEMPERATURE (fit evals/calibrate_dept.py, OOF-validated
    # in evals/results/calibration-dept-*.json). Scalar scaling preserves the
    # argmax, so `selected` and every routing decision driven by the label are
    # untouched; only the confidence the router thresholds read is calibrated
    # (raw ECE 0.1629 could never clear a calibration gate — the refund head
    # follows the identical pattern). Raw dist kept for audit/replay provenance.
    dist = apply_temperature_dist(dist_raw, DEPT_TEMPERATURE)
    selected = dep.get("choice") or max(dist_raw, key=dist_raw.get)
    urg = a["urgency"]
    urg_score = float(urg.get("score", 0.0))
    urg_pred = urgency_level(urg_score, urg.get("probabilities") or {})
    ref_p = float(a["refund"].get("noul", 0.0))

    state["decision"] = {
        "department": selected,
        "department_dist": dist,
        "department_dist_raw": dist_raw,
        "department_conf": float(dist.get(selected, 0.0)),
        "urgency": urg_pred,
        "urgency_score": urg_score,
        "refund_p": ref_p,
        # calibration recipe from evals/calibrate.py (T fit out-of-fold on the
        # golden predictions; value pinned in adip.config.REFUND_TEMPERATURE and
        # asserted against the artifact by tests/test_config.py)
        "refund_p_calibrated": round(apply_temperature(ref_p, REFUND_TEMPERATURE), 4),
    }
    return state


# --------------------------------------------------------------------------
# Stage 4: policy router (blueprint section 4: AUTO / REVIEW / ESCALATE)
# Thresholds come from adip.config; reason strings interpolate them so a
# threshold change cannot leave the log claiming the old number.
# --------------------------------------------------------------------------


def policy_router(state: dict) -> dict:
    d = state["decision"]
    reasons = []
    route = "AUTO"

    if d["department_conf"] < CONF_REVIEW:
        route, reasons = "ESCALATE", [f"department_conf < {CONF_REVIEW:.2f}"]
    elif d["department_conf"] < CONF_AUTO:
        route, reasons = "REVIEW", [f"department_conf < {CONF_AUTO:.2f}"]

    if d["urgency"] == 2 and route == "AUTO":
        route, reasons = "REVIEW", reasons + ["urgency critical -> human confirm"]
    if REFUND_THRESHOLD <= d["refund_p_calibrated"] < REFUND_REVIEW_HI and route == "AUTO":
        route, reasons = "REVIEW", reasons + [
            f"refund {REFUND_THRESHOLD}..{REFUND_REVIEW_HI} borderline"]

    state["policy"] = {"route": route, "reasons": reasons,
                       "thresholds": {"auto": CONF_AUTO, "review": CONF_REVIEW}}
    return state


# --------------------------------------------------------------------------
# Stage 5: explanation assembler (templates over distributions; no generation)
# --------------------------------------------------------------------------

def explanation(state: dict) -> dict:
    d = state["decision"]
    pol = state["policy"]
    parts = [
        f"Routed to {d['department']} ({d['department_conf']:.0%} confidence; "
        f"alternatives: " + ", ".join(f"{c} {p:.0%}" for c, p in sorted(d["department_dist"].items(), key=lambda kv: -kv[1])[1:3]) + ").",
        f"Urgency level {d['urgency']} (expected score {d['urgency_score']:.2f}).",
        f"P(refund requested) = {d['refund_p']:.2f} (calibrated {d['refund_p_calibrated']:.2f}).",
        f"Policy route: {pol['route']}" + (f" — {', '.join(pol['reasons'])}" if pol["reasons"] else "."),
    ]
    state["explanation"] = {"text": " ".join(parts), "method": "template+v0"}
    return state


# --------------------------------------------------------------------------
# Stage 6: audit log (SQLite WAL; replay = recompute decision from stored text)
# --------------------------------------------------------------------------


def config_stamp() -> dict:
    """Everything outside the stored text that decides what `state["decision"]` holds.
    Each audit row keeps the stamp it was made under, so that replay can tell a changed
    setting (for example a recalibration) from a row that was altered."""
    return {
        "checkpoint": CHECKPOINT,
        "checkpoint_revision": CHECKPOINT_REVISION,
        "dtype": DTYPE,
        "dept_temperature": DEPT_TEMPERATURE,
        "refund_temperature": REFUND_TEMPERATURE,
        "payload_version": PAYLOAD_VERSION,
        "questions_sha256": question_set_sha256(),
    }


_SCHEMA = """
CREATE TABLE IF NOT EXISTS decisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    decision_id TEXT UNIQUE NOT NULL,
    ts_utc TEXT NOT NULL,
    text_redacted TEXT NOT NULL,
    route TEXT NOT NULL,
    decision_json TEXT NOT NULL,
    stage_ms_json TEXT NOT NULL,
    pipeline_ms REAL NOT NULL,
    payload_version INTEGER NOT NULL,
    vision_json TEXT,
    config_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_decisions_ts ON decisions(ts_utc);
"""


class AuditLog:
    def __init__(self, path: str | Path):
        self._path = str(path)
        self._local = threading.local()

    def _conn(self) -> sqlite3.Connection:
        if not hasattr(self._local, "conn") or self._local.conn is None:
            conn = sqlite3.connect(self._path, timeout=5)
            conn.execute("PRAGMA journal_mode=WAL")
            conn.execute("PRAGMA busy_timeout=5000")
            conn.executescript(_SCHEMA)
            # explicit idempotent migration for pre-vision databases (schema
            # check, not a swallowed exception)
            cols = {row[1] for row in conn.execute("PRAGMA table_info(decisions)")}
            if "vision_json" not in cols:
                conn.execute("ALTER TABLE decisions ADD COLUMN vision_json TEXT")
            if "config_json" not in cols:
                conn.execute("ALTER TABLE decisions ADD COLUMN config_json TEXT")
            self._local.conn = conn
        return self._local.conn

    def append(self, record: dict) -> None:
        conn = self._conn()
        conn.execute(
            "INSERT OR REPLACE INTO decisions "
            "(decision_id, ts_utc, text_redacted, route, decision_json, "
            "stage_ms_json, pipeline_ms, payload_version, vision_json, config_json) "
            "VALUES (?,?,?,?,?,?,?,?,?,?)",
            (record["decision_id"], record["ts_utc"], record["text_redacted"],
             record["route"], record["decision_json"], record["stage_ms_json"],
             record["pipeline_ms"], record["payload_version"],
             record.get("vision_json"), record.get("config_json")),
        )
        conn.commit()

    def fetch(self, decision_id: str) -> dict | None:
        row = self._conn().execute(
            "SELECT decision_id, ts_utc, text_redacted, route, decision_json, "
            "stage_ms_json, pipeline_ms, payload_version, config_json "
            "FROM decisions WHERE decision_id=?",
            (decision_id,)).fetchone()
        if not row:
            return None
        keys = ["decision_id", "ts_utc", "text_redacted", "route", "decision_json",
                "stage_ms_json", "pipeline_ms", "payload_version", "config_json"]
        return dict(zip(keys, row))

    def close(self) -> None:
        """Close this thread's connection. Connections are thread-local, so a
        one-shot AuditLog (see replay()) leaks one connection per call without
        this."""
        conn = getattr(self._local, "conn", None)
        if conn is not None:
            conn.close()
            self._local.conn = None


# --------------------------------------------------------------------------
# Orchestrator
# --------------------------------------------------------------------------

STAGES = [
    ("privacy", privacy_scan),
    ("fairness", fairness_screen),
    ("decision", typed_decision),
    ("policy", policy_router),
    ("explanation", explanation),
]


class DecisionService:
    def __init__(self, audit_path: str | Path):
        self.audit = AuditLog(audit_path)
        self.stage_ms: dict[str, list[float]] = {name: [] for name, _ in STAGES}
        self.pipeline_ms: list[float] = []
        self._lock = threading.Lock()

    def decide(self, text: str, vision_facts: list | None = None) -> dict:
        vision_facts = vision_facts or []
        state: dict = {"text": text, "decision_id": str(uuid.uuid4())}
        stage_ms = {}
        t0 = time.perf_counter()
        for name, fn in STAGES:
            ts = time.perf_counter()
            state = fn(state)
            stage_ms[name] = round((time.perf_counter() - ts) * 1000, 3)
        pipeline_ms = round((time.perf_counter() - t0) * 1000, 3)

        record = {
            "decision_id": state["decision_id"],
            "ts_utc": datetime.now(timezone.utc).isoformat(),
            "text_redacted": state["text_redacted"],
            "route": state["policy"]["route"],
            "decision_json": json.dumps(state["decision"], sort_keys=True),
            "stage_ms_json": json.dumps(stage_ms, sort_keys=True),
            "pipeline_ms": pipeline_ms,
            "payload_version": PAYLOAD_VERSION,
            "vision_json": json.dumps(
                [f.model_dump(mode="json") for f in vision_facts]),
            "config_json": json.dumps(config_stamp(), sort_keys=True),
        }
        self.audit.append(record)

        with self._lock:
            for name, ms in stage_ms.items():
                self._safe_append(self.stage_ms[name], ms)
            self._safe_append(self.pipeline_ms, pipeline_ms)

        explanation = state["explanation"]["text"]
        if vision_facts:
            evidence = "; ".join(
                f"{f.scene.value}/{f.damage_severity.value} ({f.status.value})"
                for f in vision_facts
            )
            explanation = f"{explanation}\n[vision: {evidence}]"

        return {
            "decision_id": state["decision_id"],
            "route": state["policy"]["route"],
            "decision": state["decision"],
            "explanation": explanation,
            "privacy": state["privacy"],
            "latency_ms": {"pipeline": pipeline_ms, "stages": stage_ms},
            "vision": [f.model_dump(mode="json") for f in vision_facts],
        }

    @staticmethod
    def _safe_append(lst: list, value: float, cap: int = 10_000) -> None:
        if len(lst) < cap:
            lst.append(value)

    def summary(self) -> dict:
        # adip.stats.percentile: same linear-interpolated statistic the eval
        # runner and latency harness report, so p50/p95 are comparable across
        # artifacts (the old floor-rank copy here disagreed by ~5 ms at p95).
        def pct(xs, p):
            return round(percentile(xs, p), 2) if xs else None
        return {
            "n": len(self.pipeline_ms),
            "pipeline_p50_ms": pct(self.pipeline_ms, 50),
            "pipeline_p95_ms": pct(self.pipeline_ms, 95),
            "stage_p50_ms": {k: pct(v, 50) for k, v in self.stage_ms.items()},
        }


def replay(decision_id: str, audit_path: str | Path) -> dict:
    """Recompute a decision from the stored redacted text; bit-for-bit match
    proves the audit row fully determines the decision (blueprint section 11)."""
    svc = DecisionService.__new__(DecisionService)
    svc.audit = AuditLog(audit_path)
    try:
        rec = svc.audit.fetch(decision_id)
    finally:
        svc.audit.close()
    if not rec:
        raise KeyError(decision_id)
    if rec["route"] == "ERROR":
        # the row exists but holds no decision — see app._record_error
        return {"matches": False, "failed": True, "route": "ERROR",
                "stored": json.loads(rec["decision_json"]), "recomputed": None}
    # A row made under other settings cannot be recomputed today: say so, and skip the model.
    # Rows from before the stamp existed carry only the payload version.
    recorded = rec["config_json"]
    if recorded is not None:
        config_changed = json.loads(recorded) != config_stamp()
    else:
        config_changed = rec["payload_version"] != PAYLOAD_VERSION
    if config_changed:
        return {"matches": False, "config_changed": True, "route": rec["route"],
                "stored": json.loads(rec["decision_json"]), "recomputed": None}
    state: dict = {"text": rec["text_redacted"], "decision_id": rec["decision_id"]}
    for name, fn in STAGES:
        if name in ("privacy",):  # redaction already applied on stored text
            state = fn(state)
            state["text_redacted"] = state["text"]  # idempotent on clean text
            continue
        state = fn(state)
    return {
        "matches": state["decision"] == json.loads(rec["decision_json"]),
        "config_recorded": recorded is not None,
        "route": rec["route"],
        "stored": json.loads(rec["decision_json"]),
        "recomputed": state["decision"],
    }
