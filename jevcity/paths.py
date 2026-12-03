"""Repo-anchored paths so the API, models and replay loaders work from any cwd.

Previously each module used a cwd-relative Path("datasets/..."), so importing
jevcity.api.app from anywhere but the repo root raised FileNotFoundError.
"""
from __future__ import annotations

from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent

JEVCITY_DATASETS = REPO_ROOT / "datasets" / "jevcity"
ML_DATASET = JEVCITY_DATASETS / "ml" / "dataset.jsonl"
VISION_IMAGES = REPO_ROOT / "datasets" / "vision" / "images"
AUDIT_DB = REPO_ROOT / "jevcity" / "audit" / "audit.db"
