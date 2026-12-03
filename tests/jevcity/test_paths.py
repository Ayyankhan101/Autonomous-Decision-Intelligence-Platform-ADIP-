"""Importing and booting the API must not depend on the current working directory."""
from __future__ import annotations

import os
import subprocess
import sys

from jevcity import paths


def test_paths_are_absolute_and_resolve():
    assert paths.REPO_ROOT.is_absolute()
    assert paths.ML_DATASET.is_file()
    assert paths.JEVCITY_DATASETS.is_dir()


def test_app_imports_from_foreign_cwd(tmp_path):
    env = {
        **os.environ,
        "PYTHONPATH": str(paths.REPO_ROOT),
        "JEVCITY_AUDIT_PATH": ":memory:",
    }
    proc = subprocess.run(
        [sys.executable, "-c", "import jevcity.api.app"],
        cwd=tmp_path,
        env=env,
        capture_output=True,
        text=True,
        timeout=120,
    )
    assert proc.returncode == 0, proc.stderr[-600:]
