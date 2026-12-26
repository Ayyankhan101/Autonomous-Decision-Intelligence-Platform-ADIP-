"""Historical replay engine (plan Phase 1): streams recorded events through the
live pipeline with the original simulated timeline; speed scales wall-pacing only."""
from __future__ import annotations

import time
from collections.abc import Callable
from pathlib import Path

from pydantic import ValidationError

from jevcity.paths import JEVCITY_DATASETS, REPO_ROOT
from jevcity.schemas import EventEnvelope

DEFAULT_BASE = JEVCITY_DATASETS


def load_recording(path: str | Path, *, base: Path = DEFAULT_BASE) -> list[EventEnvelope]:
    """Load a JSONL recording of EventEnvelope rows. Rejects paths outside `base`."""
    target = Path(path)
    if not target.is_absolute():
        # repo-relative form ("datasets/jevcity/x.jsonl") is accepted as before;
        # anything else is a filename under `base`
        rel_base = base.relative_to(REPO_ROOT) if base.is_relative_to(REPO_ROOT) else None
        if rel_base is not None and target.parts[: len(rel_base.parts)] == rel_base.parts:
            target = REPO_ROOT / target
        else:
            target = base / target
    resolved = target.resolve()
    if not resolved.is_relative_to(base.resolve()):
        # Relative to the repository: the full path would show where the app is installed.
        shown = base.relative_to(REPO_ROOT) if base.is_relative_to(REPO_ROOT) else Path(base.name)
        raise ValueError(f"recording must live under {shown.as_posix()}, got {path}")
    try:
        lines = resolved.read_text().splitlines()
    except OSError as exc:
        raise ValueError(f"recording not readable: {path}") from exc
    events: list[EventEnvelope] = []
    for lineno, line in enumerate(lines, start=1):
        if not line.strip():
            continue
        try:
            event = EventEnvelope.model_validate_json(line)
        except ValidationError as exc:
            raise ValueError(f"{path}:{lineno}: invalid event row ({exc.error_count()} errors)") from exc
        if event.simulated_time.microsecond:
            raise ValueError(f"{path}:{lineno}: simulated_time must be whole seconds (replay clock is integer)")
        if events and event.simulated_time < events[-1].simulated_time:
            raise ValueError(f"{path}:{lineno}: simulated_time must be non-decreasing (replay requires ordered recording)")
        events.append(event)
    return events


def stream(
    sim,
    records: list[EventEnvelope],
    *,
    speed: float = 1.0,
    sleeper: Callable[[float], None] | None = None,
) -> int:
    """Append records in order; clock follows the recording's own deltas (speed-independent).
    `sleeper` receives wall pacing per gap (gap/speed); defaults to `time.sleep`.
    API sync path passes a no-op sleeper."""
    from jevcity.simulation.state import SimulationState

    if not isinstance(sim, SimulationState):
        raise TypeError("sim must be a SimulationState")
    if speed <= 0:
        raise ValueError(f"speed must be > 0, got {speed}")
    pace = sleeper if sleeper is not None else time.sleep
    previous = None
    for record in records:
        delta = (record.simulated_time - sim.clock.now).total_seconds()
        if delta > 0:
            sim.clock.advance(int(delta))
        if previous is not None:
            gap = (record.simulated_time - previous.simulated_time).total_seconds()
            if gap > 0:
                pace(gap / speed)
        sim.append_replay(record)
        previous = record
    return len(records)
